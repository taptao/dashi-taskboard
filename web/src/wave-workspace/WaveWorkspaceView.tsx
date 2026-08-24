import { useCallback, useEffect, useRef, useState } from "react";
import { useTaskboardI18n } from "../i18n";
import type { Project } from "../types";
import { createProjectStream, getStreamView, ingestStreamInput, listProjectStreams, runStreamWave } from "./api";
import { StageBoard } from "./StageBoard";
import { WaveInspector } from "./WaveInspector";
import { WaveTimeline } from "./WaveTimeline";
import type { StreamInput, StreamRunDetail, StreamView } from "./types";
import "./WaveWorkspaceView.css";

interface WaveWorkspaceViewProps {
  project: Project;
  onOpenTask: (task: { identifier: string; projectId: string }) => void;
  onError?: (error: string | null) => void;
}

export function WaveWorkspaceView({ project, onOpenTask, onError }: WaveWorkspaceViewProps) {
  const { text } = useTaskboardI18n();
  const [streams, setStreams] = useState<StreamView["stream"][] | null>(null);
  const [selectedStreamId, setSelectedStreamId] = useState<string | null>(null);
  const [view, setView] = useState<StreamView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createTitle, setCreateTitle] = useState("");
  const [createObjective, setCreateObjective] = useState("");
  const [showIngest, setShowIngest] = useState(false);
  const [ingestTitle, setIngestTitle] = useState("");
  const [ingestBody, setIngestBody] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [compareRunId, setCompareRunId] = useState<string | null>(null);
  const [selectedInput, setSelectedInput] = useState<StreamInput | null>(null);
  const [pollTimer, setPollTimer] = useState<ReturnType<typeof setInterval> | null>(null);
  const viewRequest = useRef(0);

  const reportError = useCallback((message: string) => {
    onError?.(message);
  }, [onError]);

  useEffect(() => {
    let active = true;
    setStreams(null);
    setView(null);
    setSelectedStreamId(null);
    setLoading(true);
    listProjectStreams(project.id)
      .then((items) => {
        if (!active) return;
        setStreams(items);
        if (items.length > 0) {
          const first = items[0];
          setSelectedStreamId(first.id);
        } else {
          setLoading(false);
        }
      })
      .catch((error) => {
        if (!active) return;
        reportError(error instanceof Error ? error.message : String(error));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project.id, reportError]);

  const refresh = useCallback((streamId: string | null = selectedStreamId) => {
    if (!streamId) return;
    const requestId = ++viewRequest.current;
    setLoading(true);
    getStreamView(streamId, { waveRunId: selectedRunId, compareRunId })
      .then((next) => {
        if (viewRequest.current !== requestId) return;
        setView(next);
        setSelectedStreamId(streamId);
        setLoading(false);
      })
      .catch((error) => {
        if (viewRequest.current !== requestId) return;
        reportError(error instanceof Error ? error.message : String(error));
        setLoading(false);
      });
  }, [selectedStreamId, selectedRunId, compareRunId, reportError]);

  useEffect(() => {
    if (!selectedStreamId) return;
    refresh(selectedStreamId);
  }, [selectedStreamId, selectedRunId, compareRunId, refresh]);

  // While a wave is running, poll until it settles so the board stays live.
  useEffect(() => {
    const running = view?.controller.status === "running"
      || view?.waves.some((run) => run.status === "running" || run.status === "queued");
    if (running && !pollTimer) {
      const timer = setInterval(() => refresh(), 8_000);
      setPollTimer(timer);
    } else if (!running && pollTimer) {
      clearInterval(pollTimer);
      setPollTimer(null);
    }
    return () => {
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [view?.controller.status, view?.waves, pollTimer, refresh]);

  useEffect(() => () => {
    if (pollTimer) clearInterval(pollTimer);
  }, [pollTimer]);

  async function createStream() {
    if (!createTitle.trim() || !createObjective.trim()) return;
    setBusy(true);
    try {
      const stream = await createProjectStream(project.id, {
        title: createTitle.trim(),
        objective: createObjective.trim(),
      });
      setStreams((current) => [...(current ?? []), stream]);
      setSelectedStreamId(stream.id);
      setShowCreate(false);
      setCreateTitle("");
      setCreateObjective("");
    } catch (error) {
      reportError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function addMaterial() {
    if (!selectedStreamId || !ingestTitle.trim()) return;
    setBusy(true);
    try {
      await ingestStreamInput(selectedStreamId, {
        title: ingestTitle.trim(),
        body: ingestBody.trim() || null,
      });
      setShowIngest(false);
      setIngestTitle("");
      setIngestBody("");
      refresh();
    } catch (error) {
      reportError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runWave() {
    if (!view) return;
    setBusy(true);
    try {
      await runStreamWave(view.stream.id, view.stream.version);
      refresh();
    } catch (error) {
      reportError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  const selectedDetail = view?.selectedWave ?? null;

  return (
    <div className="wave-workspace" data-project-id={project.id}>
      <header className="wave-workspace-header">
        {streams === null || streams.length === 0 ? (
          <span className="wave-workspace-empty-title">{text("波次工作台", "Wave workspace")}</span>
        ) : (
          <>
            <select
              className="wave-workspace-stream-select"
              aria-label={text("主题流", "Stream")}
              value={selectedStreamId ?? ""}
              onChange={(event) => setSelectedStreamId(event.target.value || null)}
            >
              {streams.map((stream) => <option value={stream.id} key={stream.id}>{stream.title}</option>)}
            </select>
            <span className="wave-workspace-objective" title={view?.stream.objective}>
              {view?.stream.objective}
            </span>
          </>
        )}
        <div className="wave-workspace-actions">
          <button className="button secondary" type="button" onClick={() => setShowCreate(true)}>
            {text("创建长期主题流", "Create stream")}
          </button>
          <button className="button secondary" type="button" disabled={!selectedStreamId} onClick={() => setShowIngest(true)}>
            {text("添加材料", "Add material")}
          </button>
          <button className="button primary" type="button" disabled={!view || busy || view.controller.status === "running"} onClick={() => void runWave()}>
            {busy ? text("运行中…", "Running…") : text("运行一波", "Run a wave")}
          </button>
        </div>
      </header>

      {loading && !view ? (
        <div className="wave-workspace-loading">{text("正在加载波次…", "Loading waves…")}</div>
      ) : streams !== null && streams.length === 0 ? (
        <div className="wave-workspace-empty">
          <p>{text("还没有长期主题流。创建一条主题流，持续收集线索，让 Wave 逐步收敛出值得做的 Idea。", "No stream yet. Create a stream, keep adding clues, and let waves converge on actionable ideas.")}</p>
        </div>
      ) : view ? (
        <>
          <WaveTimeline
            waves={view.waves}
            selectedRunId={selectedRunId}
            compareRunId={compareRunId}
            onSelect={setSelectedRunId}
            onToggleCompare={() => setCompareRunId((current) => {
              if (current) return null;
              const previous = view.waves.find((run) => run.id !== selectedRunId);
              return previous?.id ?? null;
            })}
          />
          <div className="wave-workspace-board">
            <StageBoard
              stages={view.stages}
              selectedRunId={selectedRunId}
              onOpenInput={setSelectedInput}
            />
            <WaveInspector
              view={view}
              selected={selectedDetail}
              projectId={project.id}
              onRefresh={() => refresh()}
              onError={reportError}
              onOpenTask={onOpenTask}
              onApproved={(gate) => setSelectedRunId(gate.runId)}
            />
          </div>
        </>
      ) : null}

      {showCreate && (
        <div className="wave-gate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowCreate(false); }}>
          <form className="wave-gate-dialog" onSubmit={(event) => { event.preventDefault(); void createStream(); }}>
            <h3>{text("创建长期主题流", "Create stream")}</h3>
            <label>
              <span>{text("名称", "Title")}</span>
              <input value={createTitle} onChange={(event) => setCreateTitle(event.target.value)} autoFocus />
            </label>
            <label>
              <span>{text("目标", "Objective")}</span>
              <textarea value={createObjective} onChange={(event) => setCreateObjective(event.target.value)} rows={3} placeholder={text("这条流持续要解决什么问题？", "What should this stream keep converging on?")} />
            </label>
            <div className="wave-gate-dialog-actions">
              <button className="button secondary" type="button" onClick={() => setShowCreate(false)} disabled={busy}>
                {text("取消", "Cancel")}
              </button>
              <button className="button primary" type="submit" disabled={busy || !createTitle.trim() || !createObjective.trim()}>
                {busy ? text("创建中…", "Creating…") : text("创建", "Create")}
              </button>
            </div>
          </form>
        </div>
      )}

      {showIngest && (
        <div className="wave-gate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowIngest(false); }}>
          <form className="wave-gate-dialog" onSubmit={(event) => { event.preventDefault(); void addMaterial(); }}>
            <h3>{text("添加材料", "Add material")}</h3>
            <label>
              <span>{text("标题", "Title")}</span>
              <input value={ingestTitle} onChange={(event) => setIngestTitle(event.target.value)} autoFocus />
            </label>
            <label>
              <span>{text("内容", "Body")}</span>
              <textarea value={ingestBody} onChange={(event) => setIngestBody(event.target.value)} rows={4} />
            </label>
            <div className="wave-gate-dialog-actions">
              <button className="button secondary" type="button" onClick={() => setShowIngest(false)} disabled={busy}>
                {text("取消", "Cancel")}
              </button>
              <button className="button primary" type="submit" disabled={busy || !ingestTitle.trim()}>
                {busy ? text("添加中…", "Adding…") : text("添加", "Add")}
              </button>
            </div>
          </form>
        </div>
      )}

      {selectedInput && (
        <div className="wave-gate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedInput(null); }}>
          <div className="wave-gate-dialog wave-input-dialog">
            <h3>{selectedInput.title}</h3>
            {selectedInput.body && <p className="wave-input-body">{selectedInput.body}</p>}
            {selectedInput.tags.length > 0 && (
              <div className="wave-input-tags">{selectedInput.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            )}
            <div className="wave-gate-dialog-actions">
              <button className="button secondary" type="button" onClick={() => setSelectedInput(null)}>
                {text("关闭", "Close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
