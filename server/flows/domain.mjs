import { createHash } from "node:crypto";

// Flow 观察层的稳定枚举与定义校验。Task/Wave 负责执行，Flow 负责解释；
// 这里只描述业务拓扑和不可变事实的合法形态，不包含执行逻辑。

export const FLOW_NODE_ROLES = ["source", "process", "gate", "task", "output"];
export const FLOW_EDGE_CONDITIONS = [
  "always",
  "success",
  "failure",
  "approved",
  "rejected",
  "no_change",
];
export const FLOW_TRIGGER_TYPES = ["event", "schedule", "manual", "upstream"];
export const FLOW_EVENT_TYPES = [
  "received",
  "started",
  "succeeded",
  "failed",
  "waiting",
  "approved",
  "rejected",
  "canceled",
];
export const FLOW_REFERENCE_ROLES = ["input", "output", "affected"];
export const FLOW_REFERENCE_TYPES = [
  "task",
  "wave",
  "run",
  "artifact",
  "external",
  "file",
];
export const FLOW_LINEAGE_RELATIONS = [
  "derived_from",
  "deduplicated_from",
  "clustered_from",
  "proposed_from",
  "promoted_to",
  "merged_into",
  "split_into",
  "supplemented_by",
  "published_as",
];
export const NOTIFICATION_STATUSES = [
  "collecting",
  "pending",
  "sending",
  "sent",
  "failed",
  "unconfigured",
];
export const NOTIFICATION_KINDS = ["key_event", "pulse_digest"];

function invalid(message) {
  const error = new Error(message);
  error.code = "INVALID_FLOW_DEFINITION";
  return error;
}

export function validateFlowDefinition(definition) {
  if (!definition || typeof definition !== "object") throw invalid("definition must be an object");
  if (typeof definition.pluginId !== "string" || !definition.pluginId) {
    throw invalid("definition.pluginId must be a non-empty string");
  }
  if (typeof definition.flowId !== "string" || !definition.flowId) {
    throw invalid("definition.flowId must be a non-empty string");
  }
  if (!Number.isInteger(definition.version) || definition.version < 1) {
    throw invalid("definition.version must be a positive integer");
  }
  if (typeof definition.title !== "string" || !definition.title) {
    throw invalid("definition.title must be a non-empty string");
  }
  if (!Array.isArray(definition.nodes) || definition.nodes.length === 0) {
    throw invalid("definition.nodes must be a non-empty array");
  }
  if (!Array.isArray(definition.edges)) throw invalid("definition.edges must be an array");
  const nodeIds = new Set();
  for (const node of definition.nodes) {
    if (!node || typeof node.id !== "string" || !node.id) {
      throw invalid("node.id must be a non-empty string");
    }
    if (nodeIds.has(node.id)) throw invalid(`node id '${node.id}' is duplicated`);
    nodeIds.add(node.id);
    if (!FLOW_NODE_ROLES.includes(node.role)) {
      throw invalid(`node '${node.id}' has unknown role '${node.role}'`);
    }
    if (typeof node.title !== "string" || !node.title) {
      throw invalid(`node '${node.id}' must have a title`);
    }
    const trigger = node.trigger ?? {};
    if (!FLOW_TRIGGER_TYPES.includes(trigger.type)) {
      throw invalid(`node '${node.id}' has unknown trigger type`);
    }
    if (!Array.isArray(node.inputTypes) || !Array.isArray(node.outputTypes)) {
      throw invalid(`node '${node.id}' must declare inputTypes and outputTypes arrays`);
    }
  }
  for (const edge of definition.edges) {
    if (!edge || typeof edge.id !== "string" || !edge.id) throw invalid("edge.id must be a string");
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      throw invalid(`edge '${edge.id}' references a missing node`);
    }
    if (!FLOW_EDGE_CONDITIONS.includes(edge.condition)) {
      throw invalid(`edge '${edge.id}' has unknown condition '${edge.condition}'`);
    }
  }
  if (!definition.nodes.some((node) => node.role === "source")) {
    throw invalid("definition must contain at least one source node");
  }
  return definition;
}

export function contentHashOf(definition) {
  return createHash("sha256").update(JSON.stringify(definition)).digest("hex");
}
