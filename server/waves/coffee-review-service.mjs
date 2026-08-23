function coffeeError(code, message, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

export class CoffeeReviewService {
  constructor({ store, adapter, emit = () => {}, now = () => new Date() }) {
    this.store = store;
    this.adapter = adapter;
    this.emit = emit;
    this.now = now;
  }

  #waveOrThrow(waveId) {
    const wave = this.store.getWave(waveId);
    if (!wave) throw coffeeError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`, 404);
    if (wave.kind !== "coffee-review") {
      throw coffeeError("NOT_COFFEE_WAVE", `Wave '${waveId}' is not a coffee review wave`, 400);
    }
    return wave;
  }

  #candidateOrThrow(waveId, runId, artifactId) {
    const artifacts = this.store.listArtifacts(waveId);
    const artifact = artifacts.find((candidate) => candidate.id === artifactId);
    if (!artifact) {
      throw coffeeError("ARTIFACT_NOT_FOUND", `Artifact '${artifactId}' does not exist`, 404);
    }
    if (artifact.runId !== runId) {
      throw coffeeError("RUN_MISMATCH", `Artifact '${artifactId}' does not belong to Run '${runId}'`, 400);
    }
    if (artifact.kind !== "coffee-review-candidate") {
      throw coffeeError("NOT_COFFEE_CANDIDATE", `Artifact '${artifactId}' is not a coffee review candidate`, 400);
    }
    return artifact;
  }

  async submitDecision({
    waveId, runId, artifactId, action, expectedVersion,
    targetEntityId, targetExpectedVersion, patch, reviewNote, actor, taskVersion,
  }) {
    const wave = this.#waveOrThrow(waveId);
    if (wave.status !== "waiting_review" && wave.status !== "ready") {
      throw coffeeError(
        "WAVE_NOT_READY",
        `Wave '${waveId}' is ${wave.status}; decisions require a reviewable wave`,
        400,
      );
    }
    const artifact = this.#candidateOrThrow(waveId, runId, artifactId);
    const entityId = artifact.content?.entityId;
    if (typeof entityId !== "string" || !entityId) {
      throw coffeeError("INVALID_CANDIDATE", "Candidate artifact has no entityId", 400);
    }
    const decisionId = `taskboard:${runId}:${artifactId}`;
    const reviewedBy = actor?.name ?? actor?.id ?? "local-user";
    const decisionArtifactId = this.store.recordCoffeeDecision({
      waveId,
      runId,
      artifactId,
      decisionId,
      entityId,
      action,
      expectedVersion,
      actor,
    });
    const remoteResult = await this.#applyRemote({
      decisionId,
      entityId,
      action,
      expectedVersion,
      reviewedBy,
      reviewNote,
      patch,
      targetEntityId,
      targetExpectedVersion,
    });
    if (remoteResult.status === "version_conflict") {
      this.store.resolveCoffeeDecision({
        artifactId: decisionArtifactId,
        status: "version_conflict",
        error: "Coffee Catalog 版本冲突",
      });
      const completion = this.store.completeCoffeeWave({ waveId, taskVersion });
      const current = this.store.getWave(waveId);
      this.emit("wave.updated", { projectId: this.#projectIdOf(wave), taskId: wave.taskId, waveId });
      return {
        ok: false,
        conflict: true,
        artifactId: decisionArtifactId,
        wave: current,
        completed: completion.completed,
      };
    }
    this.store.resolveCoffeeDecision({
      artifactId: decisionArtifactId,
      status: "applied",
      remoteVersion: remoteResult.version,
      verified: remoteResult.verified,
      targetEntityId: remoteResult.targetEntityId,
    });
    const completion = this.store.completeCoffeeWave({ waveId, taskVersion });
    this.emit("wave.updated", { projectId: this.#projectIdOf(wave), taskId: wave.taskId, waveId });
    return {
      ok: true,
      artifactId: decisionArtifactId,
      wave: completion.wave,
      task: completion.task,
      completed: completion.completed,
    };
  }

  async #applyRemote(command) {
    try {
      const result = await this.adapter.applyDecision(command);
      return { ...result, status: "applied" };
    } catch (error) {
      if (error?.status === 409 || error?.code === "VERSION_CONFLICT") {
        return { status: "version_conflict", version: null, verified: false };
      }
      throw error;
    }
  }

  #projectIdOf(wave) {
    const task = this.store.database.prepare("SELECT project_id FROM tasks WHERE id = ?").get(wave.taskId);
    return task?.project_id ?? null;
  }

  async resumePendingDecisions() {
    const pending = this.store.listPendingCoffeeDecisions();
    const results = [];
    for (const entry of pending) {
      const { artifact } = entry;
      const content = artifact.content ?? {};
      try {
        const remoteResult = await this.#applyRemote({
          decisionId: content.decisionId,
          entityId: content.entityId,
          action: content.action,
          expectedVersion: content.expectedVersion,
          reviewedBy: "recovery",
        });
        if (remoteResult.status === "version_conflict") {
          this.store.resolveCoffeeDecision({
            artifactId: artifact.id,
            status: "version_conflict",
            error: "Coffee Catalog 版本冲突(重启恢复)",
          });
        } else {
          this.store.resolveCoffeeDecision({
            artifactId: artifact.id,
            status: "applied",
            remoteVersion: remoteResult.version,
            verified: remoteResult.verified,
            targetEntityId: remoteResult.targetEntityId,
          });
          const wave = this.store.getWave(artifact.waveId);
          const task = this.store.database.prepare(
            "SELECT * FROM tasks WHERE id = ?",
          ).get(wave.taskId);
          const completion = this.store.completeCoffeeWave({
            waveId: artifact.waveId,
            taskVersion: task.version,
          });
          this.emit("wave.updated", {
            projectId: this.#projectIdOf(wave),
            taskId: wave.taskId,
            waveId: wave.id,
          });
          results.push({ artifactId: artifact.id, status: "applied", completed: completion.completed });
          continue;
        }
        results.push({ artifactId: artifact.id, status: "version_conflict" });
      } catch (error) {
        results.push({ artifactId: artifact.id, status: "retry_failed", error: error instanceof Error ? error.message : String(error) });
      }
    }
    return results;
  }
}
