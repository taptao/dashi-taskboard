import {
  buildCodexArgs,
  normalizeCodexEvent,
  spawnCodexTurn,
} from "../../ai-chat-process.mjs";
import { signalProcessTree as defaultSignalProcessTree } from "../../../shared/process-tree.mjs";

const CANDIDATE_KEYS = [
  "entityId",
  "version",
  "recommendation",
  "fields",
  "missingFields",
  "conflicts",
  "duplicateCandidates",
  "evidenceRefs",
  "rationale",
  "uncertainties",
];

function wait(milliseconds) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    timer.unref();
  });
}

function isPlainObject(value) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function hasExactKeys(value, expected) {
  return Object.keys(value).sort().join("\0")
    === expected.slice().sort().join("\0");
}

export function parseCandidateAnalysis(message) {
  let value;
  try {
    value = JSON.parse(message.trim());
  } catch {
    throw new Error("Coffee review output was not a single JSON object");
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("Coffee review output must be a non-empty JSON array");
  }
  return value.map((entry) => {
    if (!isPlainObject(entry) || !hasExactKeys(entry, CANDIDATE_KEYS)) {
      throw new Error("Coffee review output did not match the server contract");
    }
    if (typeof entry.entityId !== "string" || !entry.entityId) {
      throw new Error("Coffee review entityId is required");
    }
    if (!Number.isInteger(entry.version) || entry.version < 0) {
      throw new Error("Coffee review version must be a non-negative integer");
    }
    if (typeof entry.recommendation !== "string" || !entry.recommendation.trim()) {
      throw new Error("Coffee review recommendation is required");
    }
    if (!isPlainObject(entry.fields)) {
      throw new Error("Coffee review fields must be an object");
    }
    for (const key of ["missingFields", "conflicts", "duplicateCandidates", "evidenceRefs", "uncertainties"]) {
      if (!Array.isArray(entry[key])) {
        throw new Error(`Coffee review ${key} must be an array`);
      }
    }
    if (typeof entry.rationale !== "string") {
      throw new Error("Coffee review rationale is required");
    }
    return entry;
  });
}

function buildReviewArgs(thread) {
  const args = buildCodexArgs(thread, []);
  args.splice(1, 0, "--ephemeral");
  const sandboxIndex = args.indexOf("-s");
  args[sandboxIndex + 1] = "read-only";
  const approvalIndex = args.indexOf('approval_policy="on-request"');
  if (approvalIndex !== -1) args[approvalIndex] = 'approval_policy="never"';
  const reviewerIndex = args.findIndex((value) => value.startsWith("approvals_reviewer="));
  if (reviewerIndex !== -1) args.splice(reviewerIndex - 1, 2);
  return args;
}

function compactCandidate(candidate) {
  return {
    entityId: candidate.entityId,
    standardName: candidate.standardName,
    beanType: candidate.beanType,
    countryKey: candidate.countryKey,
    region: candidate.region,
    subRegion: candidate.subRegion,
    station: candidate.station,
    farm: candidate.farm,
    varietyKey: candidate.varietyKey,
    processKey: candidate.processKey,
    grade: candidate.grade,
    harvestSeason: candidate.harvestSeason,
    roastLevel: candidate.roastLevel,
    cuppingScore: candidate.cuppingScore,
    transparencyScore: candidate.transparencyScore,
    verificationVersion: candidate.verificationVersion,
    listingCount: candidate.listingCount,
    category: candidate.category,
    completeness: candidate.completeness,
    detail: candidate.detail,
  };
}

function compactEvidence(evidence) {
  return {
    entityId: evidence.entity?.id ?? null,
    standardName: evidence.entity?.standard_name ?? null,
    countryKey: evidence.entity?.country_key ?? null,
    region: evidence.entity?.region ?? null,
    subRegion: evidence.entity?.sub_region ?? null,
    station: evidence.entity?.station ?? null,
    farm: evidence.entity?.farm ?? null,
    varietyKey: evidence.entity?.variety_key ?? null,
    varietyZh: evidence.entity?.variety_zh ?? null,
    processKey: evidence.entity?.process_key ?? null,
    grade: evidence.entity?.grade ?? null,
    harvestSeason: evidence.entity?.harvest_season ?? null,
    roastLevel: evidence.entity?.roast_level ?? null,
    cuppingScore: evidence.entity?.cupping_score ?? null,
    flavorDesc: evidence.entity?.flavor_desc ?? null,
    flavorProfile: evidence.entity?.flavor_profile ?? null,
    transparencyScore: evidence.entity?.transparency_score ?? null,
    listings: (evidence.listings ?? []).map((listing) => ({
      platform: listing.platform,
      shopName: listing.shopName,
      title: listing.title,
      price: listing.price,
      purchaseUrl: listing.purchaseUrl,
    })),
    originalBeans: (evidence.originalBeans ?? []).map((bean) => ({
      title: bean.bean_title,
      price: bean.price_cny,
      originCountry: bean.origin_country,
      originRegion: bean.origin_region,
      variety: bean.bean_variety,
      process: bean.bean_process,
      grade: bean.bean_grade,
      roastLevel: bean.bean_roast_level,
      flavorNotes: bean.flavor_notes,
      source: bean.bean_source,
    })),
    sourceRefs: evidence.sourceRefs ?? [],
  };
}

export function buildReviewPrompt({ task, wave, candidates, evidence }, skillPath) {
  const payload = {
    objective: wave.objective,
    task: {
      identifier: task.identifier,
      title: task.title,
    },
    candidates: candidates.map(compactCandidate),
    evidence: evidence.map(compactEvidence),
  };
  return [
    "You are running one server-owned Coffee Review Wave turn.",
    "Work read-only. Do not modify files, Taskboard records, Coffee Catalog data, or any review decision state.",
    `The Taskboard reference skill is at ${skillPath}; it may be read for context but its mutation actions are forbidden in this turn.`,
    "Analyze each review candidate from the supplied batch. Your recommendation is advisory only: a human decides every Coffee Catalog write.",
    "Your last assistant message must be exactly one JSON object with no Markdown fence and no surrounding text:",
    `{"entityId":"candidate entity id","version":0,"recommendation":"verify|update_and_verify|merge|enrich|reject or advisory text","fields":{},"missingFields":[],"conflicts":[],"duplicateCandidates":[],"evidenceRefs":[],"rationale":"why","uncertainties":[]}`,
    "For each candidate in the batch produce exactly one such object; respond with an array of these objects in the same order as the candidates.",
    "Do not add IDs, review status, lease data, next-run timestamps, or any other fields.",
    "Server-owned context follows:",
    JSON.stringify(payload),
  ].join("\n\n");
}

export class CoffeeReviewExecutor {
  constructor({
    adapter,
    executable,
    env = process.env,
    skillPath,
    signalProcessTree = defaultSignalProcessTree,
    killGraceMs = 1_000,
  }) {
    this.adapter = adapter;
    this.executable = executable;
    this.env = env;
    this.skillPath = skillPath;
    this.signalProcessTree = signalProcessTree;
    this.killGraceMs = killGraceMs;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async execute(input) {
    if (this.closed) throw new Error("Coffee review executor is closed");
    if (this.active.has(input.runId)) throw new Error("Coffee review Run is already active");
    const batch = await this.adapter.nextBatch({ limit: 5 });
    const candidates = Array.isArray(batch?.items) ? batch.items : [];
    if (candidates.length === 0) {
      return {
        decision: "no_change",
        summary: "没有新的咖啡审核候选。",
        artifacts: [],
      };
    }
    const evidence = [];
    for (const candidate of candidates) {
      try {
        evidence.push(await this.adapter.evidence(candidate.entityId));
      } catch (error) {
        evidence.push({
          entity: { id: candidate.entityId },
          listings: [],
          originalBeans: [],
          sourceRefs: [],
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const workspacePath = input.task.developmentContext?.type === "worktree"
      ? input.task.developmentContext.path
      : input.task.threadBinding?.workspacePath ?? input.project?.workspacePath ?? null;
    if (!workspacePath) throw new Error("Coffee review workspace is unavailable");
    const thread = {
      origin: {
        projectId: input.project.id,
        projectName: input.project.name,
        workspacePath,
      },
      model: input.resolvedConfig.executor.model,
      reasoningEffort: input.resolvedConfig.executor.reasoningEffort,
      sandbox: "read-only",
      codexThreadId: null,
    };
    let lastAgentMessage = null;
    let turnCompleted = false;
    let terminalError = "";
    const { child, completion } = spawnCodexTurn({
      executable: this.executable,
      args: buildReviewArgs(thread),
      prompt: buildReviewPrompt({
        task: input.task,
        wave: input.wave,
        candidates,
        evidence,
      }, this.skillPath),      env: this.env,
      onRawEvent: (raw) => {
        const normalized = normalizeCodexEvent(raw);
        if (!normalized) return;
        if (
          raw.type === "item.completed"
          && normalized.type === "agent_message"
          && normalized.role === "assistant"
        ) {
          lastAgentMessage = normalized.content;
        } else if (raw.type === "turn.completed") {
          turnCompleted = true;
        } else if (raw.type === "turn.failed") {
          terminalError = normalized.content || "Coffee review turn failed";
        }
      },
    });
    this.active.set(input.runId, child);
    const tracked = (async () => {
      let processResult;
      try {
        processResult = await completion;
      } catch (error) {
        if (error?.message?.includes("malformed JSONL")) {
          throw new Error("Coffee review output was malformed");
        }
        throw new Error("Coffee review process failed");
      }
      if (processResult.exitCode !== 0) {
        throw new Error(`Coffee review process exited with code ${processResult.exitCode ?? "unknown"}`);
      }
      if (terminalError) throw new Error("Coffee review turn failed");
      if (!turnCompleted) throw new Error("Coffee review turn did not complete");
      if (lastAgentMessage === null) throw new Error("Coffee review result was missing");
      return parseCandidateAnalysis(lastAgentMessage);
    })();
    this.completions.set(input.runId, tracked);
    try {
      const analysis = await tracked;
      const analysisById = new Map(
        Array.isArray(analysis) ? analysis.map((entry) => [entry.entityId, entry]) : [],
      );
      const artifacts = candidates.map((candidate) => {
        const entry = analysisById.get(candidate.entityId) ?? {
          entityId: candidate.entityId,
          version: candidate.verificationVersion,
          recommendation: "",
          fields: {},
          missingFields: [],
          conflicts: [],
          duplicateCandidates: [],
          evidenceRefs: [],
          rationale: "Codex 未返回该候选的分析。",
          uncertainties: [],
        };
        return {
          kind: "coffee-review-candidate",
          content: {
            entityId: candidate.entityId,
            version: entry.version,
            category: candidate.category,
            completeness: candidate.completeness,
            standardName: candidate.standardName,
            transparencyScore: candidate.transparencyScore,
            recommendation: entry.recommendation,
            fields: entry.fields,
            missingFields: entry.missingFields,
            conflicts: entry.conflicts,
            duplicateCandidates: entry.duplicateCandidates,
            evidenceRefs: entry.evidenceRefs,
            rationale: entry.rationale,
            uncertainties: entry.uncertainties,
          },
          externalUrl: null,
        };
      });
      return {
        decision: "wait_user",
        summary: `已生成 ${artifacts.length} 条咖啡审核候选，等待人工决定。`,
        artifacts,
      };
    } finally {
      if (this.active.get(input.runId) === child) this.active.delete(input.runId);
      if (this.completions.get(input.runId) === tracked) this.completions.delete(input.runId);
    }
  }

  async interrupt(runId) {
    const child = this.active.get(runId);
    if (!child) return;
    this.signalProcessTree(child, "SIGTERM");
    const completion = this.completions.get(runId);
    if (completion) {
      await Promise.race([completion.catch(() => {}), wait(this.killGraceMs)]);
    }
    if (this.active.get(runId) === child) this.signalProcessTree(child, "SIGKILL");
  }

  async close() {
    this.closed = true;
    await Promise.allSettled([...this.active.keys()].map((runId) => this.interrupt(runId)));
  }
}
