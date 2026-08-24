import { createHash } from "node:crypto";

const MAX_ITEMS = 50;
const MAX_BODY_LENGTH = 100_000;
const MAX_TITLE_LENGTH = 1_000;

function decodeXmlEntities(value) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function stripTags(value) {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function firstMatch(pattern, text, group = 1) {
  const match = pattern.exec(text);
  return match ? decodeXmlEntities(stripTags(match[group])) : null;
}

function splitEntries(xml) {
  const rss = /<item[\s>]/gi.exec(xml) !== null;
  const pattern = rss ? /<item[\s>][\s\S]*?<\/item>/gi : /<entry[\s>][\s\S]*?<\/entry>/gi;
  return [...xml.matchAll(pattern)].map((match) => match[0]);
}

function parseEntry(entry, isRss) {
  const link = firstMatch(isRss ? /<link>([\s\S]*?)<\/link>/i : /<link[^>]*href="([^"]*)"/i, entry);
  const title = firstMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, entry) ?? "";
  const bodyPattern = isRss
    ? /<description[^>]*>([\s\S]*?)<\/description>/i
    : /<content[^>]*>([\s\S]*?)<\/content>|<summary[^>]*>([\s\S]*?)<\/summary>/i;
  const bodyMatch = bodyPattern.exec(entry);
  let body = null;
  if (bodyMatch) {
    const raw = bodyMatch[1] ?? bodyMatch[2] ?? "";
    body = decodeXmlEntities(stripTags(raw)).slice(0, MAX_BODY_LENGTH);
  }
  const guid = firstMatch(/<guid[^>]*>([\s\S]*?)<\/guid>/i, entry);
  const externalId = guid ?? link ?? title;
  if (!title && !externalId) return null;
  return {
    title: title.slice(0, MAX_TITLE_LENGTH),
    body,
    sourceUrl: link,
    externalId,
  };
}

function contentHash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function pullRssInputs({ sourceUrl, limit = 20, now, fetchImpl = fetch }) {
  if (!sourceUrl || typeof sourceUrl !== "string") {
    throw new Error("RSS provider requires a sourceUrl");
  }
  const response = await fetchImpl(sourceUrl, {
    headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
  });
  if (!response.ok) throw new Error(`RSS fetch failed: ${response.status}`);
  const xml = await response.text();
  const isRss = /<rss[\s>]/i.test(xml) || /<item[\s>]/i.test(xml);
  const items = splitEntries(xml)
    .map((entry) => parseEntry(entry, isRss))
    .filter((entry) => entry !== null)
    .slice(0, Math.min(limit, MAX_ITEMS));
  return items.map((item) => ({
    provider: "rss",
    externalId: item.externalId,
    observedAt: now,
    title: item.title,
    body: item.body,
    sourceUrl: item.sourceUrl,
    tags: [],
    metadata: { feedUrl: sourceUrl },
    dedupeKey: item.externalId,
    contentHash: `sha256:${contentHash({
      title: item.title,
      body: item.body,
      sourceUrl: item.sourceUrl,
    })}`,
  }));
}
