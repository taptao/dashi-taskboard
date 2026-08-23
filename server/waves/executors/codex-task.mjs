import {
  buildCodexArgs,
  normalizeCodexEvent,
  spawnCodexTurn,
} from "../../ai-chat-process.mjs";
import { signalProcessTree as defaultSignalProcessTree } from "../../../shared/process-tree.mjs";

const RESULT_KEYS = ["summary", "changes", "artifacts"];
const ARTIFACT_KEYS = ["content", "externalUrl", "kind"];
const ARTIFACT_KINDS = new Set(["evidence", "digest", "deliverable"]);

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
  return Object.keys(value).sort().join("\0")
    === expected.slice().sort().join("\0");
}

function parseTaskResult(message) {
  let value;
  try {
    value = JSON.parse(message.trim());
  } catch {
    throw new Error("Codex task output was not a single JSON object");
  }
  if (!isPlainObject(value) || !hasExactKeys(value, RESULT_KEYS)) {
    throw new Error("Codex task output did not match the server contract");
  }
  if (typeof value.summary !== "string" || !value.summary.trim()) {
    throw new Error("Codex task summary is required");
  }
  if (!Array.isArray(value.changes) || value.changes.some((change) => typeof change !== "string")) {
    throw new Error("Codex task changes must be an array of strings");
  }
  if (!Array.isArray(value.artifacts)) {
    throw new Error("Codex task artifacts must be an array");
  }
  const artifacts = value.artifacts.map((artifact) => {
    if (!isPlainObject(artifact) || !hasExactKeys(artifact, ARTIFACT_KEYS)) {
      throw new Error("Codex task artifact did not match the server contract");
    }
    if (!ARTIFACT_KINDS.has(artifact.kind)) {
      throw new Error("Codex task artifact kind is not allowed");
    }
    if (!isPlainObject(artifact.content) || artifact.externalUrl !== null) {
      throw new Error("Codex task artifact content is invalid");
    }
    return {
      kind: artifact.kind,
      content: artifact.content,
      externalUrl: null,
    };
  });
  return {
    summary: value.summary.trim(),
    changes: value.changes,
    artifacts,
  };
}

function buildTaskArgs(thread) {
  const args = buildCodexArgs(thread, []);
  args.splice(1, 0, "--ephemeral");
  const sandboxIndex = args.indexOf("-s");
  args[sandboxIndex + 1] = "workspace-write";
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

function buildTaskPrompt(input, skillPath) {
  const payload = {
    objective: input.wave.objective,
    task: compactTask(input.task),
    comments: input.comments.map((comment) => ({
      author: comment.authorName,
      body: comment.body,
    })),
    workspacePath: input.workspacePath,
  };
  return [
    "You are running one server-owned Execution Wave turn for an approved task.",
    `The Taskboard reference skill is at ${skillPath}; it may be read for context.`,
    "Implement the task in the given workspace: read the issue, do the work, and verify it.",
    "Work inside the workspace only; do not modify Taskboard records, review status, leases, or schedules.",
    "Your last assistant message must be exactly one JSON object with no Markdown fence and no surrounding text:",
    '{"summary":"human-readable completion summary","changes":["file or behavior change"],"artifacts":[{"kind":"evidence|digest|deliverable","content":{},"externalUrl":null}]}',
    "Do not add IDs, Task status, review status, lease data, next-run timestamps, or any other top-level or Artifact fields.",
    "Server-owned context follows:",
    JSON.stringify(payload),
  ].join("\n\n");
}

export class CodexTaskExecutor {
  constructor({
    executable,
    env = process.env,
    skillPath,
    listComments = async () => [],
    signalProcessTree = defaultSignalProcessTree,
    killGraceMs = 1_000,
  }) {
    this.executable = executable;
    this.env = env;
    this.skillPath = skillPath;
    this.listComments = listComments;
    this.signalProcessTree = signalProcessTree;
    this.killGraceMs = killGraceMs;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async execute(input) {
    if (this.closed) throw new Error("Codex task executor is closed");
    if (this.active.has(input.runId)) throw new Error("Codex task Run is already active");
    const workspacePath = input.task.developmentContext?.type === "worktree"
      ? input.task.developmentContext.path
      : input.task.threadBinding?.workspacePath ?? input.project?.workspacePath ?? null;
    if (!workspacePath) throw new Error("Codex task workspace is unavailable");
    let comments = [];
    try {
      comments = await this.listComments(input.task.id);
    } catch {
      comments = [];
    }
    const thread = {
      origin: {
        projectId: input.project.id,
        projectName: input.project.name,
        workspacePath,
      },
      model: input.resolvedConfig.executor.model,
      reasoningEffort: input.resolvedConfig.executor.reasoningEffort,
      sandbox: "workspace-write",
      codexThreadId: null,
    };
    let lastAgentMessage = null;
    let turnCompleted = false;
    let terminalError = "";
    const { child, completion } = spawnCodexTurn({
      executable: this.executable,
      args: buildTaskArgs(thread),
      prompt: buildTaskPrompt({ ...input, workspacePath, comments }, this.skillPath),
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
        } else if (raw.type === "turn.failed") {
          terminalError = normalized.content || "Codex task turn failed";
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
          throw new Error("Codex task output was malformed");
        }
        throw new Error("Codex task process failed");
      }
      if (processResult.exitCode !== 0) {
        throw new Error(`Codex task process exited with code ${processResult.exitCode ?? "unknown"}`);
      }
      if (terminalError) throw new Error("Codex task turn failed");
      if (!turnCompleted) throw new Error("Codex task turn did not complete");
      if (lastAgentMessage === null) throw new Error("Codex task result was missing");
      return parseTaskResult(lastAgentMessage);
    })();
    this.completions.set(input.runId, tracked);
    try {
      const result = await tracked;
      return {
        decision: "review_task",
        summary: result.changes.length > 0
          ? `${result.summary}\n变更:${result.changes.join(";")}`
          : result.summary,
        artifacts: result.artifacts,
      };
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
    await Promise.allSettled([...this.active.keys()].map((runId) => this.interrupt(runId)));
  }
}
