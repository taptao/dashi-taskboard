import { useState } from "react";
import { getTask } from "../api";
import { useTaskboardI18n } from "../i18n";
import { approveStreamGate, rejectStreamGate } from "./api";
import type { StreamGate, StreamRunDetail, StreamView } from "./types";

interface WaveInspectorProps {
  view: StreamView;
  selected: StreamRunDetail | null;
  projectId: string;
  onRefresh: () => void;
  onError: (message: string) => void;
  onOpenTask: (task: { identifier: string; projectId: string }) => void;
  onApproved?: (gate: StreamGate) => void;
}

function decisionLabel(decision: string | null, text: (zh: string, en: string) => string): string {
  if (!decision) return text("进行中", "Running");
  return {
    request_gate: text("等待批准", "Awaiting approval"),
    continue: text("继续下一波", "Continue"),
    no_change: text("无变化", "No change"),
    complete_wave: text("目标完成", "Complete"),
  }[decision] ?? decision;
}

function GateApproveDialog({ gate, onClose, onDone }: {
  gate: StreamGate;
  onClose: () => void;
  onDone: (taskId: string) => void;
}) {
  const { text } = useTaskboardI18n();
  const [title, setTitle] = useState(gate.artifactTitle ?? "");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setSubmitting(true);
    setError(null);
    try {
      const { taskId } = await approveStreamGate(gate.streamId, gate.id, {
        title: title.trim() || null,
        description: description.trim() || null,
      });
      onDone(taskId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSubmitting(false);
    }
  }

  return (
    <div className="wave-gate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="wave-gate-dialog" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <h3>{text("批准 Idea 并创建任务", "Approve idea and create task")}</h3>
        <label>
          <span>{text("任务标题", "Task title")}</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </label>
        <label>
          <span>{text("任务描述", "Task description")}</span>
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={4} />
        </label>
        {error && <p className="wave-gate-dialog-error">{error}</p>}
        <div className="wave-gate-dialog-actions">
          <button className="button secondary" type="button" onClick={onClose} disabled={submitting}>
            {text("取消", "Cancel")}
          </button>
          <button className="button primary" type="submit" disabled={submitting || !title.trim()}>
            {submitting ? text("创建中…", "Creating…") : text("批准并创建任务", "Approve and create")}
          </button>
        </div>
      </form>
    </div>
  );
}

export function WaveInspector({ view, selected, projectId, onRefresh, onError, onOpenTask, onApproved }: WaveInspectorProps) {
  const { text } = useTaskboardI18n();
  const [approvingGate, setApprovingGate] = useState<StreamGate | null>(null);
  const [rejectingGate, setRejectingGate] = useState<StreamGate | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [justApprovedTaskId, setJustApprovedTaskId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const gates = selected ? selected.gates : view.pendingGates;
  const latest = view.waves[0];

  async function reject(gate: StreamGate) {
    setBusy(true);
    try {
      await rejectStreamGate(gate.streamId, gate.id, rejectNote.trim() || null);
      setRejectingGate(null);
      setRejectNote("");
      onRefresh();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  function openJustApprovedTask() {
    if (!justApprovedTaskId) return;
    void getTask(justApprovedTaskId)
      .then((task) => onOpenTask({ identifier: task.identifier, projectId }))
      .catch((cause) => onError(cause instanceof Error ? cause.message : String(cause)));
  }

  return (
    <aside className="wave-inspector" aria-label={text("波次检查器", "Wave inspector")}>
      <header className="wave-inspector-header">
        <h3>
          {selected
            ? text("Wave #" + selected.sequence, "Wave #" + selected.sequence)
            : text("当前状态", "Current state")}
        </h3>
        {selected
          ? (
            <span className={`wave-inspector-status ${selected.status}`}>
              {text(selected.status === "succeeded" ? "成功" : selected.status === "failed" ? "失败" : "运行中", selected.status)}
            </span>
          )
          : (
            <span className={`wave-inspector-status ${view.controller.status}`}>
              {text({ running: "运行中", waiting_review: "等待批准", ready: "就绪", paused: "已暂停" }[view.controller.status] ?? view.controller.status,
                { running: "Running", waiting_review: "Awaiting review", ready: "Ready", paused: "Paused" }[view.controller.status] ?? view.controller.status)}
            </span>
          )}
      </header>

      <div className="wave-inspector-body">
        {selected ? (
          <>
            <dl className="wave-inspector-facts">
              <div><dt>{text("触发", "Trigger")}</dt><dd>{selected.trigger}</dd></div>
              <div><dt>{text("决策", "Decision")}</dt><dd>{decisionLabel(selected.decision, text)}</dd></div>
              {selected.finishedAt && <div><dt>{text("完成", "Finished")}</dt><dd>{new Date(selected.finishedAt).toLocaleString()}</dd></div>}
            </dl>
            <section className="wave-inspector-section">
              <h4>{text("各阶段变化", "Stage changes")}</h4>
              <div className="wave-inspector-deltas">
                {Object.entries(selected.stageDeltas).map(([stage, delta]) => (
                  <span className={delta > 0 ? "has-delta" : ""} key={stage}>
                    {stage} {delta > 0 ? `+${delta}` : "·"}
                  </span>
                ))}
              </div>
            </section>
            {selected.summary && (
              <section className="wave-inspector-section">
                <h4>{text("总结", "Summary")}</h4>
                <p className="wave-inspector-summary">{selected.summary}</p>
              </section>
            )}
            {selected.error && (
              <section className="wave-inspector-section">
                <h4>{text("错误", "Error")}</h4>
                <p className="wave-inspector-error">{selected.error}</p>
              </section>
            )}
            <section className="wave-inspector-section">
              <h4>{text("本波产物", "Artifacts")}</h4>
              <ul className="wave-inspector-artifacts">
                {selected.artifacts.map((artifact) => (
                  <li key={artifact.id}>
                    <span className="wave-inspector-artifact-stage">{artifact.stage}</span>
                    <span>{artifact.title ?? artifact.id.slice(0, 8)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <>
            <p className="wave-inspector-objective">{view.stream.objective}</p>
            {latest?.summary && (
              <section className="wave-inspector-section">
                <h4>{text("最近总结", "Latest summary")}</h4>
                <p className="wave-inspector-summary">{latest.summary}</p>
              </section>
            )}
          </>
        )}

        {gates.length > 0 && (
          <section className="wave-inspector-section">
            <h4>{text("审批", "Gates")}</h4>
            <ul className="wave-inspector-gates">
              {gates.map((gate) => (
                <li key={gate.id} className={`wave-gate-${gate.status}`}>
                  <div className="wave-gate-line">
                    <span className="wave-gate-title">{gate.artifactTitle ?? gate.artifactId.slice(0, 8)}</span>
                    <span className="wave-gate-status">{text(
                      { pending: "待批准", approved: "已批准", rejected: "已拒绝" }[gate.status] ?? gate.status,
                      { pending: "Pending", approved: "Approved", rejected: "Rejected" }[gate.status] ?? gate.status,
                    )}</span>
                  </div>
                  {gate.status === "pending" && (
                    <div className="wave-gate-actions">
                      <button className="button primary" type="button" onClick={() => setApprovingGate(gate)}>
                        {text("批准", "Approve")}
                      </button>
                      <button className="button secondary" type="button" onClick={() => { setRejectingGate(gate); setRejectNote(""); }}>
                        {text("拒绝", "Reject")}
                      </button>
                    </div>
                  )}
                  {gate.decisionNote && <p className="wave-gate-note">{gate.decisionNote}</p>}
                  {gate.status === "approved" && justApprovedTaskId === gate.taskId && (
                    <button className="wave-gate-open-task" type="button" onClick={openJustApprovedTask}>
                      {text("打开任务", "Open task")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {approvingGate && (
        <GateApproveDialog
          gate={approvingGate}
          onClose={() => setApprovingGate(null)}
          onDone={(taskId) => {
            setApprovingGate(null);
            setJustApprovedTaskId(taskId);
            onRefresh();
            onApproved?.(approvingGate);
          }}
        />
      )}

      {rejectingGate && (
        <div className="wave-gate-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setRejectingGate(null); }}>
          <form className="wave-gate-dialog" onSubmit={(event) => { event.preventDefault(); void reject(rejectingGate); }}>
            <h3>{text("拒绝 Idea", "Reject idea")}</h3>
            <label>
              <span>{text("原因", "Reason")}</span>
              <textarea value={rejectNote} onChange={(event) => setRejectNote(event.target.value)} rows={3} />
            </label>
            <div className="wave-gate-dialog-actions">
              <button className="button secondary" type="button" onClick={() => setRejectingGate(null)} disabled={busy}>
                {text("取消", "Cancel")}
              </button>
              <button className="button primary" type="submit" disabled={busy}>
                {busy ? text("提交中…", "Submitting…") : text("拒绝", "Reject")}
              </button>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
