import { useTaskboardI18n } from "../i18n";
import type { StreamArtifact, StreamInput, StreamStageId } from "./types";

const STAGE_LABELS: Record<StreamStageId, readonly [string, string]> = {
  sources: ["来源", "Sources"],
  signals: ["信号", "Signals"],
  insights: ["洞察", "Insights"],
  ideas: ["Idea", "Ideas"],
  tasks: ["Task", "Tasks"],
};

const KIND_LABELS: Record<string, readonly [string, string]> = {
  source: ["来源", "Source"],
  signal: ["信号", "Signal"],
  insight: ["洞察", "Insight"],
  idea: ["Idea", "Idea"],
  task_reference: ["任务", "Task"],
};

function evidenceCount(artifact: StreamArtifact): number {
  const refs = artifact.content?.evidenceRefs;
  return Array.isArray(refs) ? refs.length : 0;
}

interface StageBoardProps {
  stages: ReadonlyArray<{
    id: StreamStageId;
    activeCount: number;
    waveDelta: number;
    artifacts: StreamArtifact[];
    inputs?: StreamInput[];
  }>;
  selectedRunId: string | null;
  onOpenInput: (input: StreamInput) => void;
}

export function StageBoard({ stages, selectedRunId, onOpenInput }: StageBoardProps) {
  const { text } = useTaskboardI18n();
  return (
    <div className="wave-stage-board" aria-label={text("波次阶段板", "Wave stage board")}>
      {stages.map((stage) => (
        <section className="wave-stage-column" key={stage.id} aria-label={text(STAGE_LABELS[stage.id][0], STAGE_LABELS[stage.id][1])}>
          <header className="wave-stage-header">
            <span className="wave-stage-name">{text(STAGE_LABELS[stage.id][0], STAGE_LABELS[stage.id][1])}</span>
            <span className="wave-stage-counts" title={text("当前活跃 / 所选波新增", "Active / selected wave delta")}>
              <b>{stage.activeCount}</b>
              {stage.waveDelta > 0 && <i className="wave-stage-delta">+{stage.waveDelta}</i>}
            </span>
          </header>
          <div className="wave-stage-cards">
            {stage.inputs?.map((input) => (
              <button
                className="wave-stage-input"
                type="button"
                key={input.id}
                onClick={() => onOpenInput(input)}
                title={text("查看材料", "View clue")}
              >
                <span className="wave-stage-input-badge">{text("材料", "Clue")}</span>
                <span className="wave-stage-card-title">{input.title}</span>
              </button>
            ))}
            {stage.artifacts.map((artifact) => (
              <div
                className={`wave-stage-card${artifact.runId === selectedRunId ? " in-selected-wave" : ""}${artifact.state !== "active" ? ` state-${artifact.state}` : ""}`}
                key={artifact.id}
              >
                <div className="wave-stage-card-line">
                  <span className="wave-stage-card-kind">{text(KIND_LABELS[artifact.kind]?.[0] ?? artifact.kind, KIND_LABELS[artifact.kind]?.[1] ?? artifact.kind)}</span>
                  {artifact.state !== "active" && (
                    <span className="wave-stage-card-state">{text(
                      { superseded: "被替代", rejected: "已拒绝", promoted: "已采纳" }[artifact.state] ?? artifact.state,
                      { superseded: "Superseded", rejected: "Rejected", promoted: "Promoted" }[artifact.state] ?? artifact.state,
                    )}</span>
                  )}
                </div>
                <span className="wave-stage-card-title">{artifact.title ?? artifact.id.slice(0, 8)}</span>
                {evidenceCount(artifact) > 0 && (
                  <span className="wave-stage-card-evidence" title={text("关联依据", "Evidence refs")}>
                    {text("依据", "Evid.")} {evidenceCount(artifact)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
