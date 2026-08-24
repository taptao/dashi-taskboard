/**
 * Client-side shapes for the Project Wave Workspace (Stream). These are the
 * Stream-specific shapes served by the /api/wave-streams routes; they are
 * intentionally separate from the Task Wave types in ../waves.
 */

export type StreamStageId = "sources" | "signals" | "insights" | "ideas" | "tasks";

export type StreamStatus = "active" | "paused";

export interface WaveStream {
  id: string;
  projectId: string;
  title: string;
  objective: string;
  status: StreamStatus;
  version: number;
  controllerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface StreamController {
  id: string;
  status: string;
  version: number;
  nextRunAt: string | null;
}

export interface StreamArtifact {
  id: string;
  waveId: string;
  runId: string;
  kind: string;
  stage: StreamStageId | null;
  title: string | null;
  state: "active" | "superseded" | "rejected" | "promoted";
  content: Record<string, unknown> | null;
  externalUrl: string | null;
  contentHash: string;
  clientKey?: string | null;
  createdAt: string;
}

export interface StreamInput {
  id: string;
  waveId: string;
  provider: string;
  externalId: string | null;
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

export interface StreamStage {
  id: StreamStageId;
  activeCount: number;
  waveDelta: number;
  artifacts: StreamArtifact[];
  inputs?: StreamInput[];
}

export interface StreamRunSnapshot {
  id: string;
  sequence: number;
  trigger: string;
  status: string;
  decision: string | null;
  reviewStatus: string;
  summary: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  stageDeltas: Partial<Record<StreamStageId, number>>;
}

export interface StreamArtifactLink {
  id: string;
  waveId: string;
  runId: string;
  fromArtifactId: string;
  toArtifactId: string;
  relation: string;
  createdAt: string;
}

export interface StreamGate {
  id: string;
  streamId: string;
  waveId: string;
  runId: string;
  artifactId: string;
  artifactTitle: string | null;
  artifactKind: string | null;
  status: "pending" | "approved" | "rejected";
  decisionNote: string | null;
  taskId: string | null;
  decidedAt: string | null;
  decidedBy: string | null;
  createdAt: string;
}

export interface StreamRunDetail extends StreamRunSnapshot {
  artifacts: StreamArtifact[];
  links: StreamArtifactLink[];
  gates: StreamGate[];
}

export interface StreamView {
  stream: WaveStream;
  controller: StreamController;
  stages: StreamStage[];
  waves: StreamRunSnapshot[];
  selectedWave: StreamRunDetail | null;
  comparedWave: StreamRunDetail | null;
  pendingGates: StreamGate[];
}
