import { useTaskboardI18n } from "../i18n";
import type { StreamRunSnapshot } from "./types";

interface WaveTimelineProps {
  waves: StreamRunSnapshot[];
  selectedRunId: string | null;
  compareRunId: string | null;
  onSelect: (runId: string | null) => void;
  onToggleCompare: () => void;
}

function formatRunTime(iso: string, text: (zh: string, en: string) => string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return time;
  return `${date.toLocaleDateString([], { month: "numeric", day: "numeric" })} ${time}`;
}

export function WaveTimeline({ waves, selectedRunId, compareRunId, onSelect, onToggleCompare }: WaveTimelineProps) {
  const { text } = useTaskboardI18n();
  return (
    <div className="wave-timeline" aria-label={text("波次时间轴", "Wave timeline")}>
      <button
        className={`wave-timeline-item wave-timeline-current${selectedRunId === null ? " active" : ""}`}
        type="button"
        onClick={() => onSelect(null)}
      >
        <span className="wave-timeline-status current" />
        <span className="wave-timeline-label">{text("当前状态", "Current state")}</span>
      </button>
      {waves.map((run) => (
        <button
          className={`wave-timeline-item${selectedRunId === run.id ? " active" : ""}`}
          type="button"
          key={run.id}
          onClick={() => onSelect(selectedRunId === run.id ? null : run.id)}
          title={run.summary ?? run.error ?? undefined}
        >
          <span className={`wave-timeline-status ${run.status}`} />
          <span className="wave-timeline-label">
            {text("Wave", "Wave")} #{run.sequence}
            <i>{formatRunTime(run.startedAt, text)}</i>
          </span>
        </button>
      ))}
      {waves.length > 1 && (
        <button
          className={`wave-timeline-compare${compareRunId ? " active" : ""}`}
          type="button"
          onClick={onToggleCompare}
        >
          {compareRunId
            ? text("对比中：Wave #" + (waves.find((run) => run.id === compareRunId)?.sequence ?? ""), "Comparing: Wave #" + (waves.find((run) => run.id === compareRunId)?.sequence ?? ""))
            : text("对比上一波", "Compare previous wave")}
        </button>
      )}
    </div>
  );
}
