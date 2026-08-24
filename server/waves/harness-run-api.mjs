import { randomBytes } from "node:crypto";

import { STREAM_STAGES, WAVE_ARTIFACT_KINDS } from "./domain.mjs";

const LINK_RELATIONS = new Set([
  "derived_from", "supports", "contradicts", "merges", "splits_into",
  "supersedes", "promotes_to", "creates_task",
]);
const CANDIDATE_KINDS = new Set(["source", "signal", "insight", "idea"]);
const FINISH_DECISIONS = new Set(["request_gate", "continue", "no_change", "complete_wave"]);

function runApiError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function requireString(value, name, { maxLength = 10_000 } = {}) {
  if (typeof value !== "string" || !value.trim()) {
    throw runApiError("INVALID_FIELD", `${name} is required`);
  }
  if (value.length > maxLength) throw runApiError("INVALID_FIELD", `${name} is too long`);
  return value.trim();
}

export class HarnessRunApi {
  constructor({ store, now = () => new Date() }) {
    this.store = store;
    this.now = now;
    this.tokens = new Map();
    this.finishWaiters = new Map();
  }

  issue(runId, { streamId, readableInputIds = [], readableArtifactIds = [], ttlMs = 6 * 60 * 60_000 }) {
    const token = randomBytes(32).toString("hex");
    this.tokens.set(runId, {
      token,
      streamId,
      readableInputIds: [...readableInputIds],
      readableArtifactIds: [...readableArtifactIds],
      expiresAt: Date.now() + ttlMs,
      finish: null,
    });
    return token;
  }

  authorize(token) {
    if (!token) throw runApiError("UNAUTHORIZED", "Missing run token");
    for (const [runId, scope] of this.tokens) {
      if (scope.token === token) {
        if (Date.now() > scope.expiresAt) throw runApiError("TOKEN_EXPIRED", "Run token has expired");
        return { runId, ...scope };
      }
    }
    throw runApiError("FORBIDDEN", "Invalid run token");
  }

  revoke(runId) {
    this.tokens.delete(runId);
    this.finishWaiters.delete(runId);
  }

  close() {
    this.tokens.clear();
    this.finishWaiters.clear();
  }

  submitFinish(runId, payload) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    scope.finish = payload;
    const waiters = this.finishWaiters.get(runId) ?? [];
    this.finishWaiters.delete(runId);
    for (const resolve of waiters) resolve(payload);
    return payload;
  }

  takeFinish(runId) {
    return this.tokens.get(runId)?.finish ?? null;
  }

  waitForFinish(runId, timeoutMs = 15 * 60_000) {
    const existing = this.tokens.get(runId)?.finish;
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(runApiError("FINISH_TIMEOUT", "wave_finish was not submitted in time"));
      }, timeoutMs);
      timer.unref?.();
      const waiters = this.finishWaiters.get(runId) ?? [];
      waiters.push((payload) => {
        clearTimeout(timer);
        resolve(payload);
      });
      this.finishWaiters.set(runId, waiters);
    });
  }

  getContext(runId) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    const run = this.store.getRun(runId);
    if (!run) throw runApiError("RUN_NOT_FOUND", `Wave Run '${runId}' does not exist`);
    if (run.status !== "running") throw runApiError("RUN_NOT_RUNNING", `Wave Run '${runId}' is ${run.status}`);
    const wave = this.store.getWave(run.waveId);
    const stream = this.store.getStream(wave.streamId);
    const allowed = new Set(scope.readableInputIds);
    const items = this.store.listIngressItems(wave.id).filter((item) => allowed.has(item.id));
    const artifactAllowed = new Set(scope.readableArtifactIds);
    const artifacts = this.store.listStreamArtifacts(stream.id)
      .filter((artifact) => artifactAllowed.has(artifact.id));
    return {
      runId,
      stream: { id: stream.id, title: stream.title, objective: stream.objective },
      objective: wave.objective,
      stages: STREAM_STAGES,
      inputs: items,
      artifacts,
      allowedTools: [
        "wave_get_context", "wave_search_artifacts", "wave_read_source",
        "wave_emit_artifact", "wave_link_artifacts", "wave_finish",
      ],
    };
  }

  searchArtifacts(runId, { q = null, stage = null } = {}) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    if (stage !== null && !STREAM_STAGES.includes(stage)) {
      throw runApiError("INVALID_FIELD", `stage must be one of ${STREAM_STAGES.join(", ")}`);
    }
    const artifacts = this.store.listStreamArtifacts(scope.streamId);
    const needle = q?.trim().toLowerCase() ?? "";
    return artifacts
      .filter((artifact) => (
        (stage === null || artifact.stage === stage)
        && (needle === ""
          || (artifact.title ?? "").toLowerCase().includes(needle)
          || JSON.stringify(artifact.content).toLowerCase().includes(needle))
      ))
      .slice(0, 50);
  }

  readSource(runId, inputId) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    if (!scope.readableInputIds.includes(inputId)) {
      throw runApiError("FORBIDDEN", `Input '${inputId}' is not readable by this run`);
    }
    const run = this.store.getRun(runId);
    const wave = this.store.getWave(run.waveId);
    const item = this.store.listIngressItems(wave.id).find((entry) => entry.id === inputId);
    if (!item) throw runApiError("INPUT_NOT_FOUND", `Input '${inputId}' does not exist`);
    return item;
  }

  addCandidate(runId, input) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    const stage = requireString(input.stage, "stage", { maxLength: 32 });
    if (!STREAM_STAGES.includes(stage)) {
      throw runApiError("INVALID_FIELD", `stage must be one of ${STREAM_STAGES.join(", ")}`);
    }
    const kind = requireString(input.kind, "kind", { maxLength: 32 });
    if (!CANDIDATE_KINDS.has(kind)) {
      throw runApiError("INVALID_FIELD", `kind must be one of ${[...CANDIDATE_KINDS].join(", ")}`);
    }
    const title = requireString(input.title, "title", { maxLength: 10_000 });
    const clientKey = requireString(input.clientKey, "clientKey", { maxLength: 512 });
    if (input.content === null || typeof input.content !== "object" || Array.isArray(input.content)) {
      throw runApiError("INVALID_FIELD", "content must be an object");
    }
    const requiresGate = input.requiresGate ?? false;
    if (typeof requiresGate !== "boolean") {
      throw runApiError("INVALID_FIELD", "requiresGate must be a boolean");
    }
    return this.store.addRunCandidate({
      runId,
      stage,
      kind,
      title,
      content: input.content,
      clientKey,
      requiresGate,
    });
  }

  addLink(runId, input) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    const fromKey = requireString(input.fromKey, "fromKey", { maxLength: 512 });
    const toKey = requireString(input.toKey, "toKey", { maxLength: 512 });
    const relation = requireString(input.relation, "relation", { maxLength: 32 });
    if (!LINK_RELATIONS.has(relation)) {
      throw runApiError("INVALID_FIELD", `relation must be one of ${[...LINK_RELATIONS].join(", ")}`);
    }
    return this.store.addRunCandidateLink({ runId, fromKey, toKey, relation });
  }

  finish(runId, input) {
    const scope = this.tokens.get(runId);
    if (!scope) throw runApiError("RUN_NOT_FOUND", `Run '${runId}' has no active session`);
    const decision = requireString(input.decision, "decision", { maxLength: 32 });
    if (!FINISH_DECISIONS.has(decision)) {
      throw runApiError("INVALID_FIELD", `decision must be one of ${[...FINISH_DECISIONS].join(", ")}`);
    }
    const summary = input.summary === undefined || input.summary === null
      ? null
      : requireString(input.summary, "summary", { maxLength: 100_000 });
    const payload = {
      decision,
      summary,
      ...(input.uncertainties === undefined ? {} : { uncertainties: input.uncertainties }),
      ...(input.nextWaveProposal === undefined ? {} : { nextWaveProposal: input.nextWaveProposal }),
    };
    return this.submitFinish(runId, payload);
  }
}
