export type WaveKind = "research" | "execution" | "monitor" | "coffee-review";

export type WaveStatus =
  | "draft"
  | "ready"
  | "running"
  | "waiting_review"
  | "blocked"
  | "paused"
  | "completed"
  | "canceled";

export type WaveDecision =
  | "continue"
  | "wait_user"
  | "promote_task"
  | "review_task"
  | "complete_wave"
  | "no_change";

export type WaveReviewStatus = "not_required" | "pending" | "approved" | "rejected";

export type WaveRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped"
  | "interrupted";

export type WaveArtifactKind =
  | "source"
  | "evidence"
  | "digest"
  | "proposal"
  | "deliverable"
  | "policy_change"
  | "coffee-review-candidate"
  | "coffee-decision";

export type WaveCadence =
  | { type: "manual" }
  | { type: "interval"; intervalMinutes: 5 | 10 | 15 | 30 | 60 }
  | { type: "cron"; expr: string };

export type WaveProvider =
  | { type: "manual" }
  | { type: "rss"; sourceUrl: string }
  | { type: "tavily"; query: string; days?: number }
  | { type: "ref"; id: string };

export interface WaveSource {
  id: string;
  name: string;
  type: "rss" | "tavily";
  config: { sourceUrl?: string; query?: string; days?: number };
  createdAt: string;
  updatedAt: string;
}

export interface WaveRecipe {
  id: string;
  title: string;
  description: string | null;
}

export interface WavePolicy {
  version: 1;
  provider: WaveProvider[];
  output?: { type: "file"; path: string; format: "jsonl" };
  executor: {
    type: "local" | "codex-research" | "coffee-review" | "deepseek";
    model: string | null;
    reasoningEffort: string | null;
    sandbox: "read-only";
  } | {
    type: "codex-task";
    model: string | null;
    reasoningEffort: string | null;
    sandbox: "workspace-write";
  } | {
    type: "recipe";
    recipeId: string;
    model: null;
    reasoningEffort: null;
    sandbox: "workspace-write";
  };
  limits: {
    maxInputs: number;
    maxRunsPerDay: number;
    timeoutSeconds: number;
  };
}

export interface WaveSummary {
  id: string;
  kind: WaveKind;
  objective: string;
  status: WaveStatus;
  ownsTask: boolean;
  nextRunAt: string | null;
  latestDecision: WaveDecision | null;
  version: number;
}

export interface Wave {
  id: string;
  taskId: string;
  kind: WaveKind;
  objective: string;
  status: WaveStatus;
  cadence: WaveCadence;
  policy: WavePolicy;
  cursor: { sequence: number } | null;
  nextRunAt: string | null;
  failureCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface WaveRun {
  id: string;
  waveId: string;
  trigger: "manual" | "schedule" | "event" | "task_transition";
  status: WaveRunStatus;
  decision: WaveDecision | null;
  reviewStatus: WaveReviewStatus;
  inputCursor: { sequence: number } | null;
  resolvedConfig: WavePolicy;
  summary: string | null;
  error: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewReason: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface WaveArtifact {
  id: string;
  waveId: string;
  runId: string;
  kind: WaveArtifactKind;
  content: Record<string, unknown>;
  externalUrl: string | null;
  contentHash: string;
  createdAt: string;
}

export interface WavePolicyInput {
  provider?: WaveProvider[];
  output?: { type: "file"; path: string; format: "jsonl" };
  executor?: {
    type: "local" | "codex-research" | "codex-task" | "coffee-review" | "deepseek" | "recipe";
    model?: string | null;
    reasoningEffort?: string | null;
    recipeId?: string;
  };
}

export interface WaveCreateInput {
  kind: "research" | "execution" | "coffee-review";
  objective: string;
  cadence: WaveCadence;
  policy: WavePolicyInput;
}

export interface WaveIngressItem {
  id: string;
  waveId: string;
  provider: string;
  externalId: string | null;
  dedupeKey: string;
  observedAt: string;
  title: string;
  body: string | null;
  sourceUrl: string | null;
  tags: string[];
  metadata: Record<string, unknown>;
  contentHash: string;
  createdAt: string;
  sequence: number;
}

export type CoffeeReviewAction =
  | "verify"
  | "update_and_verify"
  | "merge"
  | "enrich"
  | "reject";

export interface CoffeeReviewCandidateContent {
  entityId: string;
  version: number;
  category: "clean" | "duplicate_suspect" | "anomaly";
  completeness: string;
  standardName: string;
  transparencyScore: number;
  recommendation: string;
  fields: Record<string, unknown>;
  missingFields: string[];
  conflicts: string[];
  duplicateCandidates: string[];
  evidenceRefs: string[];
  rationale: string;
  uncertainties: string[];
}

export interface CoffeeDecisionContent {
  record: "coffee-decision";
  decisionId: string;
  entityId: string;
  action: CoffeeReviewAction;
  expectedVersion: number;
  status: "pending_remote" | "applied" | "version_conflict";
  remoteVersion?: number;
  verified?: boolean;
  targetEntityId?: string;
  error?: string;
}

export interface CoffeeDecisionInput {
  runId: string;
  artifactId: string;
  action: CoffeeReviewAction;
  expectedVersion: number;
  taskVersion?: number;
  targetEntityId?: string;
  targetExpectedVersion?: number;
  patch?: Record<string, unknown>;
  reviewNote?: string;
}
