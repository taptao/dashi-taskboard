import { useTaskboardI18n, type TaskboardLanguage } from "../i18n";
import type { WaveSummary as WaveSummaryData } from "./types";

const STATUS_LABELS: Record<WaveSummaryData["status"], readonly [string, string]> = {
  draft: ["草稿", "draft"],
  ready: ["待推进", "ready"],
  running: ["研究中", "running"],
  waiting_review: ["待决策", "awaiting review"],
  blocked: ["已阻塞", "blocked"],
  paused: ["已暂停", "paused"],
  completed: ["已完成", "completed"],
  canceled: ["已取消", "canceled"],
};

export function waveStatusLabel(
  language: TaskboardLanguage,
  status: WaveSummaryData["status"],
): string {
  const [chinese, english] = STATUS_LABELS[status];
  return language === "zh" ? chinese : english;
}

function untilLabel(value: string, locale: string): string {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}

export function WaveSummary({ wave }: { wave: WaveSummaryData }) {
  const { language, locale, text } = useTaskboardI18n();
  const statusLabel = waveStatusLabel(language, wave.status);
  return (
    <div className={`task-wave-summary is-${wave.status}`}>
      {text("Wave", "Wave")}
      <span aria-hidden="true">·</span>
      <span>{statusLabel}</span>
      {wave.status === "ready" && wave.nextRunAt && (
        <>
          <span aria-hidden="true">·</span>
          <span>{untilLabel(wave.nextRunAt, locale)}</span>
        </>
      )}
    </div>
  );
}
