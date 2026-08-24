import { STREAM_STAGES } from "./domain.mjs";

function streamError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function waveSnapshot(run, sequence, artifactsByRun) {
  const runArtifacts = artifactsByRun.get(run.id) ?? [];
  const stageDeltas = {};
  for (const stage of STREAM_STAGES) {
    stageDeltas[stage] = runArtifacts.filter((artifact) => artifact.stage === stage).length;
  }
  return {
    id: run.id,
    sequence,
    trigger: run.trigger,
    status: run.status,
    decision: run.decision,
    reviewStatus: run.reviewStatus,
    summary: run.summary,
    error: run.error,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    stageDeltas,
  };
}

function runDetail(run, sequence, artifactsByRun, gatesByRun, linksByRun) {
  return {
    ...waveSnapshot(run, sequence, artifactsByRun),
    artifacts: artifactsByRun.get(run.id) ?? [],
    links: linksByRun.get(run.id) ?? [],
    gates: gatesByRun.get(run.id) ?? [],
  };
}

function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  return groups;
}

export class WaveStreamsService {
  constructor({ database, store, waves, emit = () => {}, now = () => new Date() }) {
    this.database = database;
    this.store = store;
    this.waves = waves;
    this.emit = emit;
    this.now = now;
  }

  createStream({ projectId, title, objective }) {
    const stream = this.store.createStream({ projectId, title, objective });
    this.emit("stream.created", { projectId, streamId: stream.id, stream });
    return stream;
  }

  listProjectStreams(projectId) {
    return this.store.listProjectStreams(projectId);
  }

  getStreamView(streamId, { waveRunId = null, compareRunId = null } = {}) {
    const stream = this.store.getStream(streamId);
    if (!stream) throw streamError("STREAM_NOT_FOUND", `Wave Stream '${streamId}' does not exist`);
    const controller = this.store.getWave(stream.controllerId);
    if (!controller) throw streamError("STREAM_CONTROLLER_NOT_FOUND", `Wave Stream '${streamId}' has no controller`);
    const runs = this.store.listStreamRuns(streamId);
    const artifacts = this.store.listStreamArtifacts(streamId);
    const links = this.store.listArtifactLinksForRuns(runs.map((run) => run.id));
    const gates = this.store.listStreamGates(streamId);
    const ingress = this.store.listIngressItems(controller.id);

    const artifactsByRun = groupBy(artifacts, (artifact) => artifact.runId);
    const linksByRun = groupBy(links, (link) => link.runId);
    const gatesByRun = groupBy(gates, (gate) => gate.runId);

    const sequenceByRunId = new Map();
    runs.forEach((run, index) => sequenceByRunId.set(run.id, runs.length - index));

    const activeByStage = new Map();
    for (const stage of STREAM_STAGES) activeByStage.set(stage, []);
    for (const artifact of artifacts) {
      if (artifact.state !== "active" || !artifact.stage) continue;
      activeByStage.get(artifact.stage).push(artifact);
    }

    const selectedRun = waveRunId ? runs.find((run) => run.id === waveRunId) : null;
    const comparedRun = compareRunId ? runs.find((run) => run.id === compareRunId) : null;

    const stages = STREAM_STAGES.map((id) => {
      const artifactsOfStage = activeByStage.get(id) ?? [];
      const waveDelta = selectedRun
        ? (artifactsByRun.get(selectedRun.id) ?? [])
          .filter((artifact) => artifact.stage === id).length
        : 0;
      return {
        id,
        activeCount: id === "sources" ? artifactsOfStage.length + ingress.length : artifactsOfStage.length,
        waveDelta,
        artifacts: artifactsOfStage,
        ...(id === "sources" ? { inputs: ingress } : {}),
      };
    });

    return {
      stream,
      controller: {
        id: controller.id,
        status: controller.status,
        version: controller.version,
        nextRunAt: controller.nextRunAt,
      },
      stages,
      waves: runs.map((run) => waveSnapshot(run, sequenceByRunId.get(run.id), artifactsByRun)),
      selectedWave: selectedRun
        ? runDetail(selectedRun, sequenceByRunId.get(selectedRun.id), artifactsByRun, gatesByRun, linksByRun)
        : null,
      comparedWave: comparedRun
        ? runDetail(comparedRun, sequenceByRunId.get(comparedRun.id), artifactsByRun, gatesByRun, linksByRun)
        : null,
      pendingGates: gates.filter((gate) => gate.status === "pending"),
    };
  }
}
