export const WAVE_KINDS = ["research", "execution", "monitor", "coffee-review"];
export const WAVE_ARTIFACT_KINDS = [
  "source", "evidence", "digest", "proposal", "deliverable", "policy_change",
  "coffee-review-candidate", "coffee-decision",
];
export const WAVE_STATUSES = [
  "draft", "ready", "running", "waiting_review",
  "blocked", "paused", "completed", "canceled",
];
export const WAVE_OWNER_STATUSES = [
  "ready", "running", "waiting_review", "blocked", "paused",
];
export const WAVE_RUN_STATUSES = [
  "queued", "running", "succeeded", "failed", "skipped", "interrupted",
];
export const WAVE_DECISIONS = [
  "continue", "wait_user", "promote_task",
  "review_task", "complete_wave", "no_change",
];
export const WAVE_REVIEW_STATUSES = [
  "not_required", "pending", "approved", "rejected",
];

const CADENCE_INTERVALS = new Set([5, 10, 15, 30, 60]);
const POLICY_DEFAULTS = {
  version: 1,
  provider: { type: "manual" },
  executor: {
    type: "local",
    model: null,
    reasoningEffort: null,
    sandbox: "read-only",
  },
  limits: {
    maxInputs: 20,
    maxRunsPerDay: 12,
    timeoutSeconds: 900,
  },
};

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function rejectUnknownKeys(value, allowed, name) {
  if (!isPlainObject(value)) throw new Error(`${name} must be an object`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${name} contains unknown key '${key}'`);
  }
}

function boundedInteger(value, name, minimum, maximum) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

export function waveOwnsTask(status) {
  return WAVE_OWNER_STATUSES.includes(status);
}

export function normalizeCadence(value) {
  rejectUnknownKeys(value, ["type", "intervalMinutes"], "cadence");
  if (value.type === "manual" && Object.keys(value).length === 1) return { type: "manual" };
  if (value.type === "interval" && Object.keys(value).length === 2 && CADENCE_INTERVALS.has(value.intervalMinutes)) {
    return { type: "interval", intervalMinutes: value.intervalMinutes };
  }
  throw new Error("cadence must be { type: 'manual' } or a supported interval cadence");
}

export function normalizeWavePolicy(value = {}) {
  rejectUnknownKeys(value, ["version", "provider", "executor", "limits"], "policy");
  const provider = value.provider ?? POLICY_DEFAULTS.provider;
  const executor = value.executor ?? POLICY_DEFAULTS.executor;
  const limits = value.limits ?? POLICY_DEFAULTS.limits;

  if (value.version !== undefined && value.version !== 1) {
    throw new Error("policy.version must be 1");
  }
  rejectUnknownKeys(provider, ["type", "sourceUrl", "query", "days"], "policy.provider");
  const providerType = provider.type ?? POLICY_DEFAULTS.provider.type;
  if (providerType === "manual" && Object.keys(provider).length > 1) {
    throw new Error("manual provider takes no extra fields");
  }
  if (!["manual", "rss", "tavily"].includes(providerType)) {
    throw new Error("policy.provider.type must be 'manual', 'rss' or 'tavily'");
  }
  if (providerType === "rss") {
    if (typeof provider.sourceUrl !== "string" || !provider.sourceUrl.trim()) {
      throw new Error("RSS provider requires a sourceUrl");
    }
    try {
      new URL(provider.sourceUrl);
    } catch {
      throw new Error("RSS provider sourceUrl must be a URL");
    }
  }
  if (providerType === "tavily") {
    if (typeof provider.query !== "string" || !provider.query.trim()) {
      throw new Error("Tavily provider requires a query");
    }
    if (provider.days !== undefined && (
      !Number.isInteger(provider.days) || provider.days < 1 || provider.days > 30
    )) {
      throw new Error("Tavily provider days must be an integer between 1 and 30");
    }
  }
  rejectUnknownKeys(executor, ["type", "model", "reasoningEffort", "sandbox"], "policy.executor");
  const executorType = executor.type ?? POLICY_DEFAULTS.executor.type;
  if (!["local", "codex-research", "coffee-review", "codex-task", "deepseek"].includes(executorType)) {
    throw new Error(
      "policy.executor.type must be 'local', 'codex-research', 'coffee-review', 'codex-task' or 'deepseek'",
    );
  }
  for (const key of ["model", "reasoningEffort"]) {
    if (executor[key] !== undefined && executor[key] !== null && typeof executor[key] !== "string") {
      throw new Error(`policy.executor.${key} must be a string or null`);
    }
  }
  const fixedSandbox = executorType === "codex-task" ? "workspace-write" : "read-only";
  if (executor.sandbox !== undefined && executor.sandbox !== fixedSandbox) {
    throw new Error(`policy.executor.sandbox must be '${fixedSandbox}'`);
  }
  rejectUnknownKeys(limits, ["maxInputs", "maxRunsPerDay", "timeoutSeconds"], "policy.limits");

  return {
    version: 1,
    provider: {
      type: providerType,
      ...(providerType === "rss" ? { sourceUrl: provider.sourceUrl } : {}),
      ...(providerType === "tavily"
        ? { query: provider.query, ...(provider.days !== undefined ? { days: provider.days } : {}) }
        : {}),
    },
    executor: {
      type: executorType,
      model: executor.model ?? null,
      reasoningEffort: executor.reasoningEffort ?? null,
      sandbox: fixedSandbox,
    },
    limits: {
      maxInputs: boundedInteger(limits.maxInputs ?? POLICY_DEFAULTS.limits.maxInputs, "policy.limits.maxInputs", 1, 100),
      maxRunsPerDay: boundedInteger(limits.maxRunsPerDay ?? POLICY_DEFAULTS.limits.maxRunsPerDay, "policy.limits.maxRunsPerDay", 1, 100),
      timeoutSeconds: boundedInteger(limits.timeoutSeconds ?? POLICY_DEFAULTS.limits.timeoutSeconds, "policy.limits.timeoutSeconds", 30, 3600),
    },
  };
}

export function resolveRunOutcome(decision, taskStatus) {
  if (!WAVE_DECISIONS.includes(decision)) throw new Error(`Unknown Wave decision '${decision}'`);
  if (decision === "promote_task" && taskStatus !== "backlog") {
    throw new Error("promote_task requires a backlog Task");
  }
  if (decision === "review_task" && taskStatus !== "in_progress") {
    throw new Error("review_task requires an in_progress Task");
  }
  if (["continue", "no_change"].includes(decision)) {
    return { waveStatus: "ready", reviewStatus: "not_required", taskStatus: null };
  }
  if (decision === "complete_wave") {
    return { waveStatus: "completed", reviewStatus: "not_required", taskStatus: null };
  }
  return { waveStatus: "waiting_review", reviewStatus: "pending", taskStatus: null };
}

export function resolveReviewOutcome({ decision, approved, taskStatus }) {
  if (!["wait_user", "promote_task", "review_task"].includes(decision)) {
    throw new Error(`Decision '${decision}' does not require review`);
  }
  if (typeof approved !== "boolean") throw new Error("approved must be a boolean");
  if (!approved) {
    return { waveStatus: "ready", reviewStatus: "rejected", taskStatus: null };
  }
  if (decision === "wait_user") {
    return { waveStatus: "ready", reviewStatus: "approved", taskStatus: null };
  }
  if (decision === "promote_task") {
    if (taskStatus !== "backlog") throw new Error("promote_task requires a backlog Task");
    return { waveStatus: "completed", reviewStatus: "approved", taskStatus: "todo" };
  }
  if (taskStatus !== "in_progress") throw new Error("review_task requires an in_progress Task");
  return { waveStatus: "completed", reviewStatus: "approved", taskStatus: "in_review" };
}
