// Flow 事实账本。所有写方法都是窄写入：使用调用方当前 SQLite connection，
// 不自行为业务事实开启嵌套事务。业务写入和可解释事实必须一起成功或回滚。

import { createHash, randomUUID } from "node:crypto";

import { contentHashOf, validateFlowDefinition } from "./domain.mjs";

const FLOW_TABLES = `
  CREATE TABLE IF NOT EXISTS flow_definitions (
    flow_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    plugin_id TEXT NOT NULL,
    title TEXT NOT NULL,
    definition_json TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (flow_id, version)
  );

  CREATE TABLE IF NOT EXISTS flow_pulses (
    id TEXT PRIMARY KEY,
    pulse_key TEXT NOT NULL,
    flow_id TEXT NOT NULL,
    flow_version INTEGER NOT NULL,
    trigger_type TEXT NOT NULL,
    trigger_ref TEXT,
    summary TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    outcome TEXT,
    UNIQUE (flow_id, pulse_key),
    FOREIGN KEY (flow_id, flow_version)
      REFERENCES flow_definitions(flow_id, version)
  );

  CREATE TABLE IF NOT EXISTS notification_deliveries (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    pulse_id TEXT REFERENCES flow_pulses(id),
    status TEXT NOT NULL,
    ready_at TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL,
    sent_at TEXT
  );

  CREATE TABLE IF NOT EXISTS flow_events (
    id TEXT PRIMARY KEY,
    pulse_id TEXT NOT NULL REFERENCES flow_pulses(id),
    flow_id TEXT NOT NULL,
    flow_version INTEGER NOT NULL,
    node_id TEXT NOT NULL,
    event_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    event_key TEXT NOT NULL,
    trigger_type TEXT NOT NULL,
    trigger_ref TEXT,
    actor TEXT,
    summary TEXT NOT NULL,
    error_json TEXT,
    notification_delivery_id TEXT NOT NULL
      REFERENCES notification_deliveries(id),
    occurred_at TEXT NOT NULL,
    UNIQUE (flow_id, event_key),
    FOREIGN KEY (flow_id, flow_version)
      REFERENCES flow_definitions(flow_id, version)
  );

  CREATE TABLE IF NOT EXISTS flow_event_references (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES flow_events(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    ref_type TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    plugin_id TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL,
    url TEXT,
    content_type TEXT,
    content_hash TEXT,
    metadata_json TEXT,
    snapshot_json TEXT,
    UNIQUE (event_id, role, ref_type, ref_id, plugin_id)
  );

  CREATE TABLE IF NOT EXISTS flow_lineage_links (
    id TEXT PRIMARY KEY,
    pulse_id TEXT NOT NULL REFERENCES flow_pulses(id),
    event_id TEXT NOT NULL REFERENCES flow_events(id),
    from_type TEXT NOT NULL,
    from_id TEXT NOT NULL,
    from_plugin_id TEXT NOT NULL DEFAULT '',
    to_type TEXT NOT NULL,
    to_id TEXT NOT NULL,
    to_plugin_id TEXT NOT NULL DEFAULT '',
    relation TEXT NOT NULL,
    summary TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (
      event_id, from_type, from_id, from_plugin_id,
      to_type, to_id, to_plugin_id, relation
    )
  );

  CREATE INDEX IF NOT EXISTS flow_pulses_recent
    ON flow_pulses(flow_id, started_at DESC);
  CREATE INDEX IF NOT EXISTS flow_events_pulse_time
    ON flow_events(pulse_id, occurred_at, id);
  CREATE INDEX IF NOT EXISTS flow_events_node_time
    ON flow_events(flow_id, node_id, occurred_at DESC);
  CREATE INDEX IF NOT EXISTS flow_event_references_lookup
    ON flow_event_references(ref_type, ref_id, plugin_id);
  CREATE INDEX IF NOT EXISTS flow_lineage_from
    ON flow_lineage_links(from_type, from_id, from_plugin_id);
  CREATE INDEX IF NOT EXISTS flow_lineage_to
    ON flow_lineage_links(to_type, to_id, to_plugin_id);
  CREATE INDEX IF NOT EXISTS notification_deliveries_ready
    ON notification_deliveries(status, next_attempt_at, ready_at, created_at);
`;

export class FlowStore {
  constructor(database) {
    this.database = database;
  }

  install() {
    this.database.exec(FLOW_TABLES);
  }

  // ---- 定义 ----

  registerDefinition(definition) {
    validateFlowDefinition(definition);
    const timestamp = new Date().toISOString();
    const contentHash = contentHashOf(definition);
    const existing = this.database.prepare(`
      SELECT content_hash FROM flow_definitions WHERE flow_id = ? AND version = ?
    `).get(definition.flowId, definition.version);
    if (existing && existing.content_hash !== contentHash) {
      const error = new Error(
        `Flow definition '${definition.flowId}' v${definition.version} content hash changed`,
      );
      error.code = "FLOW_DEFINITION_HASH_CHANGED";
      throw error;
    }
    this.database.prepare(`
      INSERT INTO flow_definitions (
        flow_id, version, plugin_id, title, definition_json, content_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(flow_id, version) DO NOTHING
    `).run(
      definition.flowId,
      definition.version,
      definition.pluginId,
      definition.title,
      JSON.stringify(definition),
      contentHash,
      timestamp,
    );
    return { ...definition, contentHash };
  }

  getDefinition(flowId, version) {
    const row = this.database.prepare(`
      SELECT * FROM flow_definitions WHERE flow_id = ? AND version = ?
    `).get(flowId, version);
    return row ? JSON.parse(row.definition_json) : null;
  }

  listDefinitionVersions(flowId) {
    return this.database.prepare(`
      SELECT flow_id, version, plugin_id, title, content_hash, created_at
      FROM flow_definitions WHERE flow_id = ? ORDER BY version
    `).all(flowId);
  }

  listDefinitions() {
    return this.database.prepare(`
      SELECT flow_id, MAX(version) AS version FROM flow_definitions
      GROUP BY flow_id ORDER BY flow_id
    `).all();
  }

  // ---- Pulse ----

  ensurePulse({
    pulseId = randomUUID(),
    pulseKey,
    flowId,
    flowVersion,
    triggerType,
    triggerRef = null,
    summary = null,
    startedAt,
  }) {
    this.database.prepare(`
      INSERT INTO flow_pulses (
        id, pulse_key, flow_id, flow_version, trigger_type, trigger_ref,
        summary, started_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(flow_id, pulse_key) DO NOTHING
    `).run(pulseId, pulseKey, flowId, flowVersion, triggerType, triggerRef, summary, startedAt);
    const row = this.database.prepare(`
      SELECT * FROM flow_pulses WHERE flow_id = ? AND pulse_key = ?
    `).get(flowId, pulseKey);
    return row;
  }

  closePulse({ pulseId, finishedAt, outcome }) {
    this.database.prepare(`
      UPDATE flow_pulses SET finished_at = ?, outcome = ? WHERE id = ? AND finished_at IS NULL
    `).run(finishedAt, outcome, pulseId);
  }

  getPulse(pulseId) {
    const row = this.database.prepare(`
      SELECT * FROM flow_pulses WHERE id = ?
    `).get(pulseId);
    return row ? pulseFromRow(row) : null;
  }

  // ---- NotificationDelivery ----

  ensureDelivery({
    deliveryId = randomUUID(),
    channelId,
    kind,
    dedupeKey,
    pulseId = null,
    status,
    readyAt = null,
    createdAt,
  }) {
    this.database.prepare(`
      INSERT INTO notification_deliveries (
        id, channel_id, kind, dedupe_key, pulse_id, status, ready_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedupe_key) DO NOTHING
    `).run(deliveryId, channelId, kind, dedupeKey, pulseId, status, readyAt, createdAt);
    const row = this.database.prepare(`
      SELECT * FROM notification_deliveries WHERE dedupe_key = ?
    `).get(dedupeKey);
    return row;
  }

  updateDelivery({ deliveryId, status, readyAt = null, nextAttemptAt = null, lastError = null, sentAt = null }) {
    this.database.prepare(`
      UPDATE notification_deliveries
      SET status = ?, ready_at = COALESCE(?, ready_at),
        next_attempt_at = COALESCE(?, next_attempt_at),
        last_error = COALESCE(?, last_error),
        sent_at = COALESCE(?, sent_at)
      WHERE id = ?
    `).run(status, readyAt, nextAttemptAt, lastError, sentAt, deliveryId);
  }

  closePulseDeliveries(pulseId) {
    // Pulse 关闭时其 collecting 摘要转 pending。
    this.database.prepare(`
      UPDATE notification_deliveries
      SET status = 'pending', ready_at = COALESCE(ready_at, ?)
      WHERE pulse_id = ? AND status = 'collecting'
    `).run(new Date().toISOString(), pulseId);
  }

  // ---- Event ----

  appendEvent({
    eventId = randomUUID(),
    pulseId,
    flowId,
    flowVersion,
    nodeId,
    name,
    type,
    eventKey,
    triggerType,
    triggerRef = null,
    actor = null,
    summary,
    error = null,
    notificationDeliveryId,
    occurredAt,
  }) {
    this.database.prepare(`
      INSERT INTO flow_events (
        id, pulse_id, flow_id, flow_version, node_id, event_name, event_type,
        event_key, trigger_type, trigger_ref, actor, summary, error_json,
        notification_delivery_id, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(flow_id, event_key) DO NOTHING
    `).run(
      eventId,
      pulseId,
      flowId,
      flowVersion,
      nodeId,
      name,
      type,
      eventKey,
      triggerType,
      triggerRef,
      actor,
      summary,
      error ? JSON.stringify(error) : null,
      notificationDeliveryId,
      occurredAt,
    );
    const row = this.database.prepare(`
      SELECT * FROM flow_events WHERE flow_id = ? AND event_key = ?
    `).get(flowId, eventKey);
    return row;
  }

  appendReference({
    eventId,
    role,
    type,
    refId,
    pluginId = "",
    label,
    url = null,
    contentType = null,
    contentHash = null,
    metadata = null,
    snapshot = null,
  }) {
    this.database.prepare(`
      INSERT INTO flow_event_references (
        id, event_id, role, ref_type, ref_id, plugin_id, label, url,
        content_type, content_hash, metadata_json, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id, role, ref_type, ref_id, plugin_id) DO NOTHING
    `).run(
      randomUUID(),
      eventId,
      role,
      type,
      refId,
      pluginId,
      label,
      url,
      contentType,
      contentHash,
      metadata ? JSON.stringify(metadata) : null,
      snapshot ? JSON.stringify(snapshot) : null,
    );
  }

  appendLineage({
    pulseId,
    eventId,
    from,
    to,
    relation,
    summary = null,
    createdAt,
  }) {
    this.database.prepare(`
      INSERT INTO flow_lineage_links (
        id, pulse_id, event_id, from_type, from_id, from_plugin_id,
        to_type, to_id, to_plugin_id, relation, summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(
        event_id, from_type, from_id, from_plugin_id,
        to_type, to_id, to_plugin_id, relation
      ) DO NOTHING
    `).run(
      randomUUID(),
      pulseId,
      eventId,
      from.type,
      from.id,
      from.pluginId ?? "",
      to.type,
      to.id,
      to.pluginId ?? "",
      relation,
      summary,
      createdAt,
    );
  }

  // ---- 查询 ----

  listPulses(flowId, { cursor = null, limit = 100 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 100, 500));
    const rows = cursor
      ? this.database.prepare(`
          SELECT * FROM flow_pulses
          WHERE flow_id = ? AND id < ?
          ORDER BY started_at DESC, id DESC LIMIT ?
        `).all(flowId, cursor, safeLimit)
      : this.database.prepare(`
          SELECT * FROM flow_pulses
          WHERE flow_id = ?
          ORDER BY started_at DESC, id DESC LIMIT ?
        `).all(flowId, safeLimit);
    return rows.map(pulseFromRow);
  }

  listEvents({ pulseId = null, flowId = null, nodeId = null, since = null, cursor = null, limit = 100 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 100, 500));
    const conditions = [];
    const params = [];
    if (pulseId) {
      conditions.push("pulse_id = ?");
      params.push(pulseId);
    }
    if (flowId) {
      conditions.push("flow_id = ?");
      params.push(flowId);
    }
    if (nodeId) {
      conditions.push("node_id = ?");
      params.push(nodeId);
    }
    if (since) {
      conditions.push("occurred_at >= ?");
      params.push(since);
    }
    if (cursor) {
      conditions.push("id < ?");
      params.push(cursor);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.database.prepare(`
      SELECT * FROM flow_events
      ${where}
      ORDER BY occurred_at DESC, id DESC LIMIT ?
    `).all(...params, safeLimit);
    return rows.map(eventFromRow);
  }

  getEvent(eventId) {
    const row = this.database.prepare(`
      SELECT * FROM flow_events WHERE id = ?
    `).get(eventId);
    return row ? eventFromRow(row) : null;
  }

  listEventReferences(eventId) {
    return this.database.prepare(`
      SELECT * FROM flow_event_references WHERE event_id = ? ORDER BY role, ref_type
    `).all(eventId).map(referenceFromRow);
  }

  listEventReferencesByRef({ refType, refId, pluginId = "" }) {
    return this.database.prepare(`
      SELECT * FROM flow_event_references
      WHERE ref_type = ? AND ref_id = ? AND plugin_id = ?
      ORDER BY event_id, role
    `).all(refType, refId, pluginId).map(referenceFromRow);
  }

  listDeliveryById(deliveryId) {
    const row = this.database.prepare(`
      SELECT * FROM notification_deliveries WHERE id = ?
    `).get(deliveryId);
    return row ? deliveryFromRow(row) : null;
  }

  getEventByDelivery(deliveryId) {
    const row = this.database.prepare(`
      SELECT * FROM flow_events WHERE notification_delivery_id = ?
    `).get(deliveryId);
    return row ? eventFromRow(row) : null;
  }

  listLineage({ from = null, to = null, depth = 3 } = {}) {
    const rows = [];
    if (from) {
      const frontier = [{ type: from.type, id: from.id, pluginId: from.pluginId ?? "" }];
      const seen = new Set();
      for (let level = 0; level < depth && frontier.length > 0; level += 1) {
        const current = frontier.splice(0);
        for (const node of current) {
          const key = `${node.type}:${node.pluginId}:${node.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const links = this.database.prepare(`
            SELECT * FROM flow_lineage_links
            WHERE from_type = ? AND from_id = ? AND from_plugin_id = ?
            ORDER BY created_at, id
          `).all(node.type, node.id, node.pluginId);
          for (const link of links) {
            rows.push(lineageFromRow(link));
            frontier.push({ type: link.to_type, id: link.to_id, pluginId: link.to_plugin_id });
          }
        }
      }
    }
    if (to) {
      const frontier = [{ type: to.type, id: to.id, pluginId: to.pluginId ?? "" }];
      const seen = new Set();
      for (let level = 0; level < depth && frontier.length > 0; level += 1) {
        const current = frontier.splice(0);
        for (const node of current) {
          const key = `${node.type}:${node.pluginId}:${node.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const links = this.database.prepare(`
            SELECT * FROM flow_lineage_links
            WHERE to_type = ? AND to_id = ? AND to_plugin_id = ?
            ORDER BY created_at, id
          `).all(node.type, node.id, node.pluginId);
          for (const link of links) {
            rows.push(lineageFromRow(link));
            frontier.push({ type: link.from_type, id: link.from_id, pluginId: link.from_plugin_id });
          }
        }
      }
    }
    // 去重
    const seen = new Set();
    return rows.filter((row) => {
      const key = JSON.stringify([row.id, row.eventId, row.from, row.to, row.relation]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  listDeliveries({ status = null, cursor = null, limit = 100 } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 100, 500));
    const conditions = [];
    const params = [];
    if (status) {
      conditions.push("status = ?");
      params.push(status);
    }
    if (cursor) {
      conditions.push("id < ?");
      params.push(cursor);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.database.prepare(`
      SELECT * FROM notification_deliveries
      ${where}
      ORDER BY created_at DESC, id DESC LIMIT ?
    `).all(...params, safeLimit);
    return rows.map(deliveryFromRow);
  }

  listReadyDeliveries(nowIso, limit = 10) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 10, 50));
    return this.database.prepare(`
      SELECT * FROM notification_deliveries
      WHERE status IN ('pending', 'failed')
        AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      ORDER BY ready_at, created_at LIMIT ?
    `).all(nowIso, safeLimit).map(deliveryFromRow);
  }
}

function pulseFromRow(row) {
  return {
    id: row.id,
    pulseKey: row.pulse_key,
    flowId: row.flow_id,
    flowVersion: row.flow_version,
    trigger: {
      type: row.trigger_type,
      ref: row.trigger_ref ?? null,
    },
    summary: row.summary ?? null,
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    outcome: row.outcome ?? null,
  };
}

function eventFromRow(row) {
  return {
    id: row.id,
    pulseId: row.pulse_id,
    flowId: row.flow_id,
    flowVersion: row.flow_version,
    nodeId: row.node_id,
    name: row.event_name,
    type: row.event_type,
    eventKey: row.event_key,
    triggerType: row.trigger_type,
    triggerRef: row.trigger_ref ?? null,
    actor: row.actor ?? null,
    summary: row.summary,
    error: row.error_json ? JSON.parse(row.error_json) : null,
    notificationDeliveryId: row.notification_delivery_id,
    occurredAt: row.occurred_at,
  };
}

function referenceFromRow(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    role: row.role,
    type: row.ref_type,
    refId: row.ref_id,
    pluginId: row.plugin_id,
    label: row.label,
    url: row.url ?? null,
    contentType: row.content_type ?? null,
    contentHash: row.content_hash ?? null,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    snapshot: row.snapshot_json ? JSON.parse(row.snapshot_json) : null,
  };
}

function lineageFromRow(row) {
  return {
    id: row.id,
    pulseId: row.pulse_id,
    eventId: row.event_id,
    from: {
      type: row.from_type,
      id: row.from_id,
      pluginId: row.from_plugin_id,
    },
    to: {
      type: row.to_type,
      id: row.to_id,
      pluginId: row.to_plugin_id,
    },
    relation: row.relation,
    summary: row.summary ?? null,
    createdAt: row.created_at,
  };
}

function deliveryFromRow(row) {
  return {
    id: row.id,
    channelId: row.channel_id,
    kind: row.kind,
    dedupeKey: row.dedupe_key,
    pulseId: row.pulse_id ?? null,
    status: row.status,
    readyAt: row.ready_at ?? null,
    attemptCount: row.attempt_count,
    nextAttemptAt: row.next_attempt_at ?? null,
    lastError: row.last_error ?? null,
    createdAt: row.created_at,
    sentAt: row.sent_at ?? null,
  };
}
