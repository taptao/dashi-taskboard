// Flow 只读查询服务：组装一个页面所需的 Map/Pulse/Journey/Event DTO。
// 查询层只读取 FlowStore 与原业务只读查询，不写业务表，不推断缺失关系。

import { RESEARCH_EXECUTION_FLOW_ID } from "./definitions.mjs";

const DEFAULT_WINDOW_HOURS = 24;

export class FlowQueryService {
  constructor({ store, definitions, getTask = null, getWave = null, getRun = null, getArtifact = null }) {
    this.store = store;
    this.definitions = definitions; // Map<flowId, definition>
    this.getTask = getTask;
    this.getWave = getWave;
    this.getRun = getRun;
    this.getArtifact = getArtifact;
  }

  listFlows() {
    const rows = this.store.listDefinitions();
    return rows.map((row) => {
      const definition = this.store.getDefinition(row.flow_id, row.version);
      return {
        flowId: row.flow_id,
        version: row.version,
        pluginId: row.plugin_id,
        title: definition?.title ?? row.title,
        description: definition?.description ?? null,
        nodeCount: definition?.nodes?.length ?? 0,
        edgeCount: definition?.edges?.length ?? 0,
        updatedAt: null,
      };
    });
  }

  getView({ flowId = RESEARCH_EXECUTION_FLOW_ID, version = null, windowHours = DEFAULT_WINDOW_HOURS, pulseId = null } = {}) {
    const versions = this.store.listDefinitionVersions(flowId);
    if (versions.length === 0) {
      const error = new Error(`Flow '${flowId}' is not registered`);
      error.code = "FLOW_NOT_FOUND";
      throw error;
    }
    const latestVersion = version ?? versions[versions.length - 1].version;
    const definition = this.store.getDefinition(flowId, latestVersion);
    const since = new Date(Date.now() - windowHours * 3600 * 1000).toISOString();

    const recentEvents = this.store.listEvents({ flowId, since, limit: 500 });
    const nodeStats = new Map();
    const edgeStats = new Map();
    for (const event of recentEvents) {
      const stat = nodeStats.get(event.nodeId) ?? { eventCount: 0, lastActivityAt: null, statuses: new Set() };
      stat.eventCount += 1;
      stat.statuses.add(event.type);
      if (!stat.lastActivityAt || event.occurredAt > stat.lastActivityAt) stat.lastActivityAt = event.occurredAt;
      nodeStats.set(event.nodeId, stat);
    }
    for (const edge of definition.edges) {
      const from = nodeStats.get(edge.from);
      const to = nodeStats.get(edge.to);
      edgeStats.set(edge.id, {
        edgeId: edge.id,
        from: edge.from,
        to: edge.to,
        condition: edge.condition,
        label: edge.label ?? null,
        recentFlow: Math.max(from?.eventCount ?? 0, to?.eventCount ?? 0),
        lastActivityAt: maxTime(from?.lastActivityAt, to?.lastActivityAt),
      });
    }

    const pulses = this.store.listPulses(flowId, { limit: 20 });
    let selectedPulse = null;
    if (pulseId) {
      selectedPulse = this.buildPulseView(flowId, pulseId);
    } else if (pulses.length > 0) {
      selectedPulse = this.buildPulseView(flowId, pulses[0].id);
    }

    const deliveries = this.store.listDeliveries({ limit: 50 });
    return {
      flowId,
      version: latestVersion,
      definition: {
        pluginId: definition.pluginId,
        flowId: definition.flowId,
        version: definition.version,
        title: definition.title,
        description: definition.description ?? null,
        nodes: definition.nodes,
        edges: definition.edges,
      },
      window: { hours: windowHours, since },
      nodes: [...nodeStats.entries()].map(([nodeId, stat]) => ({
        nodeId,
        eventCount: stat.eventCount,
        lastActivityAt: stat.lastActivityAt,
        statuses: [...stat.statuses],
      })),
      edges: [...edgeStats.values()],
      recentPulses: pulses.map((pulse) => this.buildPulseView(flowId, pulse.id)),
      selectedPulse,
      notifications: {
        backlog: deliveries.filter((d) => d.status === "pending").length,
        failed: deliveries.filter((d) => d.status === "failed").length,
        recent: deliveries.slice(0, 10),
      },
    };
  }

  buildPulseView(flowId, pulseId) {
    const pulse = this.store.getPulse(pulseId);
    if (!pulse || pulse.flowId !== flowId) return null;
    const events = this.store.listEvents({ pulseId, limit: 500 });
    const nodeOrder = [];
    const seenNodes = new Set();
    for (const event of events) {
      if (!seenNodes.has(event.nodeId)) {
        seenNodes.add(event.nodeId);
        nodeOrder.push(event.nodeId);
      }
    }
    return {
      ...pulse,
      path: nodeOrder,
      events: events.map((event) => this.decorateEvent(event)),
      inputCount: events.reduce((sum, event) => sum + this.countReferences(event.id, "input"), 0),
      outputCount: events.reduce((sum, event) => sum + this.countReferences(event.id, "output"), 0),
    };
  }

  countReferences(eventId, role) {
    return this.store.listEventReferences(eventId).filter((ref) => ref.role === role).length;
  }

  decorateEvent(event) {
    const references = this.store.listEventReferences(event.id);
    const delivery = this.store.listDeliveryById(event.notificationDeliveryId);
    return {
      ...event,
      references: references.map((ref) => this.resolveReference(ref)),
      deliveryStatus: delivery?.status ?? null,
    };
  }

  resolveReference(ref) {
    if (ref.type === "task" && this.getTask) {
      const task = this.getTask(ref.refId);
      if (task) {
        return {
          ...ref,
          resolved: {
            title: task.title,
            status: task.status,
            identifier: task.identifier,
            projectId: task.projectId,
            url: `/issues/${task.identifier}`,
          },
        };
      }
    }
    if (ref.type === "wave" && this.getWave) {
      const wave = this.getWave(ref.refId);
      if (wave) {
        return {
          ...ref,
          resolved: {
            title: wave.objective,
            status: wave.status,
            url: `/tasks/${wave.taskId}?wave=${wave.id}`,
          },
        };
      }
    }
    if (ref.type === "run" && this.getRun) {
      const run = this.getRun(ref.refId);
      if (run) {
        return {
          ...ref,
          resolved: {
            title: `Run ${ref.refId.slice(0, 8)}`,
            status: run.status,
            url: null,
          },
        };
      }
    }
    if (ref.type === "artifact" && this.getArtifact) {
      const artifact = this.getArtifact(ref.refId);
      if (artifact) {
        return {
          ...ref,
          resolved: {
            title: artifact.kind,
            status: null,
            url: null,
          },
        };
      }
    }
    return ref;
  }

  getJourney({ type, id, pluginId = "", direction = "both", depth = 3 }) {
    const references = this.store.listEventReferencesByRef({ refType: type, refId: id, pluginId });
    const events = new Map();
    const pulses = new Map();
    const definitionVersions = new Map();
    const lineage = this.store.listLineage({
      from: { type, id, pluginId },
      to: { type, id, pluginId },
      depth,
    });
    for (const ref of references) {
      const event = this.store.getEvent(ref.eventId);
      if (event) events.set(event.id, event);
    }
    for (const link of lineage) {
      const event = this.store.getEvent(link.eventId);
      if (event) events.set(event.id, event);
    }
    for (const event of events.values()) {
      if (!pulses.has(event.pulseId)) {
        const pulse = this.store.getPulse(event.pulseId);
        if (pulse) pulses.set(pulse.id, pulse);
      }
      if (!definitionVersions.has(`${event.flowId}:${event.flowVersion}`)) {
        const definition = this.store.getDefinition(event.flowId, event.flowVersion);
        if (definition) definitionVersions.set(`${event.flowId}:${event.flowVersion}`, definition);
      }
    }
    const upstream = lineage.filter((link) => link.to.type === type && link.to.id === id && link.to.pluginId === pluginId);
    const downstream = lineage.filter((link) => link.from.type === type && link.from.id === id && link.from.pluginId === pluginId);
    return {
      center: { type, id, pluginId },
      upstream: upstream.map((link) => ({ ...link.from, relation: link.relation, summary: link.summary })),
      downstream: downstream.map((link) => ({ ...link.to, relation: link.relation, summary: link.summary })),
      events: [...events.values()].map((event) => this.decorateEvent(event)),
      pulses: [...pulses.values()],
      definitionVersions: [...definitionVersions.values()],
    };
  }

  getEvent(eventId) {
    const event = this.store.getEvent(eventId);
    return event ? this.decorateEvent(event) : null;
  }

  listDeliveries({ status = null, cursor = null, limit = 100 } = {}) {
    return this.store.listDeliveries({ status, cursor, limit });
  }

  listPulses({ flowId = RESEARCH_EXECUTION_FLOW_ID, cursor = null, limit = 100 } = {}) {
    return this.store.listPulses(flowId, { cursor, limit });
  }
}

function maxTime(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}
