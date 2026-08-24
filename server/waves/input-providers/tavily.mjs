import { createHash } from "node:crypto";

const MAX_RESULTS = 10;
const MAX_BODY_LENGTH = 100_000;

function contentHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function pullTavilyInputs({
  query,
  days = null,
  maxResults = MAX_RESULTS,
  now,
  apiKey = process.env.TAVILY_API_KEY,
  fetchImpl = fetch,
}) {
  if (!apiKey) throw new Error("TAVILY_API_KEY is not set");
  if (!query || typeof query !== "string" || !query.trim()) {
    throw new Error("Tavily provider requires a query");
  }
  const body = {
    api_key: apiKey,
    query: query.trim(),
    max_results: Math.min(maxResults, MAX_RESULTS),
    search_depth: "advanced",
  };
  if (days) body.days = days;
  const response = await fetchImpl("https://api.tavily.com/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.error ?? `Tavily search failed: ${response.status}`;
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  const results = Array.isArray(payload.results) ? payload.results : [];
  return results
    .map((result) => {
      const title = (result.title ?? "").trim();
      const sourceUrl = result.url ?? null;
      const body = (result.content ?? "").trim().slice(0, MAX_BODY_LENGTH) || null;
      if (!title && !sourceUrl) return null;
      return {
        provider: "tavily",
        externalId: sourceUrl,
        observedAt: now,
        title,
        body,
        sourceUrl,
        tags: [],
        metadata: {
          query: query.trim(),
          score: result.score ?? null,
          publishedDate: result.published_date ?? null,
        },
        dedupeKey: sourceUrl,
        contentHash: `sha256:${contentHash({ title, body, sourceUrl })}`,
      };
    })
    .filter((item) => item !== null);
}
