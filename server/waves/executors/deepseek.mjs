import {
  buildResearchPrompt,
  parseResearchResult,
} from "./codex-research.mjs";
import {
  buildReviewPrompt,
  parseCandidateAnalysis,
} from "./coffee-review.mjs";

const SUPPORTED_KINDS = new Set(["research", "coffee-review"]);

function extractJson(text) {
  const trimmed = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  if (fence) return fence[1].trim();
  const open = Math.min(
    (() => { const i = trimmed.indexOf("{"); return i === -1 ? Infinity : i; })(),
    (() => { const i = trimmed.indexOf("["); return i === -1 ? Infinity : i; })(),
  );
  const close = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (Number.isFinite(open) && close > open) return trimmed.slice(open, close + 1);
  return trimmed;
}

export class DeepSeekExecutor {
  constructor({ baseUrl, apiKey, model, skillPath, adapter = null, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
    this.skillPath = skillPath;
    this.adapter = adapter;
    this.fetchImpl = fetchImpl;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async #chat(prompt, signal, { model = this.model, reasoningEffort = "low" } = {}) {
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 16000,
        temperature: 0,
        reasoning_effort: reasoningEffort,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload?.error?.message ?? `DeepSeek request failed: ${response.status}`;
      throw new Error(message);
    }
    return payload;
  }

  async #executeResearch(input, controller) {
    const prompt = buildResearchPrompt(input, this.skillPath);
    const payload = await this.#chat(prompt, controller.signal, {
      model: input.resolvedConfig?.executor?.model ?? this.model,
      reasoningEffort: input.resolvedConfig?.executor?.reasoningEffort ?? "low",
    });
    const content = payload.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) throw new Error("DeepSeek result was missing");
    return { ...parseResearchResult(extractJson(content)), usage: payload.usage ?? {} };
  }

  async #executeCoffeeReview(input, controller) {
    const batch = await this.adapter.nextBatch({ limit: 5 });
    const candidates = Array.isArray(batch?.items) ? batch.items : [];
    if (candidates.length === 0) {
      return {
        decision: "no_change",
        summary: "没有新的咖啡审核候选。",
        artifacts: [],
      };
    }
    const evidence = [];
    for (const candidate of candidates) {
      try {
        evidence.push(await this.adapter.evidence(candidate.entityId));
      } catch (error) {
        evidence.push({
          entity: { id: candidate.entityId },
          listings: [],
          originalBeans: [],
          sourceRefs: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const prompt = buildReviewPrompt({
      task: input.task,
      wave: input.wave,
      candidates,
      evidence,
    }, this.skillPath);
    const payload = await this.#chat(prompt, controller.signal, {
      model: input.resolvedConfig?.executor?.model ?? this.model,
      reasoningEffort: input.resolvedConfig?.executor?.reasoningEffort ?? "low",
    });
    const content = payload.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) throw new Error("DeepSeek result was missing");
    const analysis = parseCandidateAnalysis(extractJson(content));
    const analysisById = new Map(
      Array.isArray(analysis) ? analysis.map((entry) => [entry.entityId, entry]) : [],
    );
    const artifacts = candidates.map((candidate) => {
      const entry = analysisById.get(candidate.entityId) ?? {
        entityId: candidate.entityId,
        version: candidate.verificationVersion,
        recommendation: "",
        fields: {},
        missingFields: [],
        conflicts: [],
        duplicateCandidates: [],
        evidenceRefs: [],
        rationale: "DeepSeek 未返回该候选的分析。",
        uncertainties: [],
      };
      return {
        kind: "coffee-review-candidate",
        content: {
          entityId: candidate.entityId,
          version: entry.version,
          category: candidate.category,
          completeness: candidate.completeness,
          standardName: candidate.standardName,
          transparencyScore: candidate.transparencyScore,
          recommendation: entry.recommendation,
          fields: entry.fields,
          missingFields: entry.missingFields,
          conflicts: entry.conflicts,
          duplicateCandidates: entry.duplicateCandidates,
          evidenceRefs: entry.evidenceRefs,
          rationale: entry.rationale,
          uncertainties: entry.uncertainties,
        },
        externalUrl: null,
      };
    });
    return {
      decision: "wait_user",
      summary: `已生成 ${artifacts.length} 条咖啡审核候选，等待人工决定。`,
      artifacts,
      usage: payload.usage ?? {},
    };
  }

  async execute(input) {
    if (this.closed) throw new Error("DeepSeek executor is closed");
    if (this.active.has(input.runId)) throw new Error("DeepSeek Run is already active");
    const kind = input.wave.kind;
    if (!SUPPORTED_KINDS.has(kind)) {
      throw new Error(`DeepSeek executor does not support wave kind '${kind}'`);
    }
    if (kind === "coffee-review" && !this.adapter) {
      throw new Error("DeepSeek coffee review requires a coffee catalog adapter");
    }
    const controller = new AbortController();
    this.active.set(input.runId, controller);
    const tracked = kind === "research"
      ? this.#executeResearch(input, controller)
      : this.#executeCoffeeReview(input, controller);
    this.completions.set(input.runId, tracked);
    try {
      return await tracked;
    } finally {
      if (this.active.get(input.runId) === controller) this.active.delete(input.runId);
      if (this.completions.get(input.runId) === tracked) this.completions.delete(input.runId);
    }
  }

  async interrupt(runId) {
    const controller = this.active.get(runId);
    if (!controller) return;
    controller.abort();
    await this.completions.get(runId)?.catch(() => {});
  }

  async close() {
    this.closed = true;
    const runIds = [...this.active.keys()];
    await Promise.allSettled(runIds.map((runId) => this.interrupt(runId)));
    await Promise.allSettled([...this.completions.values()]);
  }
}
