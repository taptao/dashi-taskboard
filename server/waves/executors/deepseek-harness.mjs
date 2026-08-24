/**
 * DeepSeek Harness Wave executor: for each Stream Wave Run it spawns a
 * restricted headless worker (`dsh-jsonrpc-agent` + worker.cordis.yml),
 * drives the Wave prompt over the SDK JSON-RPC protocol, waits for the
 * worker to go idle, and returns the `wave_finish` outcome the worker
 * submitted to the Taskboard.
 *
 * The worker owns no taskboard state: its six Wave tools call back into the
 * internal Wave Run API with the run token issued by the server. When the
 * Harness is not configured the executor fails the Run with
 * HARNESS_UNAVAILABLE — it never silently falls back to the direct API.
 *
 * @module taskboard/waves/executors/deepseek-harness
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

function executorError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** Newline-delimited JSON-RPC 2.0 client over one child's stdio. */
class JsonRpcClient {
  constructor(child, { requestTimeoutMs = 60_000 } = {}) {
    this.child = child;
    this.requestTimeoutMs = requestTimeoutMs;
    this.buffer = "";
    this.nextId = 1;
    this.pending = new Map();
    this.notificationHandlers = [];
    this.closed = false;
    child.stdout.on("data", (chunk) => this.#onData(chunk));
    child.stdout.on("error", () => {});
  }

  #onData(chunk) {
    this.buffer += chunk.toString("utf8");
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let frame;
      try {
        frame = JSON.parse(line);
      } catch {
        continue;
      }
      if (frame.method !== undefined && frame.id === undefined) {
        for (const handler of this.notificationHandlers) {
          try {
            handler(frame.method, frame.params ?? {});
          } catch {
            // a notification handler must never break the wire
          }
        }
        continue;
      }
      const pending = this.pending.get(frame.id);
      if (!pending) continue;
      this.pending.delete(frame.id);
      clearTimeout(pending.timer);
      if (frame.error !== undefined) {
        pending.reject(executorError("WORKER_RPC_ERROR", frame.error.message ?? "worker request failed"));
      } else {
        pending.resolve(frame.result);
      }
    }
  }

  request(method, params = {}) {
    if (this.closed) return Promise.reject(executorError("WORKER_CLOSED", "worker is closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(executorError("WORKER_RPC_TIMEOUT", `worker request '${method}' timed out`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  onNotification(handler) {
    this.notificationHandlers.push(handler);
  }

  close() {
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(executorError("WORKER_CLOSED", "worker closed before the request completed"));
    }
    this.pending.clear();
  }
}

/** Compose the Wave prompt: objective, stage contract, and finish rule. */
function wavePrompt({ wave, stream, items, previousArtifacts }) {
  const lines = [
    `You are a Wave Workspace worker for the Stream "${stream.title}".`,
    "",
    `Stream objective: ${stream.objective}`,
    `This Wave's objective: ${wave.objective}`,
    "",
    "Work through the five stages in order — sources, signals, insights, ideas, tasks — emitting artifacts as you converge:",
    "- sources: distill each clue you read into a source artifact.",
    "- signals: notice patterns across sources and emit signal artifacts.",
    "- insights: explain what the signals mean and emit insight artifacts.",
    "- ideas: propose concrete, actionable ideas and emit idea artifacts; set requiresGate: true for ideas worth doing.",
    "- tasks: never create tasks yourself; ideas you gate become tasks only after a human approves them.",
    "",
    "Rules:",
    "- Call wave_get_context first, then wave_read_source for the clues you need.",
    "- Give every artifact a stable clientKey and link it to the artifacts it rests on with wave_link_artifacts.",
    "- Do not invent evidence: cite real clientKeys; list open questions under uncertainties.",
    "- Do not try to use tools other than the six wave_* tools.",
    "- When you have converged, call wave_finish ONCE with request_gate when gated ideas exist, continue when you need another Wave, no_change when nothing is actionable, or complete_wave when the objective is fully resolved.",
  ];
  if (items.length > 0) {
    lines.push("", "Clue inputs for this Wave (read them with wave_read_source):");
    for (const item of items) {
      lines.push(`- ${item.id}: ${item.title}`);
    }
  }
  if (previousArtifacts.length > 0) {
    lines.push("", "Prior artifacts of this Stream (search with wave_search_artifacts; link to them with their clientKey):");
    for (const artifact of previousArtifacts.slice(-10)) {
      const key = artifact.clientKey ? ` (${artifact.clientKey})` : "";
      lines.push(`- [${artifact.stage}/${artifact.kind}] ${artifact.title ?? artifact.id}${key}`);
    }
  }
  return lines.join("\n");
}

export class DeepSeekHarnessExecutor {
  constructor({
    harnessRoot,
    workerDir,
    sessionRoot,
    callbackBaseUrl,
    apiKey,
    model = "deepseek-v4-flash",
    harnessRunApi = null,
  }) {
    this.harnessRoot = harnessRoot;
    this.workerDir = workerDir;
    this.sessionRoot = sessionRoot;
    this.callbackBaseUrl = callbackBaseUrl;
    this.apiKey = apiKey;
    this.model = model;
    this.harnessRunApi = harnessRunApi;
    this.children = new Map();
    this.closed = false;
  }

  #agentBin() {
    return path.join(this.harnessRoot, "packages", "examples", "jsonrpc-demo", "lib", "bin.js");
  }

  async #ensureWorkerPlugins() {
    // The worker config resolves bare @deepseek-ai plugins through the
    // Harness examples workspace node_modules (upward node_modules lookup).
    const link = path.join(this.workerDir, "node_modules", "@deepseek-ai");
    if (existsSync(link)) return;
    await mkdir(path.join(this.workerDir, "node_modules"), { recursive: true });
    await symlink(
      path.join(this.harnessRoot, "examples", "node_modules", "@deepseek-ai"),
      link,
      "dir",
    );
  }

  #promptEnvironment({ runId, token, prompt }) {
    return {
      ...process.env,
      DSH_CORDIS_CONFIG: path.join(this.workerDir, "worker.cordis.yml"),
      DSH_SESSION_ROOT: this.sessionRoot,
      DSH_MODEL: this.model,
      DEEPSEEK_API_KEY: this.apiKey,
      DSH_SYSTEM_PROMPT: prompt,
      TASKBOARD_WAVE_RUN_URL: this.callbackBaseUrl,
      TASKBOARD_WAVE_RUN_ID: runId,
      TASKBOARD_WAVE_RUN_TOKEN: token,
    };
  }

  async execute({ runId, stream, wave, project, items, previousArtifacts, resolvedConfig, token }) {
    if (this.closed) throw executorError("HARNESS_UNAVAILABLE", "DeepSeek Harness Worker is not configured");
    if (!this.harnessRoot || !this.apiKey || !this.harnessRunApi) {
      throw executorError(
        "HARNESS_UNAVAILABLE",
        "DeepSeek Harness Worker is not configured (DEEPSEEK_HARNESS_ROOT, DEEPSEEK_API_KEY and the Taskboard worker config are required)",
      );
    }
    const agentBin = this.#agentBin();
    if (!existsSync(agentBin)) {
      throw executorError(
        "HARNESS_UNAVAILABLE",
        `DeepSeek Harness Worker runtime is not built: missing '${agentBin}' (run the Harness build first)`,
      );
    }
    await this.#ensureWorkerPlugins();

    const prompt = wavePrompt({ wave, stream, items, previousArtifacts });
    const child = spawn("node", [agentBin], {
      cwd: this.workerDir,
      env: this.#promptEnvironment({ runId, token, prompt }),
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.children.set(runId, child);
    const client = new JsonRpcClient(child, { requestTimeoutMs: 60_000 });
    child.on("error", (error) => client.requestError = error);

    let stderrTail = "";
    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4096);
    });

    const timeoutMs = (resolvedConfig?.limits?.timeoutSeconds ?? 900) * 1000;
    let idleResolve = null;
    const idlePromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(executorError("WORKER_IDLE_TIMEOUT", "the Wave worker did not go idle in time"));
      }, timeoutMs);
      timer.unref?.();
      idleResolve = (status) => {
        clearTimeout(timer);
        resolve(status);
      };
    });
    client.onNotification((method, params) => {
      if (method === "session.status" && params.sessionId === runId && params.status === "idle") {
        idleResolve?.(params.status);
      }
    });

    try {
      const workspaceCwd = project?.workspacePath ?? this.sessionRoot;
      const info = await client.request("initialize", {
        cwd: workspaceCwd,
        provider: "deepseek-official",
        model: this.model,
      });
      if (info?.serverInfo?.name !== "deepseek-harness-sdk-runtime") {
        throw executorError("HARNESS_UNAVAILABLE", "the Wave worker runtime handshake failed");
      }
      await client.request("session/prompt", {
        sessionId: runId,
        contentBlocks: [{ type: "text", text: prompt }],
      });
      await idlePromise;
      if (!this.harnessRunApi) {
        throw executorError("HARNESS_UNAVAILABLE", "the Wave Run session is not wired to the Taskboard");
      }
      const outcome = await this.harnessRunApi.waitForFinish(runId, timeoutMs);
      return { decision: outcome.decision, summary: outcome.summary ?? null };
    } catch (error) {
      throw executorError(error.code ?? "HARNESS_WORKER_FAILED", error.message);
    } finally {
      client.close();
      try {
        await client.request("shutdown").catch(() => {});
      } finally {
        child.stdin.end();
        const killer = setTimeout(() => child.kill("SIGKILL"), 3_000);
        killer.unref?.();
        await new Promise((resolve) => {
          child.once("exit", () => {
            clearTimeout(killer);
            resolve();
          });
          if (child.exitCode !== null) resolve();
        });
        this.children.delete(runId);
      }
    }
  }

  async interrupt(runId) {
    const child = this.children.get(runId);
    if (!child) return;
    try {
      child.kill("SIGTERM");
    } catch {
      // already gone
    }
  }

  async close() {
    this.closed = true;
    for (const child of this.children.values()) {
      try {
        child.kill("SIGTERM");
      } catch {
        // already gone
      }
    }
    this.children.clear();
  }
}
