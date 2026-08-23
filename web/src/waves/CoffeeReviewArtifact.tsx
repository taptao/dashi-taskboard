import { useState } from "react";
import { useTaskboardI18n, type TaskboardLanguage } from "../i18n";
import type { Task } from "../types";
import type {
  CoffeeDecisionContent,
  CoffeeDecisionInput,
  CoffeeReviewAction,
  CoffeeReviewCandidateContent,
  Wave,
  WaveArtifact,
} from "./types";

type CoffeePanelError = string | readonly [string, string];

interface CoffeeReviewArtifactProps {
  wave: Wave;
  task: Task;
  runId: string;
  artifactId: string;
  content: CoffeeReviewCandidateContent;
  decision: WaveArtifact | null;
  mergeTargets: Array<{ entityId: string; standardName: string; version: number }>;
  onDecision: (input: CoffeeDecisionInput) => Promise<void>;
  onError: (message: CoffeePanelError | null) => void;
}

const CATEGORY_LABELS: Record<CoffeeReviewCandidateContent["category"], readonly [string, string]> = {
  clean: ["结构完整", "clean"],
  duplicate_suspect: ["疑似重复", "duplicate suspect"],
  anomaly: ["明显异常", "anomaly"],
};

const ACTION_LABELS: Record<CoffeeReviewAction, readonly [string, string]> = {
  verify: ["批准", "Approve"],
  update_and_verify: ["修改后批准", "Approve with edits"],
  merge: ["合并", "Merge"],
  enrich: ["继续补充", "Request enrichment"],
  reject: ["拒绝发布", "Reject"],
};

function label(
  language: TaskboardLanguage,
  entry: readonly [string, string],
): string {
  return language === "zh" ? entry[0] : entry[1];
}

function decisionLabel(
  language: TaskboardLanguage,
  status: CoffeeDecisionContent["status"],
): string {
  const entry: Record<CoffeeDecisionContent["status"], readonly [string, string]> = {
    pending_remote: ["回写中…", "writing back…"],
    applied: ["已生效", "applied"],
    version_conflict: ["版本冲突", "version conflict"],
  };
  return label(language, entry[status]);
}

function parsePatch(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function CoffeeReviewArtifact({
  wave,
  task,
  runId,
  artifactId,
  content,
  decision,
  mergeTargets,
  onDecision,
  onError,
}: CoffeeReviewArtifactProps) {
  const { language, text } = useTaskboardI18n();
  const [busy, setBusy] = useState<CoffeeReviewAction | null>(null);
  const [openAction, setOpenAction] = useState<CoffeeReviewAction | null>(null);
  const [patchText, setPatchText] = useState("{}");
  const [note, setNote] = useState("");
  const [mergeTarget, setMergeTarget] = useState(
    mergeTargets[0]?.entityId ?? "",
  );
  const decided = decision !== null && decision.content?.status === "applied";

  function submit(action: CoffeeReviewAction) {
    if (busy) return;
    const input: CoffeeDecisionInput = {
      runId,
      artifactId,
      action,
      expectedVersion: content.version,
      taskVersion: task.version,
      ...(note.trim() ? { reviewNote: note.trim() } : {}),
    };
    if (action === "update_and_verify") {
      const patch = parsePatch(patchText);
      if (patch === null) {
        onError(["字段修正必须是 JSON 对象。", "Field patch must be a JSON object."]);
        return;
      }
      input.patch = patch;
    }
    if (action === "merge") {
      const target = mergeTargets.find((candidate) => candidate.entityId === mergeTarget);
      if (!target) {
        onError(["请选择合并目标。", "Choose a merge target."]);
        return;
      }
      input.targetEntityId = target.entityId;
      input.targetExpectedVersion = target.version;
    }
    setBusy(action);
    onError(null);
    void onDecision(input)
      .catch((error) => {
        onError(error instanceof Error ? error.message : ["操作未完成，请重试。", "The action could not be completed. Try again."]);
      })
      .finally(() => setBusy(null));
  }

  return (
    <article className={`coffee-candidate is-${content.category}`}>
      <header className="coffee-candidate-head">
        <span className="coffee-candidate-category">
          {label(language, CATEGORY_LABELS[content.category])}
        </span>
        <h4>{content.standardName}</h4>
        {decision && (
          <span className={`coffee-decision-status is-${decision.content?.status ?? ""}`}>
            {decisionLabel(language, (decision.content?.status ?? "pending_remote") as CoffeeDecisionContent["status"])}
          </span>
        )}
      </header>
      <dl className="coffee-candidate-meta">
        <div>
          <dt>{text("完整度", "Completeness")}</dt>
          <dd>{content.completeness}</dd>
        </div>
        <div>
          <dt>{text("透明度", "Transparency")}</dt>
          <dd>{content.transparencyScore}</dd>
        </div>
        <div>
          <dt>{text("候选版本", "Version")}</dt>
          <dd>{content.version}</dd>
        </div>
      </dl>
      {content.recommendation && (
        <p className="coffee-candidate-recommendation">
          <strong>{text("建议：", "Recommendation: ")}</strong>
          {content.recommendation}
        </p>
      )}
      {content.rationale && (
        <p className="coffee-candidate-rationale">
          <strong>{text("理由：", "Rationale: ")}</strong>
          {content.rationale}
        </p>
      )}
      {content.missingFields.length > 0 && (
        <p className="coffee-candidate-missing">
          <strong>{text("缺失字段：", "Missing fields: ")}</strong>
          {content.missingFields.join(language === "zh" ? "、" : ", ")}
        </p>
      )}
      {content.conflicts.length > 0 && (
        <p className="coffee-candidate-conflicts">
          <strong>{text("冲突：", "Conflicts: ")}</strong>
          {content.conflicts.join("; ")}
        </p>
      )}
      {content.duplicateCandidates.length > 0 && (
        <p className="coffee-candidate-duplicates">
          <strong>{text("疑似重复候选：", "Duplicate suspects: ")}</strong>
          {content.duplicateCandidates.join(", ")}
        </p>
      )}
      {content.evidenceRefs.length > 0 && (
        <p className="coffee-candidate-evidence">
          <strong>{text("证据：", "Evidence: ")}</strong>
          {content.evidenceRefs.join(", ")}
        </p>
      )}
      {content.uncertainties.length > 0 && (
        <p className="coffee-candidate-uncertainties">
          <strong>{text("不确定点：", "Uncertainties: ")}</strong>
          {content.uncertainties.join("; ")}
        </p>
      )}

      {wave.status === "waiting_review" && !decided && (
        <div className="coffee-decision-actions">
          {(["verify", "update_and_verify", "merge", "enrich", "reject"] as CoffeeReviewAction[]).map((action) => (
            <button
              key={action}
              className={`button ${action === "reject" ? "danger" : action === "verify" ? "primary" : "secondary"}`}
              type="button"
              disabled={busy !== null}
              onClick={() => setOpenAction((current) => (current === action ? null : action))}
            >
              {label(language, ACTION_LABELS[action])}
            </button>
          ))}
        </div>
      )}

      {wave.status === "waiting_review" && !decided && openAction && (
        <div className="coffee-decision-form">
          {openAction === "update_and_verify" && (
            <label className="coffee-decision-field">
              <span>{text("字段修正 (JSON)", "Field patch (JSON)")}</span>
              <textarea
                rows={3}
                value={patchText}
                onChange={(event) => setPatchText(event.target.value)}
              />
            </label>
          )}
          {openAction === "merge" && (
            <label className="coffee-decision-field">
              <span>{text("合并目标", "Merge target")}</span>
              <select value={mergeTarget} onChange={(event) => setMergeTarget(event.target.value)}>
                {mergeTargets.map((candidate) => (
                  <option key={candidate.entityId} value={candidate.entityId}>
                    {candidate.standardName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="coffee-decision-field">
            <span>{text("审核说明", "Review note")}</span>
            <textarea
              rows={2}
              value={note}
              placeholder={text("可选…", "Optional…")}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <div className="coffee-decision-form-actions">
            <button
              className="button secondary"
              type="button"
              disabled={busy !== null}
              onClick={() => setOpenAction(null)}
            >
              {text("取消", "Cancel")}
            </button>
            <button
              className="button primary"
              type="button"
              disabled={busy !== null}
              onClick={() => submit(openAction)}
            >
              {busy === openAction ? text("提交中…", "Submitting…") : label(language, ACTION_LABELS[openAction])}
            </button>
          </div>
        </div>
      )}

      {decision && (decision.content?.status ?? "") === "version_conflict" && (
        <p className="coffee-decision-conflict" role="alert">
          {text(
            "Coffee Catalog 版本已变化，本候选需要重新推进获取最新批次。",
            "The Coffee Catalog version changed; re-run the wave for a fresh batch.",
          )}
        </p>
      )}
    </article>
  );
}
