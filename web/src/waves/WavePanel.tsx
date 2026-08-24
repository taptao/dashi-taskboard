import { useEffect, useState } from "react";
import { ApiError } from "../api";
import { useTaskboardI18n, type TaskboardLanguage } from "../i18n";
import type { Task } from "../types";
import {
  approveWave,
  createTaskWave,
  getWave,
  updateWave,
  listRecipes,
  listTaskWaves,
  listWaveArtifacts,
  listWaveInputs,
  listWaveRuns,
  listWaveSources,
  pauseWave,
  rejectWave,
  resumeWave,
  runWave,
  submitCoffeeDecision as submitCoffeeDecisionRequest,
} from "./api";
import { CoffeeReviewArtifact } from "./CoffeeReviewArtifact";
import { WaveSources } from "./WaveSources";
import { AUTOMATION_MODELS } from "../../../shared/taskboard-automation-options.mjs";
import { waveStatusLabel } from "./WaveSummary";
import type {
  CoffeeDecisionInput,
  CoffeeReviewCandidateContent,
  Wave,
  WaveArtifact,
  WaveCadence,
  WaveDecision,
  WaveIngressItem,
  WavePolicyInput,
  WaveRecipe,
  WaveSource,
  WaveReviewStatus,
  WaveRun,
  WaveRunStatus,
} from "./types";

type WavePanelError = string | readonly [string, string];

interface WavePanelProps {
  task: Task;
  waveDefaults: { model: string; reasoningEffort: string };
  onRefreshTask: () => Promise<void>;
  onError: (message: WavePanelError | null) => void;
}

const KIND_LABELS: Record<Wave["kind"], readonly [string, string]> = {
  research: ["研究", "research"],
  execution: ["执行", "execution"],
  monitor: ["监控", "monitor"],
  "coffee-review": ["咖啡审核", "coffee review"],
};

const DECISION_LABELS: Record<WaveDecision, readonly [string, string]> = {
  continue: ["继续推进", "continue"],
  wait_user: ["等待用户", "wait for user"],
  promote_task: ["提升为待办", "promote task"],
  review_task: ["送交审查", "review task"],
  complete_wave: ["完成推进", "complete wave"],
  no_change: ["无新输入", "no change"],
};

const RUN_STATUS_LABELS: Record<WaveRunStatus, readonly [string, string]> = {
  queued: ["排队", "queued"],
  running: ["运行中", "running"],
  succeeded: ["成功", "succeeded"],
  failed: ["失败", "failed"],
  skipped: ["跳过", "skipped"],
  interrupted: ["已中断", "interrupted"],
};

const REVIEW_STATUS_LABELS: Record<WaveReviewStatus, readonly [string, string]> = {
  not_required: ["无需审批", "no review"],
  pending: ["待审批", "pending review"],
  approved: ["已批准", "approved"],
  rejected: ["已拒绝", "rejected"],
};

const ARTIFACT_KIND_LABELS: Record<WaveArtifact["kind"], readonly [string, string]> = {
  source: ["来源", "source"],
  evidence: ["证据", "evidence"],
  digest: ["摘要", "digest"],
  proposal: ["候选", "proposal"],
  deliverable: ["交付物", "deliverable"],
  policy_change: ["策略调整", "policy change"],
  "coffee-review-candidate": ["咖啡审核候选", "coffee review candidate"],
  "coffee-decision": ["咖啡决定", "coffee decision"],
};

function label(
  language: TaskboardLanguage,
  entry: readonly [string, string] | undefined,
): string {
  if (!entry) return "";
  return language === "zh" ? entry[0] : entry[1];
}

function cadenceLabel(
  cadence: WaveCadence,
  language: TaskboardLanguage,
): string {
  if (cadence.type === "manual") return language === "zh" ? "手动触发" : "manual";
  if (cadence.type === "cron") return `cron ${cadence.expr}`;
  return language === "zh"
    ? `每 ${cadence.intervalMinutes} 分钟`
    : `every ${cadence.intervalMinutes} min`;
}

function executorLabel(wave: Wave, language: TaskboardLanguage): string {
  if (wave.policy.executor.type === "local") {
    return language === "zh" ? "本地执行" : "local executor";
  }
  const model = wave.policy.executor.model ?? "default";
  if (wave.policy.executor.type === "codex-task") {
    return language === "zh" ? `Codex 执行 · ${model}` : `Codex task · ${model}`;
  }
  if (wave.policy.executor.type === "deepseek") {
    return language === "zh" ? `DeepSeek · ${model}` : `DeepSeek · ${model}`;
  }
  if (wave.policy.executor.type === "coffee-review") {
    return language === "zh" ? `咖啡审核 · ${model}` : `Coffee review · ${model}`;
  }
  return language === "zh" ? `Codex 研究 · ${model}` : `Codex research · ${model}`;
}

function providerLabel(wave: Wave, language: TaskboardLanguage): string {
  const providers = Array.isArray(wave.policy.provider)
    ? wave.policy.provider
    : [wave.policy.provider];
  const labels = providers.map((provider) => {
    if (provider.type === "rss") return `RSS · ${provider.sourceUrl}`;
    if (provider.type === "tavily") {
      const days = provider.days ? ` · ${provider.days}d` : "";
      return `Tavily · ${provider.query}${days}`;
    }
    return language === "zh" ? "手动输入" : "manual input";
  });
  return labels.join(" + ");
}

function providerLabelForProvider(
  provider: { type: string; sourceUrl?: string; query?: string; days?: number },
  language: TaskboardLanguage,
): string {
  if (provider.type === "rss") return `RSS · ${provider.sourceUrl ?? ""}`;
  if (provider.type === "tavily") {
    const days = provider.days ? ` · ${provider.days}d` : "";
    return `Tavily · ${provider.query ?? ""}${days}`;
  }
  return language === "zh" ? "手动输入" : "manual input";
}

interface SourceDraft {
  id: string;
  type: "manual" | "rss" | "tavily" | "ref";
  sourceUrl: string;
  query: string;
  days: string;
  refId: string;
}

function relativeTime(value: string, locale: string): string {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return formatter.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return formatter.format(hours, "hour");
  return formatter.format(Math.round(hours / 24), "day");
}

function exactTime(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
    .format(new Date(value));
}

function messageFor(error: unknown): WavePanelError {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return ["操作未完成，请重试。", "The action could not be completed. Try again."];
}

const CADENCE_OPTIONS = [5, 10, 15, 30, 60] as const;

export function WavePanel({ task, waveDefaults, onRefreshTask, onError }: WavePanelProps) {
  const { language, locale, text } = useTaskboardI18n();
  const [wavesList, setWavesList] = useState<Wave[] | null>(null);
  const [wave, setWave] = useState<Wave | null>(null);
  const [runs, setRuns] = useState<WaveRun[]>([]);
  const [artifacts, setArtifacts] = useState<WaveArtifact[]>([]);
  const [inputs, setInputs] = useState<WaveIngressItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [objective, setObjective] = useState("");
  const [waveKind, setWaveKind] = useState<"research" | "execution" | "coffee-review">("research");
  const [executorType, setExecutorType] = useState<"local" | "codex-research" | "codex-task" | "deepseek" | "recipe">("local");
  const [recipeId, setRecipeId] = useState("");
  const [recipes, setRecipes] = useState<WaveRecipe[]>([]);
  const [registeredSources, setRegisteredSources] = useState<WaveSource[]>([]);
  const [cadenceChoice, setCadenceChoice] = useState<"manual" | "cron" | (typeof CADENCE_OPTIONS)[number]>("manual");
  const [cronExpr, setCronExpr] = useState("");
  const [sources, setSources] = useState<SourceDraft[]>([{ id: "source-0", type: "manual", sourceUrl: "", query: "", days: "", refId: "" }]);
  const [outputPath, setOutputPath] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [creatingNext, setCreatingNext] = useState(false);

  const activeWaveVersion = task.activeWave?.version;
  const currentWaveId = task.activeWave?.id ?? wavesList?.[0]?.id ?? null;
  const pendingRun = runs.find((run) => run.reviewStatus === "pending") ?? null;
  const showCreateForm = !task.activeWave && wavesList !== null
    && (wavesList.length === 0 || creatingNext);
  const canCreateNext = !task.activeWave && wave !== null
    && (wave.status === "completed" || wave.status === "canceled")
    && !creatingNext;

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      listRecipes(controller.signal),
      listWaveSources(controller.signal),
    ]).then(
      ([nextRecipes, nextSources]) => {
        setRecipes(nextRecipes);
        setRegisteredSources(nextSources);
      },
      (error) => {
        if ((error as Error).name === "AbortError") return;
        onError(messageFor(error));
      },
    );
    return () => controller.abort();
  }, [onError]);

  useEffect(() => {
    const controller = new AbortController();
    setCreatingNext(false);
    setWavesList(null);
    listTaskWaves(task.id, controller.signal).then(
      (nextWaves) => setWavesList(nextWaves),
      (error) => {
        if ((error as Error).name === "AbortError") return;
        onError(messageFor(error));
      },
    );
    return () => controller.abort();
  }, [task.id, onError]);

  useEffect(() => {
    if (!currentWaveId) {
      setWave(null);
      setRuns([]);
      setArtifacts([]);
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      getWave(currentWaveId, controller.signal),
      listWaveRuns(currentWaveId, controller.signal),
      listWaveArtifacts(currentWaveId, controller.signal),
      listWaveInputs(currentWaveId, controller.signal),
    ]).then(
      ([nextWave, nextRuns, nextArtifacts, nextInputs]) => {
        setWave(nextWave);
        setRuns(nextRuns);
        setArtifacts(nextArtifacts);
        setInputs(nextInputs);
      },
      (error) => {
        if ((error as Error).name === "AbortError") return;
        onError(messageFor(error));
      },
    );
    return () => controller.abort();
  }, [currentWaveId, activeWaveVersion, onError]);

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
    const trimmed = objective.trim();
    if (!trimmed || busy) return;
    void perform("create", async () => {
      const cadence: WaveCadence = cadenceChoice === "manual"
        ? { type: "manual" }
        : cadenceChoice === "cron"
          ? { type: "cron", expr: cronExpr.trim() }
          : { type: "interval", intervalMinutes: cadenceChoice };
      const providers = sources
        .filter((source) => source.type !== "manual")
        .map((source) => source.type === "rss"
          ? { type: "rss" as const, sourceUrl: source.sourceUrl.trim() }
          : source.type === "ref"
            ? { type: "ref" as const, id: source.refId }
            : {
              type: "tavily" as const,
              query: source.query.trim(),
              ...(Number.isInteger(Number(source.days)) && Number(source.days) > 0
                ? { days: Number(source.days) }
                : {}),
            });
      const policy: WavePolicyInput = {
        ...(providers.length > 0 ? { provider: providers } : {}),
        ...(outputPath.trim() ? { output: { type: "file" as const, path: outputPath.trim(), format: "jsonl" as const } } : {}),
        executor: executorType === "local"
          ? { type: "local" as const }
          : executorType === "deepseek"
            ? { type: "deepseek" as const, model: null, reasoningEffort: null }
            : executorType === "recipe"
              ? { type: "recipe" as const, recipeId }
              : {
                type: (executorType === "codex-task" ? "codex-task" : "codex-research") as
                  | "codex-research"
                  | "codex-task",
                model: waveDefaults.model,
                reasoningEffort: waveDefaults.reasoningEffort,
              },
      };
      const result = await createTaskWave(task.id, {
        kind: waveKind,
        objective: trimmed,
        cadence,
        policy,
      });
      setWave(result.wave);
      setWavesList((current) => current === null ? [result.wave] : [result.wave, ...current]);
      setCreatingNext(false);
      setObjective("");
      await onRefreshTask();
    });
  }

  function applyRunResult(result: { wave: Wave; run: WaveRun }) {
    setWave(result.wave);
    setRuns((current) => [result.run, ...current.filter((run) => run.id !== result.run.id)]);
  }

  async function submitCoffeeDecision(input: CoffeeDecisionInput) {
    if (!wave) return;
    await perform("coffee-decision", async () => {
      const result = await submitCoffeeDecisionRequest(wave.id, input);
      if (result.wave) setWave(result.wave);
      await onRefreshTask();
    });
  }

  async function saveModel(model: string, reasoningEffort: string) {
    if (!wave || wave.status !== "ready" || busy) return;
    await perform("model", async () => {
      const result = await updateWave(wave.id, {
        version: wave.version,
        policy: { executor: { model, reasoningEffort } },
      });
      setWave(result.wave);
      await onRefreshTask();
    });
  }

  function submitReject(event: { preventDefault: () => void }) {
    event.preventDefault();
    const trimmed = rejectReason.trim();
    if (!wave || !pendingRun || !trimmed || busy) return;
    void perform("reject", async () => {
      const result = await rejectWave(wave.id, {
        runId: pendingRun.id,
        version: wave.version,
        reason: trimmed,
      });
      applyRunResult(result);
      setRejecting(false);
      setRejectReason("");
      await onRefreshTask();
    });
  }

  const statusLabel = wave ? waveStatusLabel(language, wave.status) : null;

  return (
    <section className="wave-section" aria-label={text("Wave 推进", "Wave progress")}>
      <header className="wave-heading">
        <h2>{text("Wave", "Wave")}</h2>
        {wave && statusLabel && <span className={`wave-status is-${wave.status}`}>{statusLabel}</span>}
        {canCreateNext && (
          <button
            className="button secondary"
            type="button"
            onClick={() => setCreatingNext(true)}
          >
            {text("创建下一条 Wave", "Create next Wave")}
          </button>
        )}
      </header>

      {wave === null && !showCreateForm ? (
        <div className="wave-loading" aria-busy="true"><i /><i /></div>
      ) : showCreateForm ? (
        <form className="wave-create-form" onSubmit={submitCreate}>
          <textarea
            className="wave-create-objective"
            rows={2}
            value={objective}
            placeholder={text("研究目标…", "Research objective…")}
            aria-label={text("研究目标", "Research objective")}
            onChange={(event) => setObjective(event.target.value)}
          />
          <div className="wave-create-options">
            <select
              value={waveKind}
              aria-label={text("Wave 类型", "Wave kind")}
              onChange={(event) => {
                const next = event.target.value === "execution"
                  ? "execution"
                  : event.target.value === "coffee-review"
                    ? "coffee-review"
                    : "research";
                setWaveKind(next);
                if (next === "execution" && executorType !== "local" && executorType !== "codex-task") {
                  setExecutorType("local");
                }
                if (next === "research" && executorType === "codex-task") {
                  setExecutorType("local");
                }
              }}
            >
              <option value="research">{text("研究", "Research")}</option>
              <option value="execution">{text("执行", "Execution")}</option>
              <option value="coffee-review">{text("咖啡审核", "Coffee review")}</option>
            </select>
            <select
              value={executorType}
              aria-label={text("执行器", "Executor")}
              onChange={(event) => {
                const value = event.target.value;
                setExecutorType(
                  value === "codex-research" || value === "codex-task" || value === "deepseek"
                    || value === "recipe"
                    ? value
                    : "local",
                );
              }}
            >
              <option value="local">{text("本地执行", "Local executor")}</option>
              {waveKind !== "execution" && (
                <>
                  <option value="codex-research">{text("Codex 研究", "Codex research")}</option>
                  <option value="deepseek">{text("DeepSeek 直连", "DeepSeek")}</option>
                </>
              )}
              {waveKind === "execution" && (
                <option value="codex-task">{text("Codex 执行", "Codex task")}</option>
              )}
              <option value="recipe">{text("配方执行", "Recipe")}</option>
            </select>
            {executorType === "recipe" && (
              <select
                value={recipeId}
                aria-label={text("配方", "Recipe")}
                onChange={(event) => setRecipeId(event.target.value)}
              >
                <option value="">{text("选择配方…", "Choose recipe…")}</option>
                {recipes.map((recipe) => (
                  <option key={recipe.id} value={recipe.id}>{recipe.title}</option>
                ))}
              </select>
            )}
            <select
              value={cadenceChoice}
              aria-label={text("推进节奏", "Cadence")}
              onChange={(event) => {
                const value = event.target.value;
                setCadenceChoice(value === "manual" || value === "cron"
                  ? value
                  : Number(value) as (typeof CADENCE_OPTIONS)[number]);
              }}
            >
              <option value="manual">{text("手动触发", "Manual")}</option>
              {CADENCE_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {text(`每 ${minutes} 分钟`, `Every ${minutes} min`)}
                </option>
              ))}
              <option value="cron">{text("cron 表达式", "Cron expression")}</option>
            </select>
            {cadenceChoice === "cron" && (
              <input
                className="wave-create-source"
                type="text"
                value={cronExpr}
                placeholder={text("如 30 8 * * *", "e.g. 30 8 * * *")}
                aria-label={text("cron 表达式", "Cron expression")}
                onChange={(event) => setCronExpr(event.target.value)}
              />
            )}
            {sources.map((source, index) => (
              <div className="wave-source-row" key={source.id}>
                <select
                  value={source.type}
                  aria-label={text("数据源", "Source")}
                  onChange={(event) => {
                    const type = event.target.value === "rss" || event.target.value === "tavily"
                      || event.target.value === "ref"
                      ? event.target.value
                      : "manual";
                    setSources((current) => current.map((item, i) => (
                      i === index ? { ...item, type } : item
                    )));
                  }}
                >
                  <option value="manual">{text("手动输入", "Manual input")}</option>
                  <option value="rss">RSS</option>
                  <option value="tavily">Tavily 搜索</option>
                  <option value="ref">{text("已注册源", "Registered source")}</option>
                </select>
                {source.type === "rss" && (
                  <input
                    className="wave-create-source"
                    type="url"
                    value={source.sourceUrl}
                    placeholder={text("Feed URL", "Feed URL")}
                    aria-label={text("RSS 地址", "RSS feed URL")}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSources((current) => current.map((item, i) => (
                        i === index ? { ...item, sourceUrl: value } : item
                      )));
                    }}
                  />
                )}
                {source.type === "tavily" && (
                  <>
                    <input
                      className="wave-create-source"
                      type="text"
                      value={source.query}
                      placeholder={text("搜索词…", "Search query…")}
                      aria-label={text("搜索词", "Search query")}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSources((current) => current.map((item, i) => (
                          i === index ? { ...item, query: value } : item
                        )));
                      }}
                    />
                    <input
                      className="wave-create-source wave-create-days"
                      type="number"
                      min={1}
                      max={30}
                      value={source.days}
                      placeholder={text("近 N 天", "Days")}
                      aria-label={text("搜索时间范围", "Days")}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSources((current) => current.map((item, i) => (
                          i === index ? { ...item, days: value } : item
                        )));
                      }}
                    />
                  </>
                )}
                {source.type === "ref" && (
                  <select
                    className="wave-source-ref"
                    value={source.refId}
                    aria-label={text("已注册源", "Registered source")}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSources((current) => current.map((item, i) => (
                        i === index ? { ...item, refId: value } : item
                      )));
                    }}
                  >
                    <option value="">{text("选择源…", "Choose source…")}</option>
                    {registeredSources.map((registered) => (
                      <option key={registered.id} value={registered.id}>
                        {registered.name}（{registered.type}）
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className="button secondary"
                  type="button"
                  disabled={busy !== null || sources.length <= 1}
                  aria-label={text("移除数据源", "Remove source")}
                  onClick={() => setSources((current) => current.filter((item) => item.id !== source.id))}
                >
                  {text("移除", "Remove")}
                </button>
              </div>
            ))}
            <button
              className="button secondary"
              type="button"
              disabled={busy !== null || sources.length >= 5}
              onClick={() => setSources((current) => [
                ...current,
                { id: `source-${Date.now()}-${current.length}`, type: "manual", sourceUrl: "", query: "", days: "", refId: "" },
              ])}
            >
              {text("添加数据源", "Add source")}
            </button>
            <input
              className="wave-create-source"
              type="text"
              value={outputPath}
              placeholder={text("落盘路径（可选，JSONL）", "Output path (optional, JSONL)")}
              aria-label={text("落盘路径", "Output path")}
              onChange={(event) => setOutputPath(event.target.value)}
            />
            {(executorType === "codex-research" || executorType === "codex-task") && (
              <span className="wave-create-model">
                {text(
                  `模型 ${waveDefaults.model} · 推理 ${waveDefaults.reasoningEffort}`,
                  `Model ${waveDefaults.model} · effort ${waveDefaults.reasoningEffort}`,
                )}
              </span>
            )}
          </div>
          <button
            className="button primary"
            type="submit"
            disabled={!objective.trim() || busy === "create"
              || (cadenceChoice === "cron" && !cronExpr.trim())
              || (executorType === "recipe" && !recipeId)
              || sources.some((source) => (
                (source.type === "rss" && !source.sourceUrl.trim())
                || (source.type === "tavily" && !source.query.trim())
                || (source.type === "ref" && !source.refId)
              ))}
          >
            {busy === "create"
              ? text("创建中…", "Creating…")
              : text("创建 Wave", "Create Wave")}
          </button>
          {creatingNext && (
            <button
              className="button secondary"
              type="button"
              disabled={busy !== null}
              onClick={() => setCreatingNext(false)}
            >
              {text("取消", "Cancel")}
            </button>
          )}
        </form>
      ) : null}
      {showCreateForm && (
        <div className="wave-sources-manager">
          <WaveSources onError={(message) => onError(message ? [message, message] : null)} />
        </div>
      )}
      {wave && (
        <div className="wave-current">
          <p className="wave-objective">{wave.objective}</p>
          <div className="wave-meta">
            <span>{label(language, KIND_LABELS[wave.kind])}</span>
            <span>{providerLabel(wave, language)}</span>
            <span>{cadenceLabel(wave.cadence, language)}</span>
            <span>{executorLabel(wave, language)}</span>
            {wave.nextRunAt && (
              <span title={exactTime(wave.nextRunAt, locale)}>
                {text("下次推进 ", "next run ")}{relativeTime(wave.nextRunAt, locale)}
              </span>
            )}
            {wave.failureCount > 0 && (
              <span>{text(`失败 ${wave.failureCount} 次`, `${wave.failureCount} failures`)}</span>
            )}
            <span>{text(`Run ${runs.length} · Artifact ${artifacts.length}`, `Runs ${runs.length} · artifacts ${artifacts.length}`)}</span>
          </div>

          {wave.status === "ready"
            && wave.policy.executor.type !== "local"
            && wave.policy.executor.type !== "coffee-review"
            && wave.policy.executor.type !== "deepseek" && (
            <div className="wave-model-edit">
              <select
                value={wave.policy.executor.model ?? ""}
                aria-label={text("模型", "Model")}
                onChange={(event) => {
                  const slug = event.target.value;
                  const entry = AUTOMATION_MODELS.find((model) => model.slug === slug);
                  void saveModel(slug, entry?.defaultEffort ?? "medium");
                }}
              >
                {AUTOMATION_MODELS.some((model) => model.slug === wave.policy.executor.model)
                  ? null
                  : wave.policy.executor.model && (
                    <option value={wave.policy.executor.model}>{wave.policy.executor.model}</option>
                  )}
                {AUTOMATION_MODELS.map((model) => (
                  <option key={model.slug} value={model.slug}>{model.label}</option>
                ))}
              </select>
              <select
                value={wave.policy.executor.reasoningEffort ?? ""}
                aria-label={text("推理强度", "Reasoning effort")}
                onChange={(event) => void saveModel(
                  wave.policy.executor.model ?? "",
                  event.target.value,
                )}
              >
                {(() => {
                  const entry = AUTOMATION_MODELS.find(
                    (model) => model.slug === wave.policy.executor.model,
                  );
                  const efforts = [...(entry?.efforts ?? [])] as string[];
                  const current = wave.policy.executor.reasoningEffort ?? "";
                  const options = efforts.includes(current) ? efforts : [current, ...efforts];
                  return options.filter(Boolean).map((effort) => (
                    <option key={effort} value={effort}>{effort}</option>
                  ));
                })()}
              </select>
            </div>
          )}

          <div className="wave-actions">
            {wave.status === "ready" && (
              <>
                <button
                  className="button primary"
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void perform("run", async () => {
                    applyRunResult(await runWave(wave.id, wave.version));
                    await onRefreshTask();
                  })}
                >
                  {busy === "run" ? text("推进中…", "Running…") : text("立即推进", "Run now")}
                </button>
                <button
                  className="button secondary"
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void perform("pause", async () => {
                    setWave((await pauseWave(wave.id, wave.version)).wave);
                    await onRefreshTask();
                  })}
                >
                  {busy === "pause" ? text("暂停中…", "Pausing…") : text("暂停", "Pause")}
                </button>
              </>
            )}
            {wave.status === "running" && (
              <button className="button secondary" type="button" disabled>
                {text("运行中…", "Running…")}
              </button>
            )}
            {(wave.status === "paused" || wave.status === "blocked") && (
              <button
                className="button primary"
                type="button"
                disabled={busy !== null}
                onClick={() => void perform("resume", async () => {
                  setWave((await resumeWave(wave.id, wave.version)).wave);
                  await onRefreshTask();
                })}
              >
                {busy === "resume" ? text("恢复中…", "Resuming…") : text("恢复", "Resume")}
              </button>
            )}
            {wave.status === "waiting_review" && pendingRun && wave.kind !== "coffee-review" && (
              <>
                <button
                  className="button primary"
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void perform("approve", async () => {
                    const requiresTaskVersion = pendingRun.decision === "promote_task"
                      || pendingRun.decision === "review_task";
                    const result = await approveWave(wave.id, {
                      runId: pendingRun.id,
                      version: wave.version,
                      ...(requiresTaskVersion ? { taskVersion: task.version } : {}),
                    });
                    applyRunResult(result);
                    await onRefreshTask();
                  })}
                >
                  {busy === "approve" ? text("批准中…", "Approving…") : text("批准", "Approve")}
                </button>
                {!rejecting && (
                  <button
                    className="button secondary"
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setRejecting(true)}
                  >
                    {text("拒绝", "Reject")}
                  </button>
                )}
              </>
            )}
          </div>

          {wave.status === "waiting_review" && pendingRun && rejecting && (
            <form className="wave-reject-form" onSubmit={submitReject}>
              <textarea
                rows={2}
                value={rejectReason}
                placeholder={text("拒绝原因（必填）…", "Rejection reason (required)…")}
                aria-label={text("拒绝原因", "Rejection reason")}
                onChange={(event) => setRejectReason(event.target.value)}
              />
              <div>
                <button
                  className="button secondary"
                  type="button"
                  disabled={busy !== null}
                  onClick={() => {
                    setRejecting(false);
                    setRejectReason("");
                  }}
                >
                  {text("取消", "Cancel")}
                </button>
                <button
                  className="button danger"
                  type="submit"
                  disabled={!rejectReason.trim() || busy !== null}
                >
                  {busy === "reject" ? text("提交中…", "Submitting…") : text("确认拒绝", "Confirm rejection")}
                </button>
              </div>
            </form>
          )}

          {wave.kind === "coffee-review" && (
            <div className="coffee-candidate-list">
              {artifacts
                .filter((artifact) => artifact.kind === "coffee-review-candidate")
                .map((artifact) => {
                  const content = artifact.content as unknown as CoffeeReviewCandidateContent;
                  const decision = artifacts.find(
                    (candidate) => (
                      candidate.kind === "coffee-decision"
                      && candidate.content?.entityId === content.entityId
                    ),
                  ) ?? null;
                  const mergeTargets = artifacts
                    .filter((candidate) => (
                      candidate.kind === "coffee-review-candidate"
                      && candidate.id !== artifact.id
                    ))
                    .map((candidate) => ({
                      entityId: String(candidate.content?.entityId ?? ""),
                      standardName: String(candidate.content?.standardName ?? ""),
                      version: Number(candidate.content?.version ?? 0),
                    }))
                    .filter((candidate) => candidate.entityId);
                  return (
                    <CoffeeReviewArtifact
                      key={artifact.id}
                      wave={wave}
                      task={task}
                      runId={artifact.runId}
                      artifactId={artifact.id}
                      content={content}
                      decision={decision}
                      mergeTargets={mergeTargets}
                      onDecision={submitCoffeeDecision}
                      onError={onError}
                    />
                  );
                })}
            </div>
          )}

          {inputs.length > 0 && (
            <details className="wave-inputs">
              <summary>
                {text(`输入材料 ${inputs.length}`, `Inputs ${inputs.length}`)}
              </summary>
              <ul>
                {inputs.map((item) => (
                  <li className="wave-input-item" key={item.id}>
                    <span className="wave-input-provider">{item.provider}</span>
                    <div>
                      {item.sourceUrl
                        ? (
                          <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                            {item.title}
                          </a>
                        )
                        : <span>{item.title}</span>}
                      {item.body && <p>{item.body.slice(0, 200)}</p>}
                      <time title={exactTime(item.observedAt, locale)}>
                        {relativeTime(item.observedAt, locale)}
                      </time>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <ol className="wave-run-list">
            {runs.map((run) => (
              <li key={run.id} className={`wave-run-item is-${run.status}`}>
                <div className="wave-run-head">
                  <span className="wave-run-status">{label(language, RUN_STATUS_LABELS[run.status])}</span>
                  {run.decision && (
                    <span className="wave-run-decision">{label(language, DECISION_LABELS[run.decision])}</span>
                  )}
                  {run.reviewStatus !== "not_required" && (
                    <span className="wave-run-review">{label(language, REVIEW_STATUS_LABELS[run.reviewStatus])}</span>
                  )}
                  <time title={exactTime(run.startedAt, locale)}>{relativeTime(run.startedAt, locale)}</time>
                </div>
                <div className="wave-run-detail">
                  {run.summary && <p>{run.summary}</p>}
                  {run.error && <p className="wave-run-error">{run.error}</p>}
                  {run.reviewReason && <p className="wave-run-review-note">{run.reviewReason}</p>}
                </div>
                {artifacts
                  .filter((artifact) => artifact.runId === run.id)
                  .map((artifact) => (
                    <details className="wave-artifact" key={artifact.id}>
                      <summary>
                        {label(language, ARTIFACT_KIND_LABELS[artifact.kind])}
                        {" · "}
                        <time title={exactTime(artifact.createdAt, locale)}>
                          {relativeTime(artifact.createdAt, locale)}
                        </time>
                      </summary>
                      <pre>{JSON.stringify(artifact.content, null, 2)}</pre>
                    </details>
                  ))}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
