import { createHash, randomUUID } from "node:crypto";

import {
  WAVE_KINDS,
  WAVE_OWNER_STATUSES,
  WAVE_STATUSES,
  normalizeCadence,
  normalizeWavePolicy,
  resolveReviewOutcome,
  resolveRunOutcome,
  waveOwnsTask,
} from "./domain.mjs";

function now() {
  return new Date().toISOString();
}

function waveError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function json(value) {
  return JSON.stringify(value);
}

function parsed(value) {
  return value === null ? null : JSON.parse(value);
}

function waveFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    streamId: row.stream_id,
    kind: row.kind,
    objective: row.objective,
    status: row.status,
    cadence: parsed(row.cadence_json),
    policy: parsed(row.policy_json),
    cursor: parsed(row.cursor_json),
    nextRunAt: row.next_run_at,
    failureCount: row.failure_count,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function streamFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    objective: row.objective,
    status: row.status,
    version: row.version,
    controllerId: row.controller_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function gateFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    streamId: row.stream_id,
    waveId: row.wave_id,
    runId: row.run_id,
    artifactId: row.artifact_id,
    artifactTitle: row.artifact_title ?? null,
    artifactKind: row.artifact_kind ?? null,
    status: row.status,
    decisionNote: row.decision_note,
    taskId: row.task_id,
    decidedAt: row.decided_at,
    decidedBy: row.decided_by,
    createdAt: row.created_at,
  };
}

function linkFromRow(row) {
  return {
    id: row.id,
    waveId: row.wave_id,
    runId: row.run_id,
    fromArtifactId: row.from_artifact_id,
    toArtifactId: row.to_artifact_id,
    relation: row.relation,
    createdAt: row.created_at,
  };
}

function runFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    waveId: row.wave_id,
    trigger: row.trigger,
    status: row.status,
    decision: row.decision,
    reviewStatus: row.review_status,
    inputCursor: parsed(row.input_cursor_json),
    resolvedConfig: parsed(row.resolved_config_json),
    summary: row.summary,
    error: row.error,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    reviewReason: row.review_reason,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

function artifactFromRow(row) {
  return {
    id: row.id,
    waveId: row.wave_id,
    runId: row.run_id,
    kind: row.kind,
    stage: row.stage ?? null,
    title: row.title ?? null,
    state: row.state ?? "active",
    content: parsed(row.content_json),
    externalUrl: row.external_url,
    contentHash: row.content_hash,
    clientKey: row.client_key ?? null,
    createdAt: row.created_at,
  };
}

function ingressFromRow(row) {
  return {
    id: row.id,
    waveId: row.wave_id,
    provider: row.provider,
    externalId: row.external_id,
    dedupeKey: row.dedupe_key,
    observedAt: row.observed_at,
    title: row.title,
    body: row.body,
    sourceUrl: row.source_url,
    tags: parsed(row.tags_json),
    metadata: parsed(row.metadata_json),
    contentHash: row.content_hash,
    createdAt: row.created_at,
    sequence: row.sequence,
  };
}

function requireStatus(value, allowed, name) {
  if (!allowed.includes(value)) throw new Error(`Unknown ${name} '${value}'`);
}

export class WaveStore {
  constructor(database, { createTaskRecord = null } = {}) {
    this.database = database;
    this.createTaskRecord = createTaskRecord;
  }

  install() {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS task_waves (
        id TEXT PRIMARY KEY,
        task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
        stream_id TEXT REFERENCES wave_streams(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('research','execution','monitor','coffee-review','stream')),
        objective TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN (
          'draft','ready','running','waiting_review','blocked','paused','completed','canceled'
        )),
        cadence_json TEXT NOT NULL,
        policy_json TEXT NOT NULL,
        cursor_json TEXT,
        next_run_at TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((task_id IS NOT NULL) <> (stream_id IS NOT NULL))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS task_waves_one_owner
        ON task_waves(task_id)
        WHERE status IN ('ready','running','waiting_review','blocked','paused');
      CREATE UNIQUE INDEX IF NOT EXISTS task_waves_one_stream_owner
        ON task_waves(stream_id)
        WHERE status IN ('ready','running','waiting_review','blocked','paused');

      CREATE TABLE IF NOT EXISTS wave_runs (
        id TEXT PRIMARY KEY,
        wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
        trigger TEXT NOT NULL CHECK (trigger IN ('manual','schedule','event','task_transition')),
        status TEXT NOT NULL CHECK (status IN (
          'queued','running','succeeded','failed','skipped','interrupted'
        )),
        decision TEXT CHECK (decision IS NULL OR decision IN (
          'continue','wait_user','promote_task','review_task','complete_wave','no_change',
          'request_gate'
        )),
        review_status TEXT NOT NULL CHECK (review_status IN (
          'not_required','pending','approved','rejected'
        )),
        input_cursor_json TEXT,
        resolved_config_json TEXT NOT NULL,
        summary TEXT,
        error TEXT,
        lease_owner TEXT,
        lease_expires_at TEXT,
        reviewed_at TEXT,
        reviewed_by TEXT,
        review_reason TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS wave_runs_one_running
        ON wave_runs(wave_id) WHERE status = 'running';

      CREATE TABLE IF NOT EXISTS wave_artifacts (
        id TEXT PRIMARY KEY,
        wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN (
          'source','evidence','digest','proposal','deliverable','policy_change',
          'coffee-review-candidate','coffee-decision',
          'signal','insight','idea','task_reference'
        )),
        content_json TEXT NOT NULL,
        external_url TEXT,
        content_hash TEXT NOT NULL,
        client_key TEXT,
        stage TEXT CHECK (stage IS NULL OR stage IN ('sources','signals','insights','ideas','tasks')),
        title TEXT,
        state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','superseded','rejected','promoted')),
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS wave_artifacts_content_once
        ON wave_artifacts(wave_id, kind, content_hash);

      CREATE TABLE IF NOT EXISTS wave_ingress_items (
        id TEXT PRIMARY KEY,
        wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        external_id TEXT,
        dedupe_key TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT,
        source_url TEXT,
        tags_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(wave_id, provider, dedupe_key)
      );
      CREATE INDEX IF NOT EXISTS task_waves_next_run_status ON task_waves(next_run_at, status);
      CREATE INDEX IF NOT EXISTS wave_runs_wave_started ON wave_runs(wave_id, started_at);
      CREATE INDEX IF NOT EXISTS wave_artifacts_wave_created ON wave_artifacts(wave_id, created_at);
      CREATE INDEX IF NOT EXISTS wave_ingress_items_wave_created ON wave_ingress_items(wave_id, created_at);

      CREATE TABLE IF NOT EXISTS wave_streams (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        objective TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active','paused','archived')),
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wave_artifact_links (
        id TEXT PRIMARY KEY,
        wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
        from_artifact_id TEXT NOT NULL REFERENCES wave_artifacts(id) ON DELETE CASCADE,
        to_artifact_id TEXT NOT NULL REFERENCES wave_artifacts(id) ON DELETE CASCADE,
        relation TEXT NOT NULL CHECK (relation IN (
          'derived_from','supports','contradicts','merges','splits_into',
          'supersedes','promotes_to','creates_task'
        )),
        created_at TEXT NOT NULL,
        UNIQUE(run_id, from_artifact_id, to_artifact_id, relation)
      );

      CREATE TABLE IF NOT EXISTS wave_gates (
        id TEXT PRIMARY KEY,
        stream_id TEXT NOT NULL REFERENCES wave_streams(id) ON DELETE CASCADE,
        wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
        artifact_id TEXT NOT NULL REFERENCES wave_artifacts(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
        decision_note TEXT,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        decided_at TEXT,
        decided_by TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(run_id, artifact_id)
      );

      CREATE TABLE IF NOT EXISTS wave_run_candidates (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
        stage TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        content_json TEXT NOT NULL,
        client_key TEXT NOT NULL,
        requires_gate INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(run_id, client_key)
      );

      CREATE TABLE IF NOT EXISTS wave_run_candidate_links (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
        from_key TEXT NOT NULL,
        to_key TEXT NOT NULL,
        relation TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(run_id, from_key, to_key, relation)
      );
    `);
    this.#migrateWaveKinds();
    this.#migrateArtifactKinds();
    this.#migrateRunDecisions();
    this.#migrateStreamOwnership();
    this.#migrateStagedArtifacts();
    this.#migrateArtifactClientKey();
  }

  #tableSql(name) {
    return this.database.prepare(`
      SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?
    `).get(name)?.sql ?? "";
  }

  #migrateWaveKinds() {
    if (this.#tableSql("task_waves").includes("'coffee-review'")) return;
    this.database.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE");
    try {
      this.database.exec(`
        CREATE TABLE task_waves_kind_migration (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('research','execution','monitor','coffee-review')),
          objective TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN (
            'draft','ready','running','waiting_review','blocked','paused','completed','canceled'
          )),
          cadence_json TEXT NOT NULL,
          policy_json TEXT NOT NULL,
          cursor_json TEXT,
          next_run_at TEXT,
          failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
          version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO task_waves_kind_migration (
          id, task_id, kind, objective, status, cadence_json, policy_json,
          cursor_json, next_run_at, failure_count, version, created_at, updated_at
        )
        SELECT
          id, task_id, kind, objective, status, cadence_json, policy_json,
          cursor_json, next_run_at, failure_count, version, created_at, updated_at
        FROM task_waves;
        DROP TABLE task_waves;
        ALTER TABLE task_waves_kind_migration RENAME TO task_waves;
        CREATE UNIQUE INDEX task_waves_one_owner
          ON task_waves(task_id)
          WHERE status IN ('ready','running','waiting_review','blocked','paused');
        CREATE INDEX task_waves_next_run_status ON task_waves(next_run_at, status);
      `);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      this.database.exec("PRAGMA foreign_keys = ON");
    }
  }

  #migrateArtifactKinds() {
    if (this.#tableSql("wave_artifacts").includes("'coffee-decision'")) return;
    this.database.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE");
    try {
      this.database.exec(`
        CREATE TABLE wave_artifacts_kind_migration (
          id TEXT PRIMARY KEY,
          wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
          run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN (
            'source','evidence','digest','proposal','deliverable','policy_change',
            'coffee-review-candidate','coffee-decision'
          )),
          content_json TEXT NOT NULL,
          external_url TEXT,
          content_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        INSERT INTO wave_artifacts_kind_migration (
          id, wave_id, run_id, kind, content_json, external_url, content_hash, created_at
        )
        SELECT
          id, wave_id, run_id, kind, content_json, external_url, content_hash, created_at
        FROM wave_artifacts;
        DROP TABLE wave_artifacts;
        ALTER TABLE wave_artifacts_kind_migration RENAME TO wave_artifacts;
        CREATE UNIQUE INDEX wave_artifacts_content_once
          ON wave_artifacts(wave_id, kind, content_hash);
        CREATE INDEX wave_artifacts_wave_created ON wave_artifacts(wave_id, created_at);
      `);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      this.database.exec("PRAGMA foreign_keys = ON");
    }
  }

  #migrateRunDecisions() {
    if (this.#tableSql("wave_runs").includes("'request_gate'")) return;
    this.database.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE");
    try {
      this.database.exec(`
        CREATE TABLE wave_runs_decision_migration (
          id TEXT PRIMARY KEY,
          wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
          trigger TEXT NOT NULL CHECK (trigger IN ('manual','schedule','event','task_transition')),
          status TEXT NOT NULL CHECK (status IN (
            'queued','running','succeeded','failed','skipped','interrupted'
          )),
          decision TEXT CHECK (decision IS NULL OR decision IN (
            'continue','wait_user','promote_task','review_task','complete_wave','no_change',
            'request_gate'
          )),
          review_status TEXT NOT NULL CHECK (review_status IN (
            'not_required','pending','approved','rejected'
          )),
          input_cursor_json TEXT,
          resolved_config_json TEXT NOT NULL,
          summary TEXT,
          error TEXT,
          lease_owner TEXT,
          lease_expires_at TEXT,
          reviewed_at TEXT,
          reviewed_by TEXT,
          review_reason TEXT,
          started_at TEXT NOT NULL,
          finished_at TEXT
        );
        INSERT INTO wave_runs_decision_migration (
          id, wave_id, trigger, status, decision, review_status, input_cursor_json,
          resolved_config_json, summary, error, lease_owner, lease_expires_at,
          reviewed_at, reviewed_by, review_reason, started_at, finished_at
        )
        SELECT
          id, wave_id, trigger, status, decision, review_status, input_cursor_json,
          resolved_config_json, summary, error, lease_owner, lease_expires_at,
          reviewed_at, reviewed_by, review_reason, started_at, finished_at
        FROM wave_runs;
        DROP TABLE wave_runs;
        ALTER TABLE wave_runs_decision_migration RENAME TO wave_runs;
        CREATE UNIQUE INDEX wave_runs_one_running
          ON wave_runs(wave_id) WHERE status = 'running';
        CREATE INDEX wave_runs_wave_started ON wave_runs(wave_id, started_at);
      `);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      this.database.exec("PRAGMA foreign_keys = ON");
    }
  }

  #migrateStreamOwnership() {
    if (this.#tableSql("task_waves").includes("stream_id")) return;
    this.database.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE");
    try {
      this.database.exec(`
        CREATE TABLE task_waves_stream_migration (
          id TEXT PRIMARY KEY,
          task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
          stream_id TEXT REFERENCES wave_streams(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN ('research','execution','monitor','coffee-review','stream')),
          objective TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN (
            'draft','ready','running','waiting_review','blocked','paused','completed','canceled'
          )),
          cadence_json TEXT NOT NULL,
          policy_json TEXT NOT NULL,
          cursor_json TEXT,
          next_run_at TEXT,
          failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
          version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          CHECK ((task_id IS NOT NULL) <> (stream_id IS NOT NULL))
        );
        INSERT INTO task_waves_stream_migration (
          id, task_id, stream_id, kind, objective, status, cadence_json, policy_json,
          cursor_json, next_run_at, failure_count, version, created_at, updated_at
        )
        SELECT
          id, task_id, NULL, kind, objective, status, cadence_json, policy_json,
          cursor_json, next_run_at, failure_count, version, created_at, updated_at
        FROM task_waves;
        DROP TABLE task_waves;
        ALTER TABLE task_waves_stream_migration RENAME TO task_waves;
        CREATE UNIQUE INDEX task_waves_one_owner
          ON task_waves(task_id)
          WHERE status IN ('ready','running','waiting_review','blocked','paused');
        CREATE UNIQUE INDEX task_waves_one_stream_owner
          ON task_waves(stream_id)
          WHERE status IN ('ready','running','waiting_review','blocked','paused');
        CREATE INDEX task_waves_next_run_status ON task_waves(next_run_at, status);
      `);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      this.database.exec("PRAGMA foreign_keys = ON");
    }
  }

  #migrateStagedArtifacts() {
    if (this.#tableSql("wave_artifacts").includes("state")) return;
    this.database.exec("PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE");
    try {
      this.database.exec(`
        CREATE TABLE wave_artifacts_stage_migration (
          id TEXT PRIMARY KEY,
          wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
          run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK (kind IN (
            'source','evidence','digest','proposal','deliverable','policy_change',
            'coffee-review-candidate','coffee-decision',
            'signal','insight','idea','task_reference'
          )),
          content_json TEXT NOT NULL,
          external_url TEXT,
          content_hash TEXT NOT NULL,
          stage TEXT CHECK (stage IS NULL OR stage IN ('sources','signals','insights','ideas','tasks')),
          title TEXT,
          state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','superseded','rejected','promoted')),
          created_at TEXT NOT NULL
        );
        INSERT INTO wave_artifacts_stage_migration (
          id, wave_id, run_id, kind, content_json, external_url, content_hash,
          stage, title, state, created_at
        )
        SELECT
          id, wave_id, run_id, kind, content_json, external_url, content_hash,
          NULL, NULL, 'active', created_at
        FROM wave_artifacts;
        DROP TABLE wave_artifacts;
        ALTER TABLE wave_artifacts_stage_migration RENAME TO wave_artifacts;
        CREATE UNIQUE INDEX wave_artifacts_content_once
          ON wave_artifacts(wave_id, kind, content_hash);
        CREATE INDEX wave_artifacts_wave_created ON wave_artifacts(wave_id, created_at);
      `);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    } finally {
      this.database.exec("PRAGMA foreign_keys = ON");
    }
  }

  #migrateArtifactClientKey() {
    const columns = this.database.prepare("PRAGMA table_info(wave_artifacts)").all();
    if (columns.some((column) => column.name === "client_key")) return;
    this.database.exec("ALTER TABLE wave_artifacts ADD COLUMN client_key TEXT");
  }

  createWave({ taskId, kind, objective, status, cadence, policy, actor }) {
    requireStatus(kind, WAVE_KINDS, "Wave kind");
    requireStatus(status, WAVE_STATUSES, "Wave status");
    if (typeof objective !== "string" || !objective.trim()) throw new Error("Wave objective is required");
    const normalizedCadence = normalizeCadence(cadence);
    const normalizedPolicy = normalizeWavePolicy(policy);
    const id = randomUUID();
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const task = this.database.prepare("SELECT id FROM tasks WHERE id = ?").get(taskId);
      if (!task) throw waveError("TASK_NOT_FOUND", `Task '${taskId}' does not exist`);
      this.database.prepare(`
        INSERT INTO task_waves (
          id, task_id, kind, objective, status, cadence_json, policy_json,
          cursor_json, next_run_at, failure_count, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 1, ?, ?)
      `).run(id, taskId, kind, objective.trim(), status, json(normalizedCadence), json(normalizedPolicy), timestamp, timestamp);
      this.database.prepare(`
        UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, taskId);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getWave(id);
  }

  updateWave({ waveId, version, objective, cadence, policy }) {
    const wave = this.getWave(waveId);
    if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
    if (wave.version !== version) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
    const assignments = [];
    const values = [];
    if (objective !== undefined) {
      if (typeof objective !== "string" || !objective.trim()) throw new Error("Wave objective is required");
      assignments.push("objective = ?");
      values.push(objective.trim());
    }
    if (cadence !== undefined) {
      assignments.push("cadence_json = ?");
      values.push(json(normalizeCadence(cadence)));
    }
    if (policy !== undefined) {
      assignments.push("policy_json = ?");
      values.push(json(normalizeWavePolicy(policy)));
    }
    if (assignments.length === 0) return wave;
    const timestamp = now();
    assignments.push("version = version + 1", "updated_at = ?");
    values.push(timestamp, waveId, version);
    const result = this.database.prepare(`
      UPDATE task_waves SET ${assignments.join(", ")} WHERE id = ? AND version = ?
    `).run(...values);
    if (result.changes !== 1) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
    return this.getWave(waveId);
  }

  getWave(id) {
    return waveFromRow(this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(id));
  }

  listTaskWaves(taskId) {
    return this.database.prepare(`
      SELECT * FROM task_waves WHERE task_id = ? ORDER BY created_at DESC, id DESC
    `).all(taskId).map(waveFromRow);
  }

  #insertStreamController(streamId, objective, cadence, policy, timestamp) {
    const id = randomUUID();
    this.database.prepare(`
      INSERT INTO task_waves (
        id, task_id, stream_id, kind, objective, status, cadence_json, policy_json,
        cursor_json, next_run_at, failure_count, version, created_at, updated_at
      ) VALUES (?, NULL, ?, 'stream', ?, 'ready', ?, ?, NULL, NULL, 0, 1, ?, ?)
    `).run(id, streamId, objective, json(cadence), json(policy), timestamp, timestamp);
    return id;
  }

  createStream({ projectId, title, objective }) {
    if (typeof title !== "string" || !title.trim()) throw new Error("Stream title is required");
    if (typeof objective !== "string" || !objective.trim()) throw new Error("Stream objective is required");
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    let streamId;
    try {
      const project = this.database.prepare("SELECT id FROM projects WHERE id = ?").get(projectId);
      if (!project) throw waveError("PROJECT_NOT_FOUND", `Project '${projectId}' does not exist`);
      streamId = randomUUID();
      this.database.prepare(`
        INSERT INTO wave_streams (
          id, project_id, title, objective, status, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', 1, ?, ?)
      `).run(streamId, projectId, title.trim(), objective.trim(), timestamp, timestamp);
      this.#insertStreamController(
        streamId,
        objective.trim(),
        normalizeCadence({ type: "manual" }),
        normalizeWavePolicy({
          provider: { type: "manual" },
          executor: { type: "deepseek-harness" },
        }),
        timestamp,
      );
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getStream(streamId);
  }

  createStreamWave({ streamId, objective, cadence, policy }) {
    const stream = this.getStream(streamId);
    if (!stream) throw waveError("STREAM_NOT_FOUND", `Wave Stream '${streamId}' does not exist`);
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    let waveId;
    try {
      waveId = this.#insertStreamController(
        streamId,
        objective.trim(),
        normalizeCadence(cadence),
        normalizeWavePolicy(policy),
        timestamp,
      );
      this.database.prepare(`
        UPDATE wave_streams SET version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, streamId);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getWave(waveId);
  }

  getStream(streamId) {
    return streamFromRow(this.database.prepare(`
      SELECT wave_streams.*, task_waves.id AS controller_id
      FROM wave_streams
      LEFT JOIN task_waves ON task_waves.stream_id = wave_streams.id
      WHERE wave_streams.id = ?
    `).get(streamId));
  }

  listProjectStreams(projectId) {
    return this.database.prepare(`
      SELECT wave_streams.*, task_waves.id AS controller_id
      FROM wave_streams
      LEFT JOIN task_waves ON task_waves.stream_id = wave_streams.id
      WHERE wave_streams.project_id = ? AND wave_streams.status != 'archived'
      ORDER BY wave_streams.created_at DESC, wave_streams.id DESC
    `).all(projectId).map(streamFromRow);
  }

  listStreamArtifacts(streamId) {
    return this.database.prepare(`
      SELECT wave_artifacts.* FROM wave_artifacts
      JOIN task_waves ON task_waves.id = wave_artifacts.wave_id
      WHERE task_waves.stream_id = ?
      ORDER BY wave_artifacts.created_at DESC, wave_artifacts.id DESC
    `).all(streamId).map(artifactFromRow);
  }

  listStreamRuns(streamId) {
    return this.database.prepare(`
      SELECT wave_runs.* FROM wave_runs
      JOIN task_waves ON task_waves.id = wave_runs.wave_id
      WHERE task_waves.stream_id = ?
      ORDER BY wave_runs.started_at DESC, wave_runs.id DESC
    `).all(streamId).map(runFromRow);
  }

  listArtifactLinksForRuns(runIds) {
    if (runIds.length === 0) return [];
    const placeholders = runIds.map(() => "?").join(", ");
    return this.database.prepare(`
      SELECT * FROM wave_artifact_links WHERE run_id IN (${placeholders})
      ORDER BY created_at, id
    `).all(...runIds).map(linkFromRow);
  }

  listStreamGates(streamId) {
    return this.database.prepare(`
      SELECT wave_gates.*, wave_artifacts.title AS artifact_title, wave_artifacts.kind AS artifact_kind
      FROM wave_gates
      JOIN wave_artifacts ON wave_artifacts.id = wave_gates.artifact_id
      WHERE wave_gates.stream_id = ?
      ORDER BY wave_gates.created_at DESC, wave_gates.id DESC
    `).all(streamId).map(gateFromRow);
  }

  getStreamGate(gateId) {
    return gateFromRow(this.database.prepare(`
      SELECT wave_gates.*, wave_artifacts.title AS artifact_title, wave_artifacts.kind AS artifact_kind
      FROM wave_gates
      JOIN wave_artifacts ON wave_artifacts.id = wave_gates.artifact_id
      WHERE wave_gates.id = ?
    `).get(gateId));
  }

  #pendingGateCount(runId) {
    return Number(this.database.prepare(`
      SELECT COUNT(*) AS count FROM wave_gates WHERE run_id = ? AND status = 'pending'
    `).get(runId).count);
  }

  #resolveRunReview(runId, reviewStatus, actor, note, timestamp) {
    this.database.prepare(`
      UPDATE wave_runs
      SET review_status = ?, reviewed_at = ?, reviewed_by = ?, review_reason = ?
      WHERE id = ?
    `).run(reviewStatus, timestamp, actor?.id ?? null, note ?? null, runId);
  }

  #resolveWaveReview(waveId, timestamp) {
    this.database.prepare(`
      UPDATE task_waves SET status = 'ready', version = version + 1, updated_at = ?
      WHERE id = ? AND status = 'waiting_review'
    `).run(timestamp, waveId);
  }

  approveStreamGate({ gateId, title, description, actor }) {
    if (!this.createTaskRecord) throw waveError("TASK_CREATE_UNAVAILABLE", "Task creation is not wired for Stream Gate approval");
    const timestamp = now();
    let committed;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const gate = this.database.prepare("SELECT * FROM wave_gates WHERE id = ?").get(gateId);
      if (!gate) throw waveError("GATE_NOT_FOUND", `Wave Gate '${gateId}' does not exist`);
      if (gate.status !== "pending") throw waveError("GATE_NOT_PENDING", `Wave Gate '${gateId}' is ${gate.status}`);
      const stream = this.database.prepare("SELECT * FROM wave_streams WHERE id = ?").get(gate.stream_id);
      if (!stream) throw waveError("STREAM_NOT_FOUND", `Wave Stream '${gate.stream_id}' does not exist`);
      const artifact = this.database.prepare("SELECT * FROM wave_artifacts WHERE id = ?").get(gate.artifact_id);
      if (!artifact) throw waveError("ARTIFACT_NOT_FOUND", `Artifact '${gate.artifact_id}' does not exist`);

      const taskTitle = (title ?? artifact.title ?? "Stream Gate task").trim();
      const taskId = this.createTaskRecord({
        projectId: stream.project_id,
        title: taskTitle,
        description: description ?? null,
        status: "todo",
        priority: "none",
        labels: [],
        startDate: null,
        dueDate: null,
        actor,
        assignee: actor,
      }, { manageTransaction: false });

      this.database.prepare(`
        UPDATE wave_artifacts SET state = 'promoted' WHERE id = ?
      `).run(artifact.id);

      const referenceId = randomUUID();
      const referenceHash = `sha256:${contentHashOf({ taskId, title: taskTitle })}`;
      this.database.prepare(`
        INSERT INTO wave_artifacts (
          id, wave_id, run_id, kind, stage, title, state, content_json,
          external_url, content_hash, created_at
        ) VALUES (?, ?, ?, 'task_reference', 'tasks', ?, 'active', ?, NULL, ?, ?)
        ON CONFLICT(wave_id, kind, content_hash) DO NOTHING
      `).run(referenceId, gate.wave_id, gate.run_id, taskTitle, json({ taskId, title: taskTitle }), referenceHash, timestamp);
      const reference = this.database.prepare(`
        SELECT id FROM wave_artifacts
        WHERE wave_id = ? AND kind = 'task_reference' AND content_hash = ? ORDER BY created_at DESC LIMIT 1
      `).get(gate.wave_id, referenceHash);
      this.database.prepare(`
        INSERT INTO wave_artifact_links (
          id, wave_id, run_id, from_artifact_id, to_artifact_id, relation, created_at
        ) VALUES (?, ?, ?, ?, ?, 'creates_task', ?)
        ON CONFLICT(run_id, from_artifact_id, to_artifact_id, relation) DO NOTHING
      `).run(randomUUID(), gate.wave_id, gate.run_id, artifact.id, reference.id, timestamp);

      this.database.prepare(`
        UPDATE wave_gates
        SET status = 'approved', decision_note = ?, task_id = ?, decided_at = ?, decided_by = ?
        WHERE id = ?
      `).run(description ?? null, taskId, timestamp, actor?.id ?? null, gateId);
      this.database.prepare(`
        UPDATE wave_streams SET version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, stream.id);
      if (this.#pendingGateCount(gate.run_id) === 0) {
        this.#resolveRunReview(gate.run_id, "approved", actor, description ?? null, timestamp);
        this.#resolveWaveReview(gate.wave_id, timestamp);
      }
      committed = { taskId, gateId, streamId: stream.id };
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return {
      taskId: committed.taskId,
      gate: this.getStreamGate(committed.gateId),
      stream: this.getStream(committed.streamId),
    };
  }

  rejectStreamGate({ gateId, note, actor }) {
    const timestamp = now();
    let committed;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const gate = this.database.prepare("SELECT * FROM wave_gates WHERE id = ?").get(gateId);
      if (!gate) throw waveError("GATE_NOT_FOUND", `Wave Gate '${gateId}' does not exist`);
      if (gate.status !== "pending") throw waveError("GATE_NOT_PENDING", `Wave Gate '${gateId}' is ${gate.status}`);
      const stream = this.database.prepare("SELECT * FROM wave_streams WHERE id = ?").get(gate.stream_id);
      if (!stream) throw waveError("STREAM_NOT_FOUND", `Wave Stream '${gate.stream_id}' does not exist`);
      this.database.prepare(`
        UPDATE wave_artifacts SET state = 'rejected' WHERE id = ?
      `).run(gate.artifact_id);
      this.database.prepare(`
        UPDATE wave_gates
        SET status = 'rejected', decision_note = ?, decided_at = ?, decided_by = ?
        WHERE id = ?
      `).run(note ?? null, timestamp, actor?.id ?? null, gateId);
      this.database.prepare(`
        UPDATE wave_streams SET version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, stream.id);
      if (this.#pendingGateCount(gate.run_id) === 0) {
        this.#resolveRunReview(gate.run_id, "rejected", actor, note ?? null, timestamp);
        this.#resolveWaveReview(gate.wave_id, timestamp);
      }
      committed = { gateId, streamId: stream.id };
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return {
      gate: this.getStreamGate(committed.gateId),
      stream: this.getStream(committed.streamId),
    };
  }

  listRuns(waveId) {
    return this.database.prepare(`
      SELECT * FROM wave_runs WHERE wave_id = ? ORDER BY started_at DESC, id DESC
    `).all(waveId).map(runFromRow);
  }

  getRun(runId) {
    return runFromRow(this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId));
  }

  listRunCandidates(runId) {
    return this.database.prepare(`
      SELECT * FROM wave_run_candidates WHERE run_id = ? ORDER BY created_at, id
    `).all(runId).map((row) => ({
      id: row.id,
      runId: row.run_id,
      stage: row.stage,
      kind: row.kind,
      title: row.title,
      content: parsed(row.content_json),
      clientKey: row.client_key,
      requiresGate: Number(row.requires_gate) === 1,
      createdAt: row.created_at,
    }));
  }

  listRunCandidateLinks(runId) {
    return this.database.prepare(`
      SELECT * FROM wave_run_candidate_links WHERE run_id = ? ORDER BY created_at, id
    `).all(runId).map((row) => ({
      id: row.id,
      runId: row.run_id,
      fromKey: row.from_key,
      toKey: row.to_key,
      relation: row.relation,
      createdAt: row.created_at,
    }));
  }

  addRunCandidate({ runId, stage, kind, title, content, clientKey, requiresGate }) {
    const timestamp = now();
    this.database.prepare(`
      INSERT INTO wave_run_candidates (
        id, run_id, stage, kind, title, content_json, client_key, requires_gate, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, client_key) DO NOTHING
    `).run(randomUUID(), runId, stage, kind, title, json(content), clientKey, requiresGate ? 1 : 0, timestamp);
    return this.listRunCandidates(runId).find((candidate) => candidate.clientKey === clientKey);
  }

  addRunCandidateLink({ runId, fromKey, toKey, relation }) {
    const timestamp = now();
    this.database.prepare(`
      INSERT INTO wave_run_candidate_links (
        id, run_id, from_key, to_key, relation, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id, from_key, to_key, relation) DO NOTHING
    `).run(randomUUID(), runId, fromKey, toKey, relation, timestamp);
    return this.listRunCandidateLinks(runId).find(
      (link) => link.fromKey === fromKey && link.toKey === toKey && link.relation === relation,
    );
  }

  #clearRunCandidates(runIds) {
    if (runIds.length === 0) return;
    const placeholders = runIds.map(() => "?").join(", ");
    this.database.prepare(`
      DELETE FROM wave_run_candidate_links WHERE run_id IN (${placeholders})
    `).run(...runIds);
    this.database.prepare(`
      DELETE FROM wave_run_candidates WHERE run_id IN (${placeholders})
    `).run(...runIds);
  }

  #clearStaleRunCandidates(waveId) {
    this.database.prepare(`
      DELETE FROM wave_run_candidate_links
      WHERE run_id IN (SELECT id FROM wave_runs WHERE wave_id = ? AND status != 'running')
    `).run(waveId);
    this.database.prepare(`
      DELETE FROM wave_run_candidates
      WHERE run_id IN (SELECT id FROM wave_runs WHERE wave_id = ? AND status != 'running')
    `).run(waveId);
  }

  finishStreamRun({ runId, decision, summary, cursor, nextRunAt }) {
    if (!["request_gate", "continue", "no_change", "complete_wave"].includes(decision)) {
      throw waveError("INVALID_DECISION", `Stream Run decision must be 'request_gate', 'continue', 'no_change' or 'complete_wave'`);
    }
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const run = this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId);
      if (!run) throw waveError("RUN_NOT_FOUND", `Wave Run '${runId}' does not exist`);
      if (run.status !== "running") throw waveError("RUN_ALREADY_FINISHED", `Wave Run '${runId}' is ${run.status}`);
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(run.wave_id);
      if (wave.kind !== "stream") {
        throw waveError("NOT_STREAM_RUN", `Wave Run '${runId}' does not belong to a Stream`);
      }
      const outcome = resolveRunOutcome(decision, null, parsed(wave.cadence_json));
      const candidates = this.listRunCandidates(runId);
      const links = this.listRunCandidateLinks(runId);

      const insertArtifact = this.database.prepare(`
        INSERT INTO wave_artifacts (
          id, wave_id, run_id, kind, stage, title, state, content_json,
          external_url, content_hash, client_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL, ?, ?, ?)
        ON CONFLICT(wave_id, kind, content_hash) DO NOTHING
      `);
      const artifactIdByKey = new Map();
      for (const candidate of candidates) {
        const hash = `sha256:${contentHashOf(candidate.content)}`;
        insertArtifact.run(
          randomUUID(), wave.id, runId, candidate.kind, candidate.stage, candidate.title,
          json(candidate.content), hash, candidate.clientKey, timestamp,
        );
        const artifact = this.database.prepare(`
          SELECT id FROM wave_artifacts
          WHERE wave_id = ? AND kind = ? AND content_hash = ? ORDER BY created_at DESC LIMIT 1
        `).get(wave.id, candidate.kind, hash);
        artifactIdByKey.set(candidate.clientKey, artifact.id);
      }

      const findArtifactByKey = this.database.prepare(`
        SELECT id FROM wave_artifacts
        WHERE wave_id = ? AND client_key = ? ORDER BY created_at DESC LIMIT 1
      `);
      const insertLink = this.database.prepare(`
        INSERT INTO wave_artifact_links (
          id, wave_id, run_id, from_artifact_id, to_artifact_id, relation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, from_artifact_id, to_artifact_id, relation) DO NOTHING
      `);
      for (const link of links) {
        const fromId = artifactIdByKey.get(link.fromKey)
          ?? findArtifactByKey.get(wave.id, link.fromKey)?.id;
        const toId = artifactIdByKey.get(link.toKey)
          ?? findArtifactByKey.get(wave.id, link.toKey)?.id;
        if (!fromId || !toId) {
          const unknown = !fromId ? link.fromKey : link.toKey;
          throw waveError("INVALID_LINK", `Link '${link.relation}' references unknown artifact key '${unknown}'`);
        }
        insertLink.run(randomUUID(), wave.id, runId, fromId, toId, link.relation, timestamp);
      }

      if (outcome.reviewStatus === "pending") {
        const insertGate = this.database.prepare(`
          INSERT INTO wave_gates (
            id, stream_id, wave_id, run_id, artifact_id, status, created_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', ?)
          ON CONFLICT(run_id, artifact_id) DO NOTHING
        `);
        for (const candidate of candidates) {
          if (!candidate.requiresGate) continue;
          insertGate.run(
            randomUUID(), wave.stream_id, wave.id, runId, artifactIdByKey.get(candidate.clientKey), timestamp,
          );
        }
      }

      this.database.prepare(`
        UPDATE wave_runs
        SET status = 'succeeded', decision = ?, review_status = ?, summary = ?,
          lease_owner = NULL, lease_expires_at = NULL, finished_at = ?
        WHERE id = ?
      `).run(decision, outcome.reviewStatus, summary ?? null, timestamp, runId);
      this.database.prepare(`
        UPDATE task_waves
        SET status = ?, cursor_json = ?, next_run_at = ?, failure_count = 0,
          version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(
        outcome.waveStatus,
        cursor === undefined ? wave.cursor_json : cursor === null ? null : json(cursor),
        nextRunAt ?? null,
        timestamp,
        wave.id,
      );
      this.#clearRunCandidates([runId]);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getRun(runId);
  }

  listArtifacts(waveId) {
    return this.database.prepare(`
      SELECT * FROM wave_artifacts WHERE wave_id = ? ORDER BY created_at DESC, id DESC
    `).all(waveId).map(artifactFromRow);
  }

  ownerSummaries(taskIds) {
    const summaries = new Map();
    if (taskIds.length === 0) return summaries;
    const placeholders = taskIds.map(() => "?").join(", ");
    const rows = this.database.prepare(`
      SELECT
        task_waves.id, task_waves.task_id, task_waves.kind, task_waves.objective,
        task_waves.status, task_waves.next_run_at, task_waves.version,
        (
          SELECT wave_runs.decision
          FROM wave_runs
          WHERE wave_runs.wave_id = task_waves.id AND wave_runs.decision IS NOT NULL
          ORDER BY wave_runs.started_at DESC, wave_runs.id DESC
          LIMIT 1
        ) AS latest_decision
      FROM task_waves
      WHERE task_waves.task_id IN (${placeholders})
        AND task_waves.status IN (${WAVE_OWNER_STATUSES.map(() => "?").join(", ")})
    `).all(...taskIds, ...WAVE_OWNER_STATUSES);
    for (const row of rows) {
      summaries.set(row.task_id, {
        id: row.id,
        kind: row.kind,
        objective: row.objective,
        status: row.status,
        ownsTask: waveOwnsTask(row.status),
        nextRunAt: row.next_run_at,
        latestDecision: row.latest_decision,
        version: row.version,
      });
    }
    return summaries;
  }

  ingest(waveId, items) {
    if (!Array.isArray(items)) throw new Error("items must be an array");
    const timestamp = now();
    let inserted = 0;
    this.database.exec("BEGIN IMMEDIATE");
    try {
      if (!this.database.prepare("SELECT 1 FROM task_waves WHERE id = ?").get(waveId)) {
        throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      }
      const insert = this.database.prepare(`
        INSERT INTO wave_ingress_items (
          id, wave_id, provider, external_id, dedupe_key, observed_at, title, body,
          source_url, tags_json, metadata_json, content_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(wave_id, provider, dedupe_key) DO NOTHING
      `);
      for (const item of items) {
        if (!item || typeof item !== "object") throw new Error("Ingress item must be an object");
        const result = insert.run(
          randomUUID(), waveId, item.provider, item.externalId ?? null, item.dedupeKey,
          item.observedAt, item.title, item.body ?? null, item.sourceUrl ?? null,
          json(item.tags ?? []), json(item.metadata ?? {}), item.contentHash, timestamp,
        );
        inserted += Number(result.changes);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return { inserted };
  }

  listIngressItems(waveId) {
    const rows = this.database.prepare(`
      SELECT *, rowid AS sequence FROM wave_ingress_items
      WHERE wave_id = ? ORDER BY rowid
    `).all(waveId);
    return rows.map(ingressFromRow);
  }

  listPendingIngress(waveId, cursor, limit) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 20, 100));
    const sequence = cursor?.sequence ?? null;
    const rows = sequence === null
      ? this.database.prepare(`
        SELECT *, rowid AS sequence FROM wave_ingress_items WHERE wave_id = ?
        ORDER BY rowid LIMIT ?
      `).all(waveId, safeLimit)
      : this.database.prepare(`
        SELECT *, rowid AS sequence FROM wave_ingress_items
        WHERE wave_id = ? AND rowid > ?
        ORDER BY rowid LIMIT ?
      `).all(waveId, sequence, safeLimit);
    return rows.map(ingressFromRow);
  }

  countRunsSince(waveId, sinceIso) {
    return Number(this.database.prepare(`
      SELECT COUNT(*) AS count FROM wave_runs WHERE wave_id = ? AND started_at >= ?
    `).get(waveId, sinceIso).count);
  }

  claimRun({ waveId, trigger, leaseOwner, leaseExpiresAt, resolvedConfig }) {
    requireStatus(trigger, ["manual", "schedule", "event", "task_transition"], "Run trigger");
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    let runId;
    try {
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
      if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      const existing = this.database.prepare(`
        SELECT * FROM wave_runs WHERE wave_id = ? AND status = 'running'
      `).get(waveId);
      if (existing) {
        this.database.exec("COMMIT");
        return runFromRow(existing);
      }
      if (wave.status !== "ready") throw waveError("WAVE_NOT_READY", `Wave '${wave.id}' is ${wave.status}`);
      if (wave.kind === "execution") {
        const task = this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id);
        if (!task) throw waveError("TASK_NOT_FOUND", `Task '${wave.task_id}' does not exist`);
        if (task.status !== "todo") {
          throw waveError(
            "TASK_NOT_CLAIMABLE",
            `Execution Wave requires a todo Task, but Task '${wave.task_id}' is ${task.status}`,
          );
        }
      }
      runId = randomUUID();
      this.database.prepare(`
        INSERT INTO wave_runs (
          id, wave_id, trigger, status, decision, review_status, input_cursor_json,
          resolved_config_json, summary, error, lease_owner, lease_expires_at,
          reviewed_at, reviewed_by, review_reason, started_at, finished_at
        ) VALUES (?, ?, ?, 'running', NULL, 'not_required', ?, ?, NULL, NULL, ?, ?, NULL, NULL, NULL, ?, NULL)
      `).run(runId, waveId, trigger, wave.cursor_json, json(resolvedConfig), leaseOwner, leaseExpiresAt, timestamp);
      this.database.prepare(`
        UPDATE task_waves SET status = 'running', version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, waveId);
      if (wave.kind === "execution") {
        this.database.prepare(`
          UPDATE tasks SET status = 'in_progress', version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'todo'
        `).run(timestamp, wave.task_id);
      }
      if (wave.kind === "stream") {
        this.#clearStaleRunCandidates(waveId);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return runFromRow(this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId));
  }

  finishRun({ runId, decision, summary, artifacts = [], cursor, nextRunAt }) {
    if (!Array.isArray(artifacts)) throw new Error("artifacts must be an array");
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const run = this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId);
      if (!run) throw waveError("RUN_NOT_FOUND", `Wave Run '${runId}' does not exist`);
      if (run.status !== "running") throw waveError("RUN_ALREADY_FINISHED", `Wave Run '${runId}' is ${run.status}`);
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(run.wave_id);
      const task = this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id);
      const outcome = resolveRunOutcome(decision, task.status, parsed(wave.cadence_json));
      this.database.prepare(`
        UPDATE wave_runs
        SET status = 'succeeded', decision = ?, review_status = ?, summary = ?,
          lease_owner = NULL, lease_expires_at = NULL, finished_at = ?
        WHERE id = ?
      `).run(decision, outcome.reviewStatus, summary ?? null, timestamp, runId);
      const insertArtifact = this.database.prepare(`
        INSERT INTO wave_artifacts (
          id, wave_id, run_id, kind, content_json, external_url, content_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(wave_id, kind, content_hash) DO NOTHING
      `);
      for (const artifact of artifacts) {
        insertArtifact.run(
          randomUUID(), wave.id, runId, artifact.kind, json(artifact.content),
          artifact.externalUrl ?? null, artifact.contentHash, timestamp,
        );
      }
      this.database.prepare(`
        UPDATE task_waves
        SET status = ?, cursor_json = ?, next_run_at = ?, failure_count = 0,
          version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(
        outcome.waveStatus,
        cursor === undefined ? wave.cursor_json : cursor === null ? null : json(cursor),
        nextRunAt ?? null,
        timestamp,
        wave.id,
      );
      if (waveOwnsTask(wave.status) && !waveOwnsTask(outcome.waveStatus)) {
        this.database.prepare(`
          UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?
        `).run(timestamp, task.id);
      }
      if (
        wave.kind === "execution"
        && outcome.reviewStatus === "not_required"
        && outcome.waveStatus === "ready"
        && task.status === "in_progress"
      ) {
        // 执行波产出非待审结果(如无输入 no_change):任务未完成,回到 todo 允许重试。
        this.database.prepare(`
          UPDATE tasks SET status = 'todo', version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'in_progress'
        `).run(timestamp, task.id);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return runFromRow(this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId));
  }

  failRun({ runId, error, nextRunAt }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const run = this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId);
      if (!run) throw waveError("RUN_NOT_FOUND", `Wave Run '${runId}' does not exist`);
      if (run.status !== "running") throw waveError("RUN_ALREADY_FINISHED", `Wave Run '${runId}' is ${run.status}`);
      this.database.prepare(`
        UPDATE wave_runs
        SET status = 'failed', error = ?, lease_owner = NULL, lease_expires_at = NULL, finished_at = ?
        WHERE id = ?
      `).run(String(error), timestamp, runId);
      this.database.prepare(`
        UPDATE task_waves
        SET status = 'ready', next_run_at = ?, failure_count = failure_count + 1,
          version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(nextRunAt ?? null, timestamp, run.wave_id);
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(run.wave_id);
      if (wave?.kind === "execution") {
        this.database.prepare(`
          UPDATE tasks SET status = 'todo', version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'in_progress'
        `).run(timestamp, wave.task_id);
      }
      this.database.exec("COMMIT");
    } catch (cause) {
      this.database.exec("ROLLBACK");
      throw cause;
    }
    return runFromRow(this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId));
  }

  pauseWave({ waveId, version }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
      if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      if (wave.version !== version) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
      if (wave.status !== "ready") throw waveError("WAVE_NOT_PAUSABLE", `Wave '${waveId}' is ${wave.status}`);
      const result = this.database.prepare(`
        UPDATE task_waves SET status = 'paused', version = version + 1, updated_at = ?
        WHERE id = ? AND version = ? AND status = 'ready'
      `).run(timestamp, waveId, version);
      if (result.changes !== 1) {
        const current = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
        if (!current) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
        if (current.version !== version) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
        if (current.status !== "ready") throw waveError("WAVE_NOT_PAUSABLE", `Wave '${waveId}' is ${current.status}`);
        throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' cannot be paused`);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getWave(waveId);
  }

  resumeWave({ waveId, version, nextRunAt }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
      if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      if (wave.version !== version) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
      if (!["paused", "blocked"].includes(wave.status)) throw waveError("WAVE_NOT_RESUMABLE", `Wave '${waveId}' is ${wave.status}`);
      const result = this.database.prepare(`
        UPDATE task_waves
        SET status = 'ready', next_run_at = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?
      `).run(nextRunAt ?? null, timestamp, waveId, version);
      if (result.changes !== 1) {
        const current = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
        if (!current) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
        if (current.version !== version) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
        throw waveError("WAVE_NOT_RESUMABLE", `Wave '${waveId}' is ${current.status}`);
      }
      this.database.prepare(`
        UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?
      `).run(timestamp, wave.task_id);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return this.getWave(waveId);
  }

  reviewRun({
    waveId, runId, waveVersion, taskVersion, approved, response, reason, actor,
    policy, ingressItems = [],
  }) {
    if (!Array.isArray(ingressItems)) throw new Error("ingressItems must be an array");
    const policyJson = policy === undefined ? null : json(normalizeWavePolicy(policy));
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
      if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      if (wave.version !== waveVersion) throw waveError("WAVE_VERSION_CONFLICT", `Wave '${waveId}' has changed`);
      const run = this.database.prepare("SELECT * FROM wave_runs WHERE id = ? AND wave_id = ?").get(runId, waveId);
      if (!run) throw waveError("RUN_NOT_FOUND", `Wave Run '${runId}' does not exist`);
      if (run.review_status !== "pending") throw waveError("WAVE_ALREADY_REVIEWED", `Wave Run '${runId}' was already reviewed`);
      const task = this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id);
      if (!task || task.version !== taskVersion) throw waveError("VERSION_CONFLICT", `Task '${wave.task_id}' has changed`);
      const outcome = resolveReviewOutcome({ decision: run.decision, approved, taskStatus: task.status });
      this.database.prepare(`
        UPDATE wave_runs
        SET review_status = ?, reviewed_at = ?, reviewed_by = ?, review_reason = ?
        WHERE id = ? AND review_status = 'pending'
      `).run(outcome.reviewStatus, timestamp, actor?.id ?? null, reason ?? null, runId);
      this.database.prepare(`
        UPDATE task_waves
        SET status = ?, policy_json = COALESCE(?, policy_json), version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(outcome.waveStatus, policyJson, timestamp, waveId);
      if (outcome.taskStatus) {
        const minimum = this.database.prepare(`
          SELECT MIN(sort_order) AS minimum FROM tasks
          WHERE project_id = ? AND status = ? AND archived_at IS NULL AND id != ?
        `).get(task.project_id, outcome.taskStatus, task.id).minimum;
        this.database.prepare(`
          UPDATE tasks
          SET status = ?, sort_order = ?, version = version + 1, updated_at = ?
          WHERE id = ? AND version = ?
        `).run(outcome.taskStatus, minimum === null ? 1000 : minimum - 1000, timestamp, task.id, taskVersion);
      } else if (
        wave.kind === "execution"
        && outcome.reviewStatus === "rejected"
        && task.status === "in_progress"
      ) {
        // 执行波的人工拒绝:任务回到 todo,允许重新推进执行。
        this.database.prepare(`
          UPDATE tasks SET status = 'todo', version = version + 1, updated_at = ?
          WHERE id = ? AND status = 'in_progress'
        `).run(timestamp, task.id);
      }
      const insertIngress = this.database.prepare(`
        INSERT INTO wave_ingress_items (
          id, wave_id, provider, external_id, dedupe_key, observed_at, title, body,
          source_url, tags_json, metadata_json, content_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(wave_id, provider, dedupe_key) DO NOTHING
      `);
      for (const item of ingressItems) {
        if (!item || typeof item !== "object") throw new Error("Ingress item must be an object");
        insertIngress.run(
          randomUUID(), waveId, item.provider, item.externalId ?? null, item.dedupeKey,
          item.observedAt, item.title, item.body ?? null, item.sourceUrl ?? null,
          json(item.tags ?? []), json(item.metadata ?? {}), item.contentHash, timestamp,
        );
      }
      this.database.prepare(`
        INSERT INTO task_activities (
          id, task_id, actor_type, actor_id, actor_name, actor_avatar_url, changes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        randomUUID(), task.id, actor?.type ?? "user", actor?.id ?? "local-user",
        actor?.name ?? "本地用户", actor?.avatarUrl ?? null,
        json([{
          field: "waveReview",
          before: null,
          after: {
            waveId,
            runId,
            decision: run.decision,
            approved,
            response: response ?? null,
            reason: reason ?? null,
          },
        }]),
        timestamp,
      );
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return {
      wave: this.getWave(waveId),
      run: runFromRow(this.database.prepare("SELECT * FROM wave_runs WHERE id = ?").get(runId)),
    };
  }

  listDueWaveIds(nowIso, limit) {
    const safeLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 20, 100));
    return this.database.prepare(`
      SELECT id FROM task_waves
      WHERE status = 'ready' AND next_run_at IS NOT NULL AND next_run_at <= ?
      ORDER BY next_run_at, id LIMIT ?
    `).all(nowIso, safeLimit).map((row) => row.id);
  }

  recoverInterruptedRuns(nowIso) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const runningWaves = this.database.prepare(`
        SELECT wave_id FROM wave_runs WHERE status = 'running'
      `).all().map((row) => row.wave_id);
      const result = this.database.prepare(`
        UPDATE wave_runs
        SET status = 'interrupted', error = COALESCE(error, 'Taskboard service restarted'),
          lease_owner = NULL, lease_expires_at = NULL, finished_at = COALESCE(finished_at, ?)
        WHERE status = 'running'
      `).run(nowIso);
      if (result.changes > 0) {
        this.database.prepare(`
          UPDATE task_waves
          SET status = 'ready', version = version + 1, updated_at = ?
          WHERE status = 'running'
            AND NOT EXISTS (
              SELECT 1 FROM wave_runs
              WHERE wave_runs.wave_id = task_waves.id AND wave_runs.status = 'running'
            )
        `).run(nowIso);
        if (runningWaves.length > 0) {
          const placeholders = runningWaves.map(() => "?").join(", ");
          this.database.prepare(`
            UPDATE tasks
            SET status = 'todo', version = version + 1, updated_at = ?
            WHERE status = 'in_progress'
              AND id IN (
                SELECT task_id FROM task_waves
                WHERE kind = 'execution' AND id IN (${placeholders})
              )
          `).run(nowIso, ...runningWaves);
        }
      }
      this.database.exec("COMMIT");
      return Number(result.changes);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  listPendingCoffeeDecisions() {
    return this.database.prepare(`
      SELECT a.*, w.task_id, w.version AS wave_version
      FROM wave_artifacts a
      JOIN task_waves w ON w.id = a.wave_id
      WHERE a.kind = 'coffee-decision'
        AND a.content_json LIKE '%"status":"pending_remote"%'
      ORDER BY a.created_at ASC
    `).all().map((row) => ({
      artifact: artifactFromRow(row),
      taskId: row.task_id,
      waveVersion: row.wave_version,
    }));
  }

  recordCoffeeDecision({
    waveId, runId, artifactId, decisionId, entityId, action,
    expectedVersion, actor,
  }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.database.prepare(`
        SELECT id FROM wave_artifacts WHERE wave_id = ? AND kind = 'coffee-decision'
          AND content_json LIKE ?
      `).all(waveId, `%${decisionId}%`).map((row) => row.id);
      if (existing.length > 0) {
        this.database.exec("COMMIT");
        return existing[0];
      }
      const artifactId2 = randomUUID();
      const content = {
        record: "coffee-decision",
        decisionId,
        entityId,
        action,
        expectedVersion,
        status: "pending_remote",
      };
      this.database.prepare(`
        INSERT INTO wave_artifacts (
          id, wave_id, run_id, kind, content_json, external_url, content_hash, created_at
        ) VALUES (?, ?, ?, 'coffee-decision', ?, NULL, ?, ?)
      `).run(
        artifactId2, waveId, runId, json(content),
        `sha256:${contentHashOf(content)}`, timestamp,
      );
      const task = this.database.prepare(`
        SELECT task_id FROM task_waves WHERE id = ?
      `).get(waveId);
      if (task) {
        this.database.prepare(`
          INSERT INTO task_activities (
            id, task_id, actor_type, actor_id, actor_name, actor_avatar_url, changes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomUUID(), task.task_id, actor?.type ?? "user", actor?.id ?? "local-user",
          actor?.name ?? "本地用户", actor?.avatarUrl ?? null,
          json([{
            field: "coffeeReview",
            before: null,
            after: {
              waveId, runId, artifactId, decisionId, entityId, action,
              status: "pending_remote",
            },
          }]),
          timestamp,
        );
      }
      this.database.exec("COMMIT");
      return artifactId2;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  resolveCoffeeDecision({ artifactId, status, remoteVersion, verified, targetEntityId, error }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const artifact = this.database.prepare(`
        SELECT * FROM wave_artifacts WHERE id = ? AND kind = 'coffee-decision'
      `).get(artifactId);
      if (!artifact) throw waveError("ARTIFACT_NOT_FOUND", `Coffee decision artifact '${artifactId}' does not exist`);
      const content = parsed(artifact.content_json);
      this.database.prepare(`
        UPDATE wave_artifacts
        SET content_json = ?, content_hash = ?, created_at = created_at
        WHERE id = ?
      `).run(
        json({
          ...content,
          status,
          ...(remoteVersion === undefined ? {} : { remoteVersion }),
          ...(verified === undefined ? {} : { verified }),
          ...(targetEntityId === undefined ? {} : { targetEntityId }),
          ...(error === undefined ? {} : { error }),
        }),
        `sha256:${contentHashOf({ ...content, status })}`,
        artifactId,
      );
      this.database.exec("COMMIT");
      return this.database.prepare("SELECT * FROM wave_artifacts WHERE id = ?").get(artifactId);
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  completeCoffeeWave({ waveId, taskVersion }) {
    const timestamp = now();
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const wave = this.database.prepare("SELECT * FROM task_waves WHERE id = ?").get(waveId);
      if (!wave) throw waveError("WAVE_NOT_FOUND", `Wave '${waveId}' does not exist`);
      const task = this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id);
      if (!task || task.version !== taskVersion) {
        throw waveError("VERSION_CONFLICT", `Task '${wave.task_id}' has changed`);
      }
      // 只统计最新 Run 的批次:旧 Run 的候选属于历史批次,不参与完成判定。
      const latestRun = this.database.prepare(`
        SELECT id FROM wave_runs WHERE wave_id = ? ORDER BY started_at DESC, id DESC LIMIT 1
      `).get(waveId);
      if (!latestRun) {
        this.database.exec("COMMIT");
        return { wave: this.getWave(waveId), task: this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id), completed: false };
      }
      const runId = latestRun.id;
      const candidates = this.database.prepare(`
        SELECT COUNT(*) AS count FROM wave_artifacts
        WHERE wave_id = ? AND run_id = ? AND kind = 'coffee-review-candidate'
      `).get(waveId, runId).count;
      const applied = this.database.prepare(`
        SELECT COUNT(*) AS count FROM wave_artifacts
        WHERE wave_id = ? AND run_id = ? AND kind = 'coffee-decision'
          AND content_json LIKE '%"status":"applied"%'
      `).get(waveId, runId).count;
      const decided = this.database.prepare(`
        SELECT COUNT(*) AS count FROM wave_artifacts
        WHERE wave_id = ? AND run_id = ? AND kind = 'coffee-decision'
      `).get(waveId, runId).count;
      if (decided < candidates) {
        this.database.exec("COMMIT");
        return { wave: this.getWave(waveId), task: this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id), completed: false };
      }
      if (applied < candidates) {
        // 批次已全部裁决但存在版本冲突:Wave 回 ready,允许重新推进获取新批次。
        this.database.prepare(`
          UPDATE task_waves SET status = 'ready', version = version + 1, updated_at = ?
          WHERE id = ?
        `).run(timestamp, waveId);
        this.database.exec("COMMIT");
        return { wave: this.getWave(waveId), task: this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id), completed: false };
      }
      this.database.prepare(`
        UPDATE task_waves SET status = 'completed', version = version + 1, updated_at = ?
        WHERE id = ?
      `).run(timestamp, waveId);
      this.database.prepare(`
        UPDATE tasks SET status = 'done', version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?
      `).run(timestamp, wave.task_id, taskVersion);
      this.database.exec("COMMIT");
      return {
        wave: this.getWave(waveId),
        task: this.database.prepare("SELECT * FROM tasks WHERE id = ?").get(wave.task_id),
        completed: true,
      };
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

function contentHashOf(content) {
  return createHash("sha256").update(stableJson(content)).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableJson(value[key])}`
    )).join(",")}}`;
  }
  return JSON.stringify(value);
}
