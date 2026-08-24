import { useEffect, useState } from "react";
import { ApiError } from "../api";
import { useTaskboardI18n } from "../i18n";
import {
  createWaveSource,
  listWaveSources,
  removeWaveSource,
} from "./api";
import type { WaveSource } from "./types";

function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "操作未完成，请重试。";
}

export function WaveSources({ onError }: { onError: (message: string | null) => void }) {
  const { language, text } = useTaskboardI18n();
  const [sources, setSources] = useState<WaveSource[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<"rss" | "tavily">("rss");
  const [sourceUrl, setSourceUrl] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listWaveSources(controller.signal).then(
      (next) => setSources(next),
      (error) => {
        if ((error as Error).name === "AbortError") return;
        onError(messageFor(error));
      },
    );
    return () => controller.abort();
  }, [onError]);

  async function perform(action: string, mutate: () => Promise<void>) {
    if (busy) return;
    setBusy(action);
    onError(null);
    try {
      await mutate();
    } catch (error) {
      onError(messageFor(error));
    } finally {
      setBusy(null);
    }
  }

  function submitCreate(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    void perform("create", async () => {
      const config = type === "rss"
        ? { sourceUrl: sourceUrl.trim() }
        : { query: query.trim() };
      await createWaveSource({ name: name.trim(), type, config });
      setSources(await listWaveSources());
      setCreating(false);
      setName("");
      setSourceUrl("");
      setQuery("");
    });
  }

  return (
    <details className="wave-sources">
      <summary>
        {text(`已注册数据源 ${sources?.length ?? "…"}`, `Sources ${sources?.length ?? "…"}`)}
      </summary>
      <ul>
        {(sources ?? []).map((source) => (
          <li className="wave-source-item" key={source.id}>
            <span className="wave-input-provider">{source.type}</span>
            <span className="wave-source-name">{source.name}</span>
            <span className="wave-source-config">
              {source.type === "rss" ? source.config.sourceUrl : source.config.query}
            </span>
            <button
              className="button secondary"
              type="button"
              disabled={busy !== null}
              onClick={() => void perform("remove", async () => {
                await removeWaveSource(source.id);
                setSources(await listWaveSources());
              })}
            >
              {text("删除", "Delete")}
            </button>
          </li>
        ))}
      </ul>
      {creating ? (
        <form className="wave-source-form" onSubmit={submitCreate}>
          <input
            className="wave-create-source"
            type="text"
            value={name}
            placeholder={text("源名称…", "Source name…")}
            aria-label={text("源名称", "Source name")}
            onChange={(event) => setName(event.target.value)}
          />
          <select
            value={type}
            aria-label={text("源类型", "Source type")}
            onChange={(event) => setType(event.target.value === "tavily" ? "tavily" : "rss")}
          >
            <option value="rss">RSS</option>
            <option value="tavily">Tavily 搜索</option>
          </select>
          {type === "rss"
            ? (
              <input
                className="wave-create-source"
                type="url"
                value={sourceUrl}
                placeholder={text("Feed URL", "Feed URL")}
                aria-label={text("RSS 地址", "RSS feed URL")}
                onChange={(event) => setSourceUrl(event.target.value)}
              />
            )
            : (
              <input
                className="wave-create-source"
                type="text"
                value={query}
                placeholder={text("搜索词…", "Search query…")}
                aria-label={text("搜索词", "Search query")}
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
          <button
            className="button primary"
            type="submit"
            disabled={!name.trim() || busy !== null
              || (type === "rss" ? !sourceUrl.trim() : !query.trim())}
          >
            {busy === "create" ? text("创建中…", "Creating…") : text("创建", "Create")}
          </button>
          <button
            className="button secondary"
            type="button"
            disabled={busy !== null}
            onClick={() => setCreating(false)}
          >
            {text("取消", "Cancel")}
          </button>
        </form>
      ) : (
        <button
          className="button secondary"
          type="button"
          disabled={busy !== null}
          onClick={() => setCreating(true)}
        >
          {text("新建数据源", "New source")}
        </button>
      )}
    </details>
  );
}
