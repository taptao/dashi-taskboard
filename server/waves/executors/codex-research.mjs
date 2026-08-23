import {
  buildCodexArgs,
  normalizeCodexEvent,
  spawnCodexTurn,
} from "../../ai-chat-process.mjs";
import { signalProcessTree as defaultSignalProcessTree } from "../../../shared/process-tree.mjs";

const ALLOWED_DECISIONS = new Set([
  "continue",
  "wait_user",
  "promote_task",
  "complete_wave",
  "no_change",
]);
const ARTIFACT_KINDS = new Set([
  "evidence",
  "digest",
  "proposal",
  "deliverable",
  "policy_change",
]);
const RESULT_KEYS = ["artifacts", "decision", "summary"];
const ARTIFACT_KEYS = ["content", "externalUrl", "kind"];

function wait(milliseconds) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    timer.unref();
  });
}

function isPlainObject(value) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function hasExactKeys(value, expected) {
  return Object.keys(value).sort().join("\0") === expected.join("\0");
}

export function parseResearchResult(message) {
  let value;
  try {
    value = JSON.parse(message.trim());
  } catch {
    throw new Error("Codex research output was not a single JSON object");
  }
  if (!isPlainObject(value) || !hasExactKeys(value, RESULT_KEYS)) {
    throw new Error("Codex research output did not match the server contract");
  }
  if (value.decision === "review_task" || !ALLOWED_DECISIONS.has(value.decision)) {
    throw new Error("Codex research decision is not allowed");
  }
  if (typeof value.summary !== "string" || !value.summary.trim()) {
    throw new Error("Codex research summary is required");
  }
  if (!Array.isArray(value.artifacts)) {
    throw new Error("Codex research artifacts must be an array");
  }
  const artifacts = value.artifacts.map((artifact) => {
    if (!isPlainObject(artifact) || !hasExactKeys(artifact, ARTIFACT_KEYS)) {
      throw new Error("Codex research artifact did not match the server contract");
    }
    if (!ARTIFACT_KINDS.has(artifact.kind)) {
      throw new Error("Codex research artifact kind is not allowed");
    }
    if (!isPlainObject(artifact.content) || artifact.externalUrl !== null) {
      throw new Error("Codex research artifact content is invalid");
    }
    return {
      kind: artifact.kind,
      content: artifact.content,
      externalUrl: null,
    };
  });
  return { decision: value.decision, summary: value.summary.trim(), artifacts };
}

function buildResearchArgs(thread) {
  const args = buildCodexArgs(thread, []);
  args.splice(1, 0, "--ephemeral");
  const sandboxIndex = args.indexOf("-s");
  args[sandboxIndex + 1] = "read-only";
  const approvalIndex = args.indexOf('approval_policy="on-request"');
  if (approvalIndex !== -1) args[approvalIndex] = 'approval_policy="never"';
  const reviewerIndex = args.findIndex((value) => value.startsWith("approvals_reviewer="));
  if (reviewerIndex !== -1) args.splice(reviewerIndex - 1, 2);
  return args;
}

function compactTask(task) {
  return {
    identifier: task.identifier,
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    labels: task.labels,
  };
}

export function buildResearchPrompt(input, skillPath) {
  const payload = {
    objective: input.wave.objective,
    task: compactTask(input.task),
    inputs: input.items.map((item) => ({
      title: item.title,
      body: item.body,
      sourceUrl: item.sourceUrl,
      tags: item.tags,
      metadata: item.metadata,
      contentHash: item.contentHash,
      observedAt: item.observedAt,
    })),
    previousArtifacts: input.previousArtifacts.map((artifact) => ({
      kind: artifact.kind,
      content: artifact.content,
      externalUrl: artifact.externalUrl,
      contentHash: artifact.contentHash,
      createdAt: artifact.createdAt,
    })),
  };
  return [
    "You are running one server-owned Research Wave turn.",
    "Work read-only. Do not modify files, Taskboard records, task status, review status, leases, schedules, or chat records.",
    `The Taskboard reference skill is at ${skillPath}; it may be read for context but its mutation actions are forbidden in this turn.`,
    "Research the objective from the supplied task context and inputs. You may use read-only tools when useful.",
    "Your last assistant message must be exactly one JSON object with no Markdown fence and no surrounding text:",
    '{"decision":"continue|wait_user|promote_task|complete_wave|no_change","summary":"human-readable conclusion","artifacts":[{"kind":"evidence|digest|proposal|deliverable|policy_change","content":{},"externalUrl":null}]}',
    "Do not add IDs, Task status, review status, lease data, next-run timestamps, or any other top-level or Artifact fields.",
    "Research Wave V1 does not allow the review_task decision.",
    "Server-owned context follows:",
    JSON.stringify(payload),
  ].join("\n\n");
}

function workspaceFor(input) {
  if (input.task.developmentContext?.type === "worktree") {
    return input.task.developmentContext.path;
  }
  return input.task.threadBinding?.workspacePath ?? input.project?.workspacePath ?? null;
}

export class CodexResearchExecutor {
  constructor({
    executable,
    env = process.env,
    skillPath,
    signalProcessTree = defaultSignalProcessTree,
    killGraceMs = 1_000,
  }) {
    this.executable = executable;
    this.env = env;
    this.skillPath = skillPath;
    this.signalProcessTree = signalProcessTree;
    this.killGraceMs = killGraceMs;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async execute(input) {
    if (this.closed) throw new Error("Codex research executor is closed");
    if (this.active.has(input.runId)) throw new Error("Codex research Run is already active");
    const workspacePath = workspaceFor(input);
    if (!workspacePath) throw new Error("Codex research workspace is unavailable");
    const thread = {
      origin: {
        projectId: input.project.id,
        projectName: input.project.name,
        workspacePath,
      },
      model: input.resolvedConfig.executor.model,
      reasoningEffort: input.resolvedConfig.executor.reasoningEffort,
      sandbox: "read-only",
      codexThreadId: null,
    };
    let lastAgentMessage = null;
    let turnCompleted = false;
    let usage = {};
    let terminalError = "";
    const { child, completion } = spawnCodexTurn({
      executable: this.executable,
      args: buildResearchArgs(thread),
      prompt: buildResearchPrompt(input, this.skillPath),
      env: this.env,
      onRawEvent: (raw) => {
        const normalized = normalizeCodexEvent(raw);
        if (!normalized) return;
        if (
          raw.type === "item.completed"
          && normalized.type === "agent_message"
          && normalized.role === "assistant"
        ) {
          lastAgentMessage = normalized.content;
        } else if (raw.type === "turn.completed") {
          turnCompleted = true;
          usage = normalized.data.usage ?? {};
        } else if (raw.type === "turn.failed") {
          terminalError = normalized.content || "Codex research turn failed";
        }
      },
    });
    this.active.set(input.runId, child);
    const tracked = (async () => {
      let processResult;
      try {
        processResult = await completion;
      } catch (error) {
        if (error?.message?.includes("malformed JSONL")) {
          throw new Error("Codex research output was malformed");
        }
        throw new Error("Codex research process failed");
      }
      if (processResult.exitCode !== 0) {
        throw new Error(`Codex research process exited with code ${processResult.exitCode ?? "unknown"}`);
      }
      if (terminalError) throw new Error("Codex research turn failed");
      if (!turnCompleted) throw new Error("Codex research turn did not complete");
      if (lastAgentMessage === null) throw new Error("Codex research result was missing");
      return { ...parseResearchResult(lastAgentMessage), usage };
    })();
    this.completions.set(input.runId, tracked);
    try {
      return await tracked;
    } finally {
      if (this.active.get(input.runId) === child) this.active.delete(input.runId);
      if (this.completions.get(input.runId) === tracked) this.completions.delete(input.runId);
    }
  }

  async interrupt(runId) {
    const child = this.active.get(runId);
    if (!child) return;
    this.signalProcessTree(child, "SIGTERM");
    const completion = this.completions.get(runId);
    if (completion) {
      await Promise.race([completion.catch(() => {}), wait(this.killGraceMs)]);
    }
    if (this.active.get(runId) === child) this.signalProcessTree(child, "SIGKILL");
  }

  async close() {
    this.closed = true;
    const runIds = [...this.active.keys()];
    await Promise.allSettled(runIds.map((runId) => this.interrupt(runId)));
    await Promise.allSettled([...this.completions.values()]);
  }
}
