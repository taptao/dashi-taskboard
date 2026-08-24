// Flow 视图的 DTO 类型，与 server/flows/query-service.mjs 输出对应。

export type FlowNodeRole = "source" | "process" | "gate" | "task" | "output";

export interface FlowNodeDefinition {
  id: string;
  role: FlowNodeRole;
  title: string;
  description?: string;
  capabilityId?: string;
  trigger: {
    type: "event" | "schedule" | "manual" | "upstream";
    description: string;
  };
  inputTypes: string[];
  outputTypes: string[];
}

export interface FlowEdgeDefinition {
  id: string;
  from: string;
  to: string;
  condition: "always" | "success" | "failure" | "approved" | "rejected" | "no_change";
  label?: string;
}

export interface FlowDefinition {
  pluginId: string;
  flowId: string;
  version: number;
  title: string;
  description?: string;
  nodes: FlowNodeDefinition[];
  edges: FlowEdgeDefinition[];
}

export interface FlowNodeStat {
  nodeId: string;
  eventCount: number;
  lastActivityAt: string | null;
  statuses: string[];
}

export interface FlowEdgeStat {
  edgeId: string;
  from: string;
  to: string;
  condition: string;
  label: string | null;
  recentFlow: number;
  lastActivityAt: string | null;
}

export interface FlowReference {
  id: string;
  eventId: string;
  role: "input" | "output" | "affected";
  type: string;
  refId: string;
  pluginId: string;
  label: string;
  url: string | null;
  contentType: string | null;
  contentHash: string | null;
  metadata: Record<string, unknown> | null;
  snapshot: Record<string, unknown> | null;
  resolved?: {
    title: string;
    status: string | null;
    identifier?: string;
    projectId?: string;
    url: string | null;
  };
}

export interface FlowEvent {
  id: string;
  pulseId: string;
  flowId: string;
  flowVersion: number;
  nodeId: string;
  name: string;
  type: string;
  eventKey: string;
  triggerType: string;
  triggerRef: string | null;
  actor: string | null;
  summary: string;
  error: { code?: string; message: string } | null;
  notificationDeliveryId: string;
  occurredAt: string;
  references: FlowReference[];
  deliveryStatus: string | null;
}

export interface FlowPulse {
  id: string;
  pulseKey: string;
  flowId: string;
  flowVersion: number;
  trigger: {
    type: string;
    ref: string | null;
  };
  summary: string | null;
  startedAt: string;
  finishedAt: string | null;
  outcome: string | null;
}

export interface FlowPulseView extends FlowPulse {
  path: string[];
  events: FlowEvent[];
  inputCount: number;
  outputCount: number;
  eventCount: number;
}

export interface NotificationDelivery {
  id: string;
  channelId: string;
  kind: string;
  dedupeKey: string;
  pulseId: string | null;
  status: string;
  readyAt: string | null;
  attemptCount: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface FlowViewData {
  flowId: string;
  version: number;
  definition: FlowDefinition;
  window: { hours: number; since: string };
  nodes: FlowNodeStat[];
  edges: FlowEdgeStat[];
  recentPulses: FlowPulseView[];
  selectedPulse: FlowPulseView | null;
  notifications: {
    backlog: number;
    failed: number;
    recent: NotificationDelivery[];
  };
}

export interface FlowJourney {
  center: { type: string; id: string; pluginId: string };
  upstream: Array<{ type: string; id: string; pluginId: string; relation: string; summary: string | null }>;
  downstream: Array<{ type: string; id: string; pluginId: string; relation: string; summary: string | null }>;
  events: FlowEvent[];
  pulses: FlowPulse[];
  definitionVersions: FlowDefinition[];
}
