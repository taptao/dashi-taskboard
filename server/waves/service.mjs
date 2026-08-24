import { createHash, randomUUID } from "node:crypto";

import {
  normalizeCadence,
  normalizeWavePolicy,
  providerList,
  resolveReviewOutcome,
} from "./domain.mjs";
import { cadenceNextRunAt } from "./cadence.mjs";
import { normalizeManualInput } from "./input-providers/manual.mjs";
import { pullRssInputs } from "./input-providers/rss.mjs";
import { pullTavilyInputs } from "./input-providers/tavily.mjs";
import { writeWaveOutput } from "./outputs/file.mjs";

function waveError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

function artifactHash(content) {
  return `sha256:${createHash("sha256").update(stableJson(content)).digest("hex")}`;
}

function isoNow(now) {
  const value = now();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function startOfDay(iso) {
  const date = new Date(iso);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

function executorMethod(executor) {
  if (typeof executor === "function") return executor;
  if (executor && typeof executor.execute === "function") return executor.execute.bind(executor);
  throw new Error("Wave Executor must provide execute()");
}

function resolvedRunConfig(policy, defaults = {}) {
  const normalized = normalizeWavePolicy(policy);
  const model = normalized.executor.model ?? defaults.model ?? null;
  const reasoningEffort = normalized.executor.reasoningEffort ?? defaults.reasoningEffort ?? null;
  return {
    ...normalized,
    provider: { ...normalized.provider },
    executor: { ...normalized.executor, model, reasoningEffort },
    limits: { ...normalized.limits },
  };
}

function boundedPublicError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return (message || "Wave Executor failed").slice(0, 2_048);
}

export class WaveService {
  constructor({
    database, store, executors, emit = () => {}, now = () => new Date(),
    leaseOwner = "taskboard", modelDefaults = {}, sources = null, harnessRunApi = null,
  }) {
    this.database = database;
    this.store = store;
    this.executors = executors;
    this.emit = emit;
    this.now = now;
    this.leaseOwner = leaseOwner;
    this.modelDefaults = modelDefaults;
    this.sources = sources;
    this.harnessRunApi = harnessRunApi;
    this.completions = new Map();
    this.activeExecutors = new Map();
    this.closed = false;
  }

  #taskForWave(wave) {
    const task = this.database.getTask(wave.taskId);
    if (!task) throw waveError("TASK_NOT_FOUND", `Task '${wave.taskId}' does not exist`);
    return task;
  }

  #ownerForWave(wave) {
    if (wave.kind === "stream") {
      const stream = this.store.getStream(wave.streamId);
      if (!stream) throw waveError("STREAM_NOT_FOUND", `Stream '${wave.streamId}' does not exist`);
      return { stream, projectId: stream.projectId };
    }
    const task = this.database.getTask(wave.taskId);
    if (!task) throw waveError("TASK_NOT_FOUND", `Task '${wave.taskId}' does not exist`);
    return { task, projectId: task.projectId };
  }

  #emit(type, wave, run = undefined, artifact = undefined) {
    const owner = this.#ownerForWave(wave);
    this.emit(type, {
      projectId: owner.projectId,
      ...(owner.stream ? { streamId: owner.stream.id } : { taskId: owner.task.id }),
      waveId: wave.id,
      ...(run ? { runId: run.id } : {}),
      ...(artifact ? { artifactId: artifact.id } : {}),
    });
  }

  #emitRun(wave, run) {
    this.#emit("wave.run.updated", wave, run);
  }

  createWave(input) {
    normalizeCadence(input.cadence);
    normalizeWavePolicy(input.policy);
    const wave = this.store.createWave({ ...input, status: "ready" });
    this.#emit("wave.created", wave);
    return { wave, task: this.#taskForWave(wave) };
  }

  updateWave(waveId, input) {
    const current = this.store.getWave(waveId);
    if (!current) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
    const modelOnly = input.objective === undefined
      && input.cadence === undefined
      && input.policy !== undefined
      && Object.keys(input.policy).every((key) => key === "executor")
      && Object.keys(input.policy.executor ?? {}).every(
        (key) => key === "model" || key === "reasoningEffort",
      );
    if (!["draft", "paused"].includes(current.status) && !(current.status === "ready" && modelOnly)) {
      throw waveError("WAVE_NOT_EDITABLE", `Wave '${waveId}' is ${current.status}`);
    }
    if (input.cadence !== undefined) normalizeCadence(input.cadence);
    if (input.policy !== undefined) {
      if (modelOnly) {
        // 模型-only 补丁不携带 executor.type 与兄弟字段,归一化默认会把类型填成 local;
        // 保留当前执行器类型、模型与推理强度,只替换补丁中出现的字段。
        input.policy = {
          executor: {
            type: current.policy.executor.type,
            model: current.policy.executor.model ?? null,
            reasoningEffort: current.policy.executor.reasoningEffort ?? null,
            ...input.policy.executor,
          },
        };
      }
      normalizeWavePolicy(input.policy);
    }
    const wave = this.store.updateWave({ waveId, ...input });
    this.#emit("wave.updated", wave);
    return { wave, task: this.#taskForWave(wave) };
  }

  getWave(waveId) {
    const wave = this.store.getWave(waveId);
    if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
    return wave;
  }

  ingest(waveId, input) {
    const values = Array.isArray(input) ? input : [input];
    const observedAt = isoNow(this.now);
    const items = values.map((value) => normalizeManualInput(value, { now: observedAt }));
    const result = this.store.ingest(waveId, items);
    return { ...result, items, wave: this.getWave(waveId) };
  }

  #writeSkippedRun(wave, trigger, resolvedConfig) {
    const sqlite = this.store.database;
    const timestamp = isoNow(this.now);
    const runId = randomUUID();
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      const current = sqlite.prepare("SELECT * FROM task_waves WHERE id = ?").get(wave.id);
      if (!current) throw waveError("WAVE_NOT_FOUND", `Wave '${wave.id}' does not exist`);
      const existing = sqlite.prepare(
        "SELECT id FROM wave_runs WHERE wave_id = ? AND status = 'running'",
      ).get(wave.id);
      if (existing) {
        sqlite.exec("COMMIT");
        return this.store.listRuns(wave.id).find((run) => run.id === existing.id);
      }
      if (current.status !== "ready") throw waveError("WAVE_NOT_READY", `Wave '${wave.id}' is ${current.status}`);
      const nextRunAt = cadenceNextRunAt({ cadence: JSON.parse(current.cadence_json) }, timestamp);
      sqlite.prepare(`
        INSERT INTO wave_runs (
          id, wave_id, trigger, status, decision, review_status, input_cursor_json,
          resolved_config_json, summary, error, lease_owner, lease_expires_at,
          reviewed_at, reviewed_by, review_reason, started_at, finished_at
        ) VALUES (?, ?, ?, 'skipped', 'no_change', 'not_required', ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)
      `).run(
        runId, wave.id, trigger, current.cursor_json, JSON.stringify(resolvedConfig),
        "已达到每日模型运行上限。", timestamp, timestamp,
      );
      sqlite.prepare(`
        UPDATE task_waves
        SET next_run_at = ?, failure_count = 0, version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(nextRunAt, timestamp, wave.id);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
    return this.store.listRuns(wave.id).find((run) => run.id === runId);
  }

  run(waveId, { trigger = "manual" } = {}) {
    if (this.closed) throw waveError("WAVE_SERVICE_CLOSED", "Wave service is closing");
    const wave = this.getWave(waveId);
    const resolvedConfig = resolvedRunConfig(wave.policy, this.modelDefaults);
    const nowIso = isoNow(this.now);
    if (resolvedConfig.executor.type !== "local"
      && this.store.countRunsSince(wave.id, startOfDay(nowIso)) >= resolvedConfig.limits.maxRunsPerDay) {
      const skipped = this.#writeSkippedRun(wave, trigger, resolvedConfig);
      const current = this.getWave(wave.id);
      this.#emitRun(current, skipped);
      return skipped;
    }
    const leaseExpiresAt = new Date(
      new Date(nowIso).getTime() + resolvedConfig.limits.timeoutSeconds * 1_000,
    ).toISOString();
    const run = this.store.claimRun({
      waveId: wave.id,
      trigger,
      leaseOwner: this.leaseOwner,
      leaseExpiresAt,
      resolvedConfig,
    });
    const claimedWave = this.getWave(wave.id);
    this.#emitRun(claimedWave, run);
    if (run.status !== "running") return run;
    if (this.completions.has(run.id)) return run;
    const completion = this.#completeRun(run, claimedWave);
    this.completions.set(run.id, completion);
    void completion.finally(() => {
      if (this.completions.get(run.id) === completion) this.completions.delete(run.id);
      this.activeExecutors.delete(run.id);
    }).catch(() => {});
    return run;
  }

  async #pullProviderInputs(wave) {
    const pulled = [];
    for (const provider of providerList(wave.policy)) {
      if (provider.type === "manual") continue;
      if (provider.type === "rss") {
        pulled.push(...await pullRssInputs({
          sourceUrl: provider.sourceUrl,
          now: isoNow(this.now),
        }));
      } else if (provider.type === "tavily") {
        pulled.push(...await pullTavilyInputs({
          query: provider.query,
          days: provider.days ?? null,
          now: isoNow(this.now),
        }));
      } else if (provider.type === "ref") {
        const source = await this.sources?.get(provider.id) ?? null;
        if (!source) throw new Error(`Wave source '${provider.id}' is not registered`);
        if (source.type === "rss") {
          pulled.push(...await pullRssInputs({
            sourceUrl: source.config.sourceUrl,
            now: isoNow(this.now),
          }));
        } else if (source.type === "tavily") {
          pulled.push(...await pullTavilyInputs({
            query: source.config.query,
            days: source.config.days ?? null,
            now: isoNow(this.now),
          }));
        } else {
          throw new Error(`Wave source type '${source.type}' is not supported`);
        }
      } else {
        throw new Error(`Wave provider '${provider.type}' is not supported`);
      }
    }
    return pulled;
  }

  async #completeRun(run, claimedWave) {
    const providerType = claimedWave.policy.provider.type;
    if (providerType !== "manual") {
      const pulled = await this.#pullProviderInputs(claimedWave);
      if (pulled.length > 0) {
        this.store.ingest(claimedWave.id, pulled);
      }
    }
    const items = this.store.listPendingIngress(
      claimedWave.id,
      run.inputCursor,
      run.resolvedConfig.limits.maxInputs,
    );
    const executor = this.executors[run.resolvedConfig.executor.type];
    const stream = claimedWave.kind === "stream" ? this.#ownerForWave(claimedWave).stream : null;
    const token = stream && this.harnessRunApi
      ? this.harnessRunApi.issue(run.id, {
        streamId: stream.id,
        readableInputIds: items.map((item) => item.id),
        readableArtifactIds: this.store.listArtifacts(claimedWave.id).map((artifact) => artifact.id),
      })
      : null;
    try {
      const execute = executorMethod(executor);
      this.activeExecutors.set(run.id, executor);
      const task = stream ? null : this.#taskForWave(claimedWave);
      const project = this.database.getProject(stream ? stream.projectId : task.projectId);
      if (!project) {
        throw waveError("PROJECT_NOT_FOUND", `Project '${stream ? stream.projectId : task.projectId}' does not exist`);
      }
      const execution = Promise.resolve(execute({
        runId: run.id,
        task,
        project,
        wave: claimedWave,
        items,
        previousArtifacts: this.store.listArtifacts(claimedWave.id),
        resolvedConfig: run.resolvedConfig,
        ...(stream ? { stream, token } : {}),
      }));
      const timeout = new Promise((_, reject) => {
        const timer = setTimeout(() => {
          if (typeof executor?.interrupt === "function") {
            Promise.resolve(executor.interrupt(run.id)).catch(() => {});
          }
          reject(new Error("Wave Executor timed out"));
        }, run.resolvedConfig.limits.timeoutSeconds * 1_000);
        timer.unref();
        execution.then(() => clearTimeout(timer), () => clearTimeout(timer));
      });
      const outcome = await Promise.race([execution, timeout]);
      const cursor = items.length === 0 ? run.inputCursor : { sequence: items.at(-1).sequence };
      const finished = stream
        ? this.store.finishStreamRun({
          runId: run.id,
          decision: outcome.decision,
          summary: outcome.summary,
          cursor,
          nextRunAt: cadenceNextRunAt(claimedWave.cadence, isoNow(this.now)),
        })
        : this.store.finishRun({
          runId: run.id,
          decision: outcome.decision,
          summary: outcome.summary,
          artifacts: (outcome.artifacts ?? []).map((artifact) => ({
            ...artifact,
            contentHash: artifactHash(artifact.content),
          })),
          cursor,
          nextRunAt: cadenceNextRunAt(claimedWave.cadence, isoNow(this.now)),
        });
      this.harnessRunApi?.revoke(run.id);
      const output = claimedWave.policy.output ?? null;
      if (output && !stream) {
        await writeWaveOutput({
          output,
          wave: claimedWave,
          run: finished,
          artifacts: this.store.listArtifacts(claimedWave.id)
            .filter((artifact) => artifact.runId === finished.id),
        });
      }
      const wave = this.getWave(claimedWave.id);
      this.#emitRun(wave, finished);
      for (const artifact of this.store.listArtifacts(wave.id)) {
        if (artifact.runId === finished.id) this.#emit("wave.artifact.created", wave, finished, artifact);
      }
      return finished;
    } catch (error) {
      this.harnessRunApi?.revoke(run.id);
      const failureCount = claimedWave.failureCount + 1;
      const backoff = Math.min(5 * 60_000 * (2 ** (failureCount - 1)), 6 * 60 * 60_000);
      const failed = this.store.failRun({
        runId: run.id,
        error: boundedPublicError(error),
        nextRunAt: new Date(new Date(isoNow(this.now)).getTime() + backoff).toISOString(),
      });
      const wave = this.getWave(claimedWave.id);
      this.#emitRun(wave, failed);
      return failed;
    }
  }

  pause(waveId, { version }) {
    const wave = this.store.pauseWave({ waveId, version });
    this.#emit("wave.updated", wave);
    return { wave, task: this.#taskForWave(wave) };
  }

  resume(waveId, { version } = {}) {
    const wave = this.store.resumeWave({ waveId, version, nextRunAt: null });
    this.#emit("wave.updated", wave);
    return { wave, task: this.#taskForWave(wave) };
  }

  #policyPatchForRun(waveId, runId) {
    const matches = this.store.listArtifacts(waveId).filter((artifact) => (
      artifact.runId === runId
      && artifact.kind === "proposal"
      && artifact.content?.policyPatch !== undefined
    ));
    return matches.length === 1 ? matches[0].content.policyPatch : null;
  }

  #policyForPatch(wave, patch) {
    if (patch === null) return undefined;
    return normalizeWavePolicy({
      ...wave.policy,
      ...patch,
      provider: { ...wave.policy.provider, ...patch.provider },
      executor: { ...wave.policy.executor, ...patch.executor },
      limits: { ...wave.policy.limits, ...patch.limits },
    });
  }

  #reviewIngress(run, input, approved) {
    if (run.decision !== "wait_user") return [];
    const response = approved ? input.response : input.reason;
    if (!response) return [];
    return [normalizeManualInput({
      title: approved ? "用户确认回复" : "用户拒绝原因",
      body: typeof response === "string" ? response : JSON.stringify(response),
      metadata: { runId: run.id, approved },
    }, { now: isoNow(this.now) })];
  }

  #review(waveId, input, approved) {
    const wave = this.getWave(waveId);
    const run = this.store.listRuns(waveId).find((candidate) => candidate.id === input.runId);
    if (!run) throw waveError("RUN_NOT_FOUND", `Wave Run '${input.runId}' does not exist`);
    if (run.reviewStatus !== "pending") {
      throw waveError("WAVE_ALREADY_REVIEWED", `Wave Run '${run.id}' was already reviewed`);
    }
    const task = this.#taskForWave(wave);
    const reviewOutcome = resolveReviewOutcome({ decision: run.decision, approved, taskStatus: task.status });
    const policyPatch = approved ? this.#policyPatchForRun(wave.id, run.id) : null;
    if (input.policyPatch !== undefined && stableJson(input.policyPatch) !== stableJson(policyPatch)) {
      throw waveError("INVALID_POLICY_PATCH", "Approved policy patch must match the reviewed proposal");
    }
    const policy = this.#policyForPatch(wave, policyPatch);
    const ingressItems = this.#reviewIngress(run, input, approved);
    const reviewed = this.store.reviewRun({
      waveId,
      runId: run.id,
      waveVersion: input.version,
      taskVersion: input.taskVersion ?? (reviewOutcome.taskStatus ? undefined : task.version),
      approved,
      response: input.response,
      reason: input.reason,
      actor: input.actor,
      policy,
      ingressItems,
    });
    const reviewedWave = reviewed.wave;
    this.#emitRun(reviewedWave, reviewed.run);
    this.#emit("wave.updated", reviewedWave);
    return { wave: reviewedWave, run: reviewed.run, task: this.#taskForWave(reviewedWave) };
  }

  approve(waveId, input) {
    return this.#review(waveId, input, true);
  }

  reject(waveId, input) {
    return this.#review(waveId, input, false);
  }

  async waitForRun(runId) {
    const completion = this.completions.get(runId);
    return completion ? completion : null;
  }

  async close() {
    this.closed = true;
    await Promise.allSettled([...this.activeExecutors.entries()].map(async ([runId, executor]) => {
      if (typeof executor?.interrupt === "function") await executor.interrupt(runId);
    }));
    await Promise.allSettled(this.completions.values());
    const executors = [...new Set(Object.values(this.executors))];
    await Promise.allSettled(executors.map(async (executor) => {
      if (typeof executor?.close === "function") await executor.close();
    }));
    this.harnessRunApi?.close();
  }
}
