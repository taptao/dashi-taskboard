export class CoffeeCatalogAdapter {
  constructor({ baseUrl, fetchImpl = fetch }) {
    this.id = "coffee-catalog";
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.fetchImpl = fetchImpl;
  }

  async #request(pathname, init) {
    const response = await this.fetchImpl(`${this.baseUrl}${pathname}`, {
      ...init,
      headers: {
        ...(init?.body ? { "content-type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(
        payload?.error?.message ?? `Coffee Catalog request failed: ${response.status}`,
      );
      error.code = payload?.error?.code ?? `COFFEE_HTTP_${response.status}`;
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  async health() {
    const payload = await this.#request("/healthz");
    return { ok: payload?.ok === true };
  }

  async nextBatch({ limit = 5 } = {}) {
    return this.#request(`/v1/review-candidates?limit=${encodeURIComponent(limit)}`);
  }

  async evidence(entityId) {
    return this.#request(`/v1/bean-entities/${encodeURIComponent(entityId)}/evidence`);
  }

  async applyDecision(command) {
    return this.#request(
      `/v1/bean-entities/${encodeURIComponent(command.entityId)}/review-decisions`,
      {
        method: "POST",
        body: JSON.stringify({
          decisionId: command.decisionId,
          action: command.action,
          expectedVersion: command.expectedVersion,
          reviewedBy: command.reviewedBy,
          ...(command.reviewNote === undefined ? {} : { reviewNote: command.reviewNote }),
          ...(command.patch === undefined ? {} : { patch: command.patch }),
          ...(command.targetEntityId === undefined
            ? {}
            : { targetEntityId: command.targetEntityId }),
          ...(command.targetExpectedVersion === undefined
            ? {}
            : { targetExpectedVersion: command.targetExpectedVersion }),
        }),
      },
    );
  }

  async ingestMaterial(input) {
    return this.#request("/v1/review-materials", {
      method: "POST",
      body: JSON.stringify({
        sourceType: input.sourceType,
        ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl }),
        ...(input.sourceRef === undefined ? {} : { sourceRef: input.sourceRef }),
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.content === undefined ? {} : { content: input.content }),
      }),
    });
  }
}
