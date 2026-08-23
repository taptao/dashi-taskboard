import { buildResearchPrompt, parseResearchResult } from "./codex-research.mjs";

const SUPPORTED_KINDS = new Set(["research"]);

export class DeepSeekExecutor {
  constructor({ baseUrl, apiKey, model, skillPath, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.apiKey = apiKey;
    this.model = model;
    this.skillPath = skillPath;
    this.fetchImpl = fetchImpl;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async #chat(prompt, signal) {
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      signal,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 8000,
        temperature: 0,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload?.error?.message ?? `DeepSeek request failed: ${response.status}`;
      throw new Error(message);
    }
    return payload;
  }

  async execute(input) {
    if (this.closed) throw new Error("DeepSeek executor is closed");
    if (this.active.has(input.runId)) throw new Error("DeepSeek Run is already active");
    if (!SUPPORTED_KINDS.has(input.wave.kind)) {
      throw new Error(`DeepSeek executor does not support wave kind '${input.wave.kind}'`);
    }
    const controller = new AbortController();
    this.active.set(input.runId, controller);
    const tracked = (async () => {
      const prompt = buildResearchPrompt(input, this.skillPath);
      const payload = await this.#chat(prompt, controller.signal);
      const content = payload.choices?.[0]?.message?.content ?? "";
      if (!content.trim()) throw new Error("DeepSeek result was missing");
      return { ...parseResearchResult(content), usage: payload.usage ?? {} };
    })();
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
