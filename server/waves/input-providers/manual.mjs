import { createHash } from "node:crypto";

function isPlainJsonObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (isPlainJsonObject(value)) {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}

function contentHash(value) {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function normalizeManualInput(value, { now }) {
  if (!isPlainJsonObject(value)) throw new Error("Manual input must be an object");
  if (typeof value.title !== "string" || !value.title.trim()) {
    throw new Error("Manual input title is required");
  }
  if (value.sourceUrl !== undefined && value.sourceUrl !== null) {
    if (typeof value.sourceUrl !== "string") throw new Error("Manual input sourceUrl must be a URL");
    try {
      new URL(value.sourceUrl);
    } catch {
      throw new Error("Manual input sourceUrl must be a URL");
    }
  }
  if (value.body !== undefined && value.body !== null && typeof value.body !== "string") {
    throw new Error("Manual input body must be a string");
  }
  if ((value.body?.length ?? 0) > 100_000) throw new Error("Manual input body is too long");
  if (value.tags !== undefined && !Array.isArray(value.tags)) throw new Error("Manual input tags must be an array");
  const tags = [...new Set(value.tags ?? [])];
  if (tags.length > 50) throw new Error("Manual input has too many tags");
  if (value.metadata !== undefined && !isPlainJsonObject(value.metadata)) {
    throw new Error("Manual input metadata must be a plain JSON object");
  }

  const normalized = {
    provider: "manual",
    externalId: value.externalId ?? null,
    observedAt: value.observedAt ?? now,
    title: value.title.trim(),
    body: value.body?.trim() || null,
    sourceUrl: value.sourceUrl ?? null,
    tags,
    metadata: value.metadata ?? {},
  };
  const hash = contentHash({
    title: normalized.title,
    body: normalized.body,
    sourceUrl: normalized.sourceUrl,
    tags: normalized.tags,
    metadata: normalized.metadata,
  });
  return {
    ...normalized,
    dedupeKey: value.externalId ?? `sha256:${hash}`,
    contentHash: `sha256:${hash}`,
  };
}
