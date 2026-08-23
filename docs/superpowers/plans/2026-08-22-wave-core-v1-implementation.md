# Wave Core V1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在本地 Codex Taskboard 中交付可创建、推进、审阅和定时运行的 Research Wave 最小闭环，同时保持云端看板和无 Wave 任务的现有行为不变。

**Architecture:** Wave Core 作为 `server/waves/` 下的模块化单体进入本地服务，由纯领域规则、SQLite Store、应用 Service、两个最小 Executor 和单进程 Scheduler 组成。Taskboard 仍是唯一业务状态源；Codex 进程控制复用现有 AI Chat 基础设施，Wave 不复用聊天业务表。前端只在 `/api/meta` 声明 `capabilities.wave === true` 时加载 Wave UI。

**Tech Stack:** Node.js 22.5+、ES modules、`node:sqlite`、原生 Node HTTP/SSE、React 19、TypeScript 7、Vite 8、现有 `taskctl` JSON CLI。

**Spec:** `docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md`

## Global Constraints

- 仅实现设计文档 §14 的“阶段一：Wave 核心”；`codex-task` 执行闭环、外部 Provider、OpenClaw 导入与下线分别留给后续计划。
- Wave V1 仅在本地 SQLite 模式启用；不创建 D1 Wave 表，不向 Cloudflare Worker 添加 Wave 路由。
- 只新增四张业务表：`task_waves`、`wave_runs`、`wave_artifacts`、`wave_ingress_items`。
- 同一 Task 最多一个拥有调度权的 Wave；拥有调度权的状态为 `ready`、`running`、`waiting_review`、`blocked`、`paused`。
- `backlog → todo`、`in_review → done` 和外部不可逆动作不能由 Wave 自动越过；阶段一不实现自动发布或生产部署。
- Run 的执行输入、输出和 decision 终态后不可变；人工审批只填写一次独立 review 字段。
- 不添加微服务、消息队列、工作流 DSL、Connector SDK、独立 Decision 表或通用 Agent 框架。
- 阶段一把候选保留为可审阅的 `proposal` Artifact，不自动物化新的候选 Task；设计中的 `createdTaskId + related` 溯源规则随候选物化能力进入后续执行闭环计划。
- 遵循仓库 `AGENTS.md`：先证明并跑通真实用户路径，用户确认前不新增测试工程或推测性保护。可以更新被接口变更直接影响的现有断言，并运行现有检查。
- 保留当前工作树里与本计划无关的 `package.json`、`scripts/start-shared-codex-cdp.sh`、`test/codex-shared-launcher.test.mjs` 改动，不覆盖、不提交。

## Execution Preflight

- [ ] 获取并验证最新 `origin/main`，确认它是 `develop` 的祖先，且 `git diff --name-only origin/main..develop` 只包含本设计与本计划两份 `docs/superpowers/` 文档。然后使用 `superpowers:using-git-worktrees`，从这个“最新 main + 已批准文档”的干净 `develop` 提交创建独立工作树和 `feature/wave-core-v1` 分支；不要在当前脏工作树直接实现。若差异包含产品代码，停止并重新确定基线。
- [ ] 在实施任务或对应 Taskboard 议题中记录真实路径：`TaskDetail → 创建 Research Wave → POST /api/tasks/:taskId/waves → SQLite 四表与 Task.version → wave.* SSE → TaskCard/WavePanel 可见结果`。
- [ ] 读取本计划与设计文档；确认阶段二到四内容未进入实施范围。
- [ ] 记录执行工作树的绝对路径、分支名和基线 SHA，之后所有命令都在该工作树执行。

## File Map

### New backend modules

- `server/waves/domain.mjs`：枚举、状态转换、Gate 映射、policy/cadence 归一化；不访问数据库、环境变量或 Codex。
- `server/waves/store.mjs`：四表 schema、row mapping、租约、幂等输入、事务性审批、Task version 触碰和启动恢复。
- `server/waves/service.mjs`：create/ingest/run/pause/resume/approve/reject 用例；调用 Provider、Executor、Store 和事件回调。
- `server/waves/scheduler.mjs`：本地单进程到期扫描、一次补跑和关闭顺序。
- `server/waves/input-providers/manual.mjs`：把 API/CLI 输入归一化为 Ingress Item。
- `server/waves/executors/local.mjs`：零模型的 delta/no-change 与摘要聚合。
- `server/waves/executors/codex-research.mjs`：复用 `spawnCodexTurn` 和 `normalizeCodexEvent`，产生受约束的结构化结果。

### New frontend modules

- `web/src/waves/types.ts`：Wave、Run、Artifact、policy、API input 类型。
- `web/src/waves/api.ts`：Wave HTTP 客户端。
- `web/src/waves/WaveSummary.tsx`：任务卡紧凑状态。
- `web/src/waves/WavePanel.tsx`：任务详情中的创建、轨迹、立即推进、暂停、恢复和审批 UI。

### Existing files changed

- `server/database.mjs`：实例化 `WaveStore`，安装本地 schema，并给 Task 响应附加可选 `activeWave` 摘要。
- `server/app.mjs`：Wave request parser、HTTP 路由、SSE、capability、Service/Scheduler 生命周期。
- `server/ai-chat-process.mjs`：仅当 Wave Executor 缺少安全中断入口时，给现有返回值增加 `interrupt()`；不复制 spawn 实现。
- `cloud/src/index.mjs`：`/api/meta` 明确返回 `capabilities.wave: false`，不增加 Wave 路由。
- `cli/taskctl.mjs`：增加设计文档定义的 `taskctl wave ...` 命令。
- `shared/taskboard-automation.mjs`：旧 cron 在认领前检查 `task.activeWave?.ownsTask` 并跳过。
- `web/src/types.ts`：Taskboard capability 与 Task 的 `activeWave` 类型。
- `web/src/api.ts`：导出供 Wave API 复用的请求函数，不复制鉴权和 actor header 逻辑。
- `web/src/App.tsx`：保存 Wave capability、监听 `wave.*` SSE、给 TaskDetail 传入本机自动化默认值。
- `web/src/components/TaskCard.tsx`：渲染 `WaveSummary`。
- `web/src/components/TaskDetail.tsx`：挂载 `WavePanel`，把 `waveReview` 活动渲染为可读审计记录。
- `web/src/styles.css`：Wave 卡片摘要和详情区最小样式。
- `test/server.test.mjs`、`test/cloud-shared-worker.test.mjs`：只更新 `/api/meta` 既有精确断言。

---

### Task 1: Establish the Wave domain and SQLite source of truth

**Files:**
- Create: `server/waves/domain.mjs`
- Create: `server/waves/store.mjs`
- Modify: `server/database.mjs:1-25,417-424,1745-1799`

**Interfaces:**
- Produces: `WAVE_KINDS`, `WAVE_STATUSES`, `WAVE_OWNER_STATUSES`, `WAVE_RUN_STATUSES`, `WAVE_DECISIONS`, `WAVE_REVIEW_STATUSES`.
- Produces: `waveOwnsTask(status)`, `normalizeWavePolicy(value)`, `normalizeCadence(value)`, `resolveRunOutcome(decision, taskStatus)`, `resolveReviewOutcome({ decision, approved, taskStatus })`.
- Produces: `new WaveStore(databaseSync)`, exposed as `TaskboardDatabase.waves`.
- Produces Task summary shape: `{ id, kind, objective, status, ownsTask, nextRunAt, latestDecision, version }`.

- [ ] **Step 1: Define the closed domain contract**

Create `server/waves/domain.mjs` with the exact public vocabulary:

```js
export const WAVE_KINDS = ["research", "execution", "monitor"];
export const WAVE_STATUSES = [
  "draft", "ready", "running", "waiting_review",
  "blocked", "paused", "completed", "canceled",
];
export const WAVE_OWNER_STATUSES = [
  "ready", "running", "waiting_review", "blocked", "paused",
];
export const WAVE_RUN_STATUSES = [
  "queued", "running", "succeeded", "failed", "skipped", "interrupted",
];
export const WAVE_DECISIONS = [
  "continue", "wait_user", "promote_task",
  "review_task", "complete_wave", "no_change",
];
export const WAVE_REVIEW_STATUSES = [
  "not_required", "pending", "approved", "rejected",
];
```

`resolveRunOutcome()` must map `continue/no_change → ready`, `complete_wave → completed`, and `wait_user/promote_task/review_task → waiting_review + pending`. It must reject `promote_task` unless Task is `backlog`, and reject `review_task` unless Task is `in_progress`. `resolveReviewOutcome()` must map rejection to `ready` with no Task transition, approval of `wait_user` to `ready`, approval of `promote_task` to `todo + completed`, and approval of `review_task` to `in_review + completed`.

`normalizeCadence()` accepts only `{ type: "manual" }` or `{ type: "interval", intervalMinutes: 5|10|15|30|60 }`. `normalizeWavePolicy()` returns this versioned shape and rejects unknown keys:

```js
{
  version: 1,
  provider: { type: "manual" },
  executor: {
    type: "local" | "codex-research",
    model: string | null,
    reasoningEffort: string | null,
    sandbox: "read-only",
  },
  limits: {
    maxInputs: 20,       // accepted range 1..100
    maxRunsPerDay: 12,  // accepted range 1..100
    timeoutSeconds: 900 // accepted range 30..3600
  }
}
```

- [ ] **Step 2: Add the four-table local schema**

Create `WaveStore.install()` with these persisted responsibilities:

```sql
CREATE TABLE task_waves (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('research','execution','monitor')),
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
CREATE UNIQUE INDEX task_waves_one_owner
  ON task_waves(task_id)
  WHERE status IN ('ready','running','waiting_review','blocked','paused');

CREATE TABLE wave_runs (
  id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL CHECK (trigger IN ('manual','schedule','event','task_transition')),
  status TEXT NOT NULL CHECK (status IN (
    'queued','running','succeeded','failed','skipped','interrupted'
  )),
  decision TEXT CHECK (decision IS NULL OR decision IN (
    'continue','wait_user','promote_task','review_task','complete_wave','no_change'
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
CREATE UNIQUE INDEX wave_runs_one_running
  ON wave_runs(wave_id) WHERE status = 'running';

CREATE TABLE wave_artifacts (
  id TEXT PRIMARY KEY,
  wave_id TEXT NOT NULL REFERENCES task_waves(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES wave_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'source','evidence','digest','proposal','deliverable','policy_change'
  )),
  content_json TEXT NOT NULL,
  external_url TEXT,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX wave_artifacts_content_once
  ON wave_artifacts(wave_id, kind, content_hash);

CREATE TABLE wave_ingress_items (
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
```

Add indexes for `task_waves(next_run_at,status)`, `wave_runs(wave_id,started_at)`, `wave_artifacts(wave_id,created_at)` and `wave_ingress_items(wave_id,created_at)`.

- [ ] **Step 3: Implement Store reads and atomic writes**

Implement these exact Store methods:

```js
createWave({ taskId, kind, objective, status, cadence, policy, actor })
updateWave({ waveId, version, objective, cadence, policy })
getWave(id)
listTaskWaves(taskId)
listRuns(waveId)
listArtifacts(waveId)
ownerSummaries(taskIds)
ingest(waveId, items)
listPendingIngress(waveId, cursor, limit)
countRunsSince(waveId, sinceIso)
claimRun({ waveId, trigger, leaseOwner, leaseExpiresAt, resolvedConfig })
finishRun({ runId, decision, summary, artifacts, cursor, nextRunAt })
failRun({ runId, error, nextRunAt })
pauseWave({ waveId, version })
resumeWave({ waveId, version, nextRunAt })
reviewRun({ waveId, runId, waveVersion, taskVersion, approved, response, reason, actor })
listDueWaveIds(nowIso, limit)
recoverInterruptedRuns(nowIso)
```

`createWave`、`resumeWave` 和终止 owner Wave 的操作必须在同一事务中增加对应 Task `version`。`reviewRun` 必须在一个 `BEGIN IMMEDIATE` 中完成审批字段、Wave 状态、可选 Task 状态/排序/版本以及 `task_activities.changes = [{ field: "waveReview", ... }]`。

- [ ] **Step 4: Wire the Store into TaskboardDatabase**

Instantiate after the existing schema migration:

```js
this.waves = new WaveStore(this.database);
this.waves.install();
this.waves.recoverInterruptedRuns(new Date().toISOString());
```

In `listTasks()` and `getTask()`, attach `activeWave` only when `ownerSummaries()` returns an owner. Leave tasks without a Wave byte-for-byte compatible at the JSON property level by omitting `activeWave`.

- [ ] **Step 5: Probe the direct persistence path**

Run a temporary Node probe that constructs `TaskboardDatabase`, creates a backlog Task through the existing `database.createTask()` method, creates one Research Wave through `database.waves`, and verifies with thrown assertions that:

```text
task.activeWave.status === "ready"
task.version increased by 1
a second owner Wave for the same task raises a SQLite constraint conflict
reopening the database changes a running Run to interrupted and its Wave to ready
```

Use `mktemp -d` for the database directory and remove only that exact temporary directory after the probe.

- [ ] **Step 6: Run existing database smoke checks**

Run: `node --test test/ai-chat-database.test.mjs test/server.test.mjs`

Expected: existing database and server tests pass; no new test file is added in this task.

- [ ] **Step 7: Commit the persistence slice**

```bash
git add server/waves/domain.mjs server/waves/store.mjs server/database.mjs
git commit -m "feat: add wave domain persistence"
```

### Task 2: Implement manual ingestion, local execution, and human Gate use cases

**Files:**
- Create: `server/waves/input-providers/manual.mjs`
- Create: `server/waves/executors/local.mjs`
- Create: `server/waves/service.mjs`

**Interfaces:**
- Consumes: `WaveStore` and domain functions from Task 1.
- Produces: `new WaveService({ database, store, executors, emit, now, leaseOwner })`.
- Produces Service methods mirroring the HTTP actions: `createWave`, `updateWave`, `getWave`, `ingest`, `run`, `pause`, `resume`, `approve`, `reject`, `waitForRun`, `close`.

- [ ] **Step 1: Normalize manual input deterministically**

Implement `normalizeManualInput(value, { now })` so output always contains:

```js
{
  provider: "manual",
  externalId: value.externalId ?? null,
  dedupeKey: value.externalId ?? `sha256:${contentHash}`,
  observedAt: value.observedAt ?? now,
  title: value.title.trim(),
  body: value.body?.trim() || null,
  sourceUrl: value.sourceUrl ?? null,
  tags: [...new Set(value.tags ?? [])],
  metadata: value.metadata ?? {},
  contentHash: `sha256:${contentHash}`,
}
```

Reject empty title, invalid URL, more than 50 tags, body above 100,000 characters, and metadata that is not a plain JSON object.

- [ ] **Step 2: Implement the local Executor**

`executeLocal(input)` must return `no_change` with no Artifact when `input.items.length === 0`. Otherwise return one `digest` Artifact containing item count, titles, source URLs and content hashes, plus `decision: "wait_user"` and summary `已整理 N 条新增输入，等待确认下一步。`.

- [ ] **Step 3: Implement the WaveService lifecycle**

Use this executor contract:

```js
await executor.execute({
  runId,
  task,
  wave,
  items,
  previousArtifacts,
  resolvedConfig,
});
// => { decision, summary, artifacts, nextCursor }
```

`run()` must claim before invoking an Executor and return the persisted Run immediately; it must not await a long Codex turn. Store the background Promise in `completions: Map<runId, Promise>`, expose `waitForRun(runId)` for operational probes, and let `close()` interrupt/await active work. Duplicate dispatch returns the existing running Run without starting a second completion. Delta zero may finish synchronously; Executor failures are converted by the background completion to `failed` Run plus bounded `nextRunAt`. Emit `wave.run.updated` only after each Store commit.

Enforce policy limits at the Service boundary: consume at most `limits.maxInputs` items, refuse a new model Run after `limits.maxRunsPerDay` by writing a `skipped + no_change` Run, and cap Executor time at `limits.timeoutSeconds`. Failure backoff is `min(5 minutes × 2^(failureCount-1), 6 hours)`; a succeeded/skipped Run resets `failure_count` to zero. The saved cursor is the last consumed `(createdAt,id)` pair, so duplicate inputs do not advance it twice.

`createWave()` creates `ready` only after cadence/policy validation. `updateWave()` accepts only `draft` or `paused`; `pause()` accepts `ready`, while `resume()` accepts `paused` or `blocked` and returns to `ready` without changing the saved cursor.

- [ ] **Step 4: Implement one-time approval and rejection**

`approve()` and `reject()` call `resolveReviewOutcome()` before `store.reviewRun()`. A `wait_user` response is normalized and inserted as a manual Ingress Item. A policy proposal may only apply the exact `policyPatch` saved in the reviewed proposal Artifact. Any second decision returns a Service error with code `WAVE_ALREADY_REVIEWED`; stale Wave or Task versions return `WAVE_VERSION_CONFLICT` or `VERSION_CONFLICT`.

- [ ] **Step 5: Probe the application path without HTTP**

Use a temporary database and a captured `emit(type, payload)` callback. After `const run = service.run(...)`, call `await service.waitForRun(run.id)` before reading the terminal state, then demonstrate:

```text
manual ingest returns inserted=1
first local run becomes succeeded + waiting_review
the Run has one digest Artifact
duplicate ingest returns inserted=0
reject records review_status=rejected, leaves Task in backlog, and returns Wave to ready
```

- [ ] **Step 6: Commit the application slice**

```bash
git add server/waves/input-providers/manual.mjs server/waves/executors/local.mjs server/waves/service.mjs
git commit -m "feat: add wave application lifecycle"
```

### Task 3: Expose local Wave HTTP, capability, and SSE contracts

**Files:**
- Modify: `server/app.mjs:520-875,1300-1338,1554-1760,2172-2188,2550-3055,3084-3128`
- Modify: `cloud/src/index.mjs:2685-2760`
- Modify: `test/server.test.mjs:50-80`
- Modify: `test/cloud-shared-worker.test.mjs` existing `/api/meta` assertion

**Interfaces:**
- Consumes: `WaveService` from Task 2.
- Produces: all Wave endpoints from design §9.1 and SSE names `wave.created`, `wave.updated`, `wave.run.updated`, `wave.artifact.created`.
- Produces capability: `TaskboardMetadata.capabilities.wave: boolean`.

- [ ] **Step 1: Add strict request parsers**

Add parsers with exact allowed keys:

```text
create: kind, objective, cadence, policy
patch: version, objective, cadence, policy
run: version, trigger
pause/resume: version
approve: runId, version, taskVersion, response
reject: runId, version, reason
input: externalId, observedAt, title, body, sourceUrl, tags, metadata
```

Use existing `assertPlainObject`, `assertAllowedKeys`, `stringField` and integer/version parsing. Map Service errors to existing `ApiError` with status 404 for missing resources, 409 for ownership/version/review conflicts, and 400 for invalid transition or policy.

Treat every `/api/waves` and `/api/tasks/:taskId/waves` read or mutation as a local machine capability and call the existing loopback assertion before routing it. This prevents a LAN client from starting a local Codex process in V1.

- [ ] **Step 2: Instantiate Service with explicit dependencies**

Inside `createTaskboardServer()` construct:

```js
const waves = new WaveService({
  database,
  store: database.waves,
  executors: { local: executeLocal },
  emit: (type, payload) => events.emit(type, payload),
  now: options.now ?? (() => new Date()),
  leaseOwner: `taskboard:${process.pid}`,
});
```

Return `waves` from the server object for direct operational inspection. Call `await waves.close()` before `database.close()`.

- [ ] **Step 3: Add HTTP routes in the existing local server**

Implement the route list exactly as specified. Responses use these envelopes:

```text
GET task waves          -> { waves }
POST task waves         -> 201 { wave, task }
GET wave                -> { wave }
PATCH wave              -> { wave, task }
POST run                -> 202 { wave, run, task }
POST other action       -> 200 { wave, run?, task? }
GET runs                -> { runs }
GET artifacts           -> { artifacts }
POST inputs             -> 201 { inserted, items, wave }
```

Emit `wave.*` events with both `projectId` and `taskId`, so the existing EventHub can route refreshes without a Wave-specific SSE connection.

- [ ] **Step 4: Declare local/cloud capability without cloud routes**

Local `/api/meta` returns:

```js
capabilities: {
  localAiChat: isLoopbackAddress(request.socket.remoteAddress),
  wave: capabilityCloudConfig?.remoteUrl ? false : true,
}
```

Cloud Worker `/api/meta` returns `capabilities: { localAiChat: false, wave: false }`. Do not add D1 schema, revision triggers or `/api/waves` routes.

- [ ] **Step 5: Update only directly broken metadata assertions**

Change the existing exact `/api/meta` expectations to include `wave: true` locally and `wave: false` in cloud mode. Do not add a separate test suite in this task.

- [ ] **Step 6: Run the real HTTP path**

Start the server with a temporary `CODEX_TASKBOARD_DATA_DIR`, create a backlog Task through `/api/tasks`, create a local Research Wave, ingest one item, run it, query Runs/Artifacts, reject it, and confirm the Task remains backlog. Also request cloud metadata through the existing cloud harness and confirm Wave is false.

- [ ] **Step 7: Run existing server/cloud checks**

Run:

```bash
node --test test/server.test.mjs test/cloud-shared-worker.test.mjs
```

Expected: both existing suites pass with the updated metadata contract.

- [ ] **Step 8: Commit the transport slice**

```bash
git add server/app.mjs cloud/src/index.mjs test/server.test.mjs test/cloud-shared-worker.test.mjs
git commit -m "feat: expose local wave api"
```

### Task 4: Add the taskctl Wave control surface

**Files:**
- Modify: `cli/taskctl.mjs:1-340,900-1030`

**Interfaces:**
- Consumes: Wave HTTP envelopes from Task 3.
- Produces: all CLI commands listed in design §9.2 with existing JSON output and `schemaVersion`.

- [ ] **Step 1: Extend command and option whitelists**

Register:

```text
wave list --task ID
wave create --task ID --kind research --objective TEXT [--cadence-file FILE] [--policy-file FILE]
wave get WAVE_ID
wave run WAVE_ID --if-version VERSION
wave pause WAVE_ID --if-version VERSION
wave resume WAVE_ID --if-version VERSION
wave approve WAVE_ID --run RUN_ID --if-version VERSION [--if-task-version VERSION] [--response TEXT]
wave reject WAVE_ID --run RUN_ID --if-version VERSION --reason TEXT
wave artifact list WAVE_ID
wave ingest WAVE_ID --file INPUT.json
```

Keep `parseArgs()` unchanged: `wave artifact list WAVE_ID` is represented by command `wave artifact` with operands `list`, `WAVE_ID`.

- [ ] **Step 2: Implement JSON-file reads using injected dependencies**

Reuse `overrides.readFile ?? readFile` and `resolveInputPath()`. `wave ingest --file` accepts either one object or an array and issues one POST per item in input order, returning `{ inserted, items }`. Reject non-JSON, empty arrays, or more than 100 items with `INVALID_INPUT_FILE`.

- [ ] **Step 3: Map commands to exact endpoints**

Use `encodeURIComponent` for every Task/Wave/Run identifier. `approve` includes `taskVersion` only when `--if-task-version` is present; the server remains responsible for deciding whether that field is required for the Run decision.

- [ ] **Step 4: Probe CLI requests without a live service**

Call exported `main()` with an injected `fetch` and captured streams for create, ingest, run, approve and artifact list. Inspect captured URL, method and JSON body, and ensure a missing `--if-version` produces the existing structured CLI error format.

- [ ] **Step 5: Run existing CLI checks**

Run: `node --test test/cli.test.mjs`

Expected: all existing CLI tests pass; no new CLI test file is added before user confirmation.

- [ ] **Step 6: Commit the CLI slice**

```bash
git add cli/taskctl.mjs
git commit -m "feat: add taskctl wave commands"
```

### Task 5: Reuse the Codex runner for codex-research

**Files:**
- Create: `server/waves/executors/codex-research.mjs`
- Modify: `server/waves/service.mjs`
- Modify: `server/app.mjs`
- Modify: `server/ai-chat-process.mjs:338-476` only if an interrupt callback cannot be built from the existing child handle

**Interfaces:**
- Consumes: `buildCodexArgs`, `normalizeCodexEvent`, `spawnCodexTurn`, resolved Codex executable/environment, Task project/workspace and Wave policy.
- Produces: `new CodexResearchExecutor({ executable, env, skillPath, signalProcessTree })` with `execute(input)`, `interrupt(runId)`, `close()`.

- [ ] **Step 1: Define the server-owned Codex output contract**

The prompt must require the last assistant message to be one JSON object with no Markdown fence:

```json
{
  "decision": "continue|wait_user|promote_task|complete_wave|no_change",
  "summary": "human-readable conclusion",
  "artifacts": [
    {
      "kind": "evidence|digest|proposal|deliverable|policy_change",
      "content": {},
      "externalUrl": null
    }
  ]
}
```

For Research Wave V1, reject `review_task`. The server recalculates each Artifact content hash and validates decision through `resolveRunOutcome()`; Codex cannot provide IDs, Task status, review status, lease data or next-run timestamps.

- [ ] **Step 2: Build an ephemeral read-only Codex turn**

Construct the existing runner input with Task project/workspace, policy model and reasoning effort, `sandbox: "read-only"`, and no resumable chat thread. Use `spawnCodexTurn()` once per Wave Run and capture the last normalized completed `agent_message` plus `turn.completed` usage. Do not write `ai_chat_*` tables.

- [ ] **Step 3: Add bounded process ownership**

Track active children in `Map<runId, child>`. `interrupt(runId)` sends `SIGTERM`, waits the same grace period as `AiChatService`, then sends `SIGKILL` through `signalProcessTree`. `close()` interrupts all active runs and awaits their completions. If adding `interrupt()` to the return value of `spawnCodexTurn` is the smallest safe reuse, preserve `{ child, completion }` and append the new function without changing AI Chat callers.

- [ ] **Step 4: Wire codex-research into WaveService**

Register `{ local, "codex-research": codexResearch }`. Resolve the effective model/reasoning/limits from `wave.policy` at claim time and persist that snapshot in `wave_runs.resolved_config_json`. Timeout, malformed JSON, disallowed decision, non-zero exit and missing `turn.completed` all finish the Run as `failed` with a bounded public error.

- [ ] **Step 5: Prove reuse with a fake Codex executable**

Use a temporary executable fixture that emits valid Codex JSONL events, including one JSON assistant result and `turn.completed`. Start a real `codex-research` Wave through `WaveService`, confirm dispatch returns while status is `running`, then `await service.waitForRun(run.id)` and inspect SQLite for one succeeded Run and its Artifact. Run a malformed-output fixture the same way and inspect one failed Run while `/health` remains available.

- [ ] **Step 6: Run existing AI runner checks**

Run: `node --test test/ai-chat-runner.test.mjs test/ai-chat-server.test.mjs`

Expected: existing AI Chat process and server behavior remains passing.

- [ ] **Step 7: Commit the Codex Executor**

```bash
git add server/waves/executors/codex-research.mjs server/waves/service.mjs server/app.mjs server/ai-chat-process.mjs
git commit -m "feat: add codex research executor"
```

If `server/ai-chat-process.mjs` is unchanged, omit it from `git add`.

### Task 6: Add the single-owner scheduler and restart recovery

**Files:**
- Create: `server/waves/scheduler.mjs`
- Modify: `server/app.mjs:3084-3128`
- Modify: `server/waves/service.mjs`

**Interfaces:**
- Consumes: non-blocking `WaveService.run(waveId, { trigger: "schedule" })` and `WaveStore.listDueWaveIds()`.
- Produces: `new WaveScheduler({ service, intervalMs, batchSize, now, setInterval, clearInterval, onError })` with `start()`, `tick()`, `stop()`.

- [ ] **Step 1: Implement a non-overlapping scheduler loop**

Use defaults `intervalMs = 30_000`, `batchSize = 10`. `tick()` returns immediately when another tick is active, reads due IDs once, and dispatches each ID at most once in that tick. `service.run()` records claimed Run failures itself; a pre-claim conflict is reported through `onError(error, waveId)` and does not stop later IDs.

- [ ] **Step 2: Make restart semantics explicit in code**

`WaveStore.recoverInterruptedRuns()` from Task 1 runs once during database construction. Scheduler `start()` performs one immediate `tick()`; `finishRun()` computes the next interval from current time rather than replaying every missed interval. This is the only catch-up path.

- [ ] **Step 3: Bind scheduler lifecycle to server lifecycle**

Create the Scheduler in `createTaskboardServer()`. Call `scheduler.start()` only after HTTP listen succeeds. In `close()`, call `scheduler.stop()`, then `waves.close()`, then existing AI/project-summary close operations, then close the database. Expose `scheduler` on the returned server object for operational inspection.

- [ ] **Step 4: Probe timing with injected clock functions**

Instantiate the Scheduler with injected `now`, `setInterval` and `clearInterval`. Advance a manual clock across one due time and call `tick()` twice concurrently; inspect that exactly one Run is created. Simulate three missed intervals and inspect that restart produces one immediate Run, not three.

- [ ] **Step 5: Run existing server shutdown checks**

Run: `node --test test/server.test.mjs test/taskboard-supervisor.test.mjs`

Expected: HTTP shutdown and supervisor behavior remain passing.

- [ ] **Step 6: Commit the scheduler**

```bash
git add server/waves/scheduler.mjs server/waves/service.mjs server/app.mjs
git commit -m "feat: schedule local wave runs"
```

### Task 7: Prevent legacy Codex cron from competing with Wave

**Files:**
- Modify: `shared/taskboard-automation.mjs:93-150`

**Interfaces:**
- Consumes: optional Task JSON property `activeWave.ownsTask` from Task 1.
- Produces: old automation behavior that selects only `todo` Tasks with no scheduling owner.

- [ ] **Step 1: Add the ownership rule to both local and remote prompts**

Insert one common instruction immediately after the initial `issue list` instruction:

```text
若 todo 的 activeWave.ownsTask 严格等于 true，说明该任务由 Wave Scheduler 拥有：跳过它，不认领、不发送会话、不修改状态。选定其他任务后再次 issue get；若 activeWave.ownsTask 已变为 true，立即结束本轮。
```

Do not change the no-todo pause rule: a project containing only Wave-owned todo items still has todo, so the legacy automation ends the current run without pausing itself.

- [ ] **Step 2: Verify generated prompts directly**

Use `buildTaskboardAutomationPrompt()` for one local and one remote request and assert in a one-off Node probe that both contain the ownership rule before their claim/move instructions.

- [ ] **Step 3: Run existing automation checks**

Run: `node --test test/taskboard-automation.test.mjs`

Expected: current automation contracts pass without changing Task selection outside the new Wave ownership condition.

- [ ] **Step 4: Commit the compatibility rule**

```bash
git add shared/taskboard-automation.mjs
git commit -m "fix: keep legacy automation off wave tasks"
```

### Task 8: Add capability-gated Wave UI to cards and task details

**Files:**
- Create: `web/src/waves/types.ts`
- Create: `web/src/waves/api.ts`
- Create: `web/src/waves/WaveSummary.tsx`
- Create: `web/src/waves/WavePanel.tsx`
- Modify: `web/src/types.ts:40-55,402-438`
- Modify: `web/src/api.ts:51-100`
- Modify: `web/src/App.tsx:371-387,567-680,1740-1770` and TaskDetail render props
- Modify: `web/src/components/TaskCard.tsx:386-700`
- Modify: `web/src/components/TaskDetail.tsx:103-135,364-920`
- Modify: `web/src/styles.css`

**Interfaces:**
- Consumes: Task `activeWave`, Wave HTTP API and `capabilities.wave`.
- Produces: Task card summary and complete stage-one detail controls.
- Produces TaskDetail props: `waveAvailable: boolean`, `waveDefaults: { model: string; reasoningEffort: string }`, and `onRefreshTask(): Promise<void>`.

- [ ] **Step 1: Define frontend transport types**

Define exact unions matching the server and these main interfaces:

```ts
export interface WaveSummary {
  id: string;
  kind: "research" | "execution" | "monitor";
  objective: string;
  status: WaveStatus;
  ownsTask: boolean;
  nextRunAt: string | null;
  latestDecision: WaveDecision | null;
  version: number;
}

export interface Wave extends WaveSummary {
  taskId: string;
  cadence: WaveCadence;
  policy: WavePolicy;
  failureCount: number;
  createdAt: string;
  updatedAt: string;
}
```

Add `wave: boolean` to `TaskboardCapabilities` and `activeWave?: WaveSummary | null` to `Task` so existing cloud Task JSON remains compatible.

- [ ] **Step 2: Reuse the existing HTTP request layer**

Rename/export the current generic `request<T>()` as `requestTaskboard<T>()` without changing headers, actor attribution, error parsing or callers. Implement `web/src/waves/api.ts` functions for list/create/get/run/pause/resume/approve/reject/ingest/listRuns/listArtifacts using that export.

- [ ] **Step 3: Render the compact card summary**

`WaveSummary` displays:

```text
running          -> Wave · 研究中
waiting_review   -> Wave · 待决策
paused           -> Wave · 已暂停
blocked          -> Wave · 已阻塞
ready + next time -> Wave · 待推进 · <relative time>
```

Render it in `TaskCard` only when `task.activeWave` is present. Do not add a new board column.

- [ ] **Step 4: Implement the task-detail WavePanel**

When no Wave exists, show one compact form with objective, `local`/`codex-research`, cadence manual/interval, model and reasoning defaults, then “创建研究 Wave”. When a Wave exists, fetch and render status, next run, Runs, Artifacts and these valid actions:

```text
ready          -> 立即推进, 暂停
running        -> disabled 运行中
waiting_review -> 批准, 拒绝
paused         -> 恢复
blocked        -> 恢复
completed      -> read-only history
```

Approval sends Task `version` only for `promote_task`/`review_task`. Rejection requires a non-empty reason. After every mutation, replace local Wave data with the response and refresh the Task through the existing App callback.

- [ ] **Step 5: Gate the entire UI by metadata**

In `App.tsx`, derive `waveAvailable = taskboardMetadata?.capabilities?.wave === true`, include it in metadata equality checks, and pass it to `TaskDetail`. Pass the selected device-local project automation model/reasoning as `waveDefaults`, with `DEFAULT_AUTOMATION_OPTIONS` as fallback, plus an `onRefreshTask` callback that refreshes the selected Task scope. Do not mount `WavePanel` when false. Add `wave.created`, `wave.updated`, `wave.run.updated`, `wave.artifact.created` to `EVENT_NAMES`; treat each as a Task refresh event.

- [ ] **Step 6: Render Wave review audit entries**

In the existing activity formatter, recognize `field === "waveReview"` and render actor, approved/rejected state, Run id and reason/response. Unknown activity fields retain their current fallback behavior.

- [ ] **Step 7: Add minimal styles consistent with TaskDetail**

Use existing spacing, border, button and muted-text variables. The Wave area is one section inside TaskDetail; no modal, separate route, dashboard or Artifact manager is introduced.

- [ ] **Step 8: Run compile/build verification**

Run:

```bash
npm run typecheck
npm run build:web
```

Expected: TypeScript and Vite complete with exit code 0.

- [ ] **Step 9: Commit the UI slice**

```bash
git add web/src/waves web/src/types.ts web/src/api.ts web/src/App.tsx web/src/components/TaskCard.tsx web/src/components/TaskDetail.tsx web/src/styles.css
git commit -m "feat: show wave progress in taskboard"
```

### Task 9: Verify the complete stage-one user path and request acceptance

**Files:**
- No product file changes expected.
- Update implementation Taskboard issue/comment only if one exists for this work.

**Interfaces:**
- Consumes: completed Tasks 1-8.
- Produces: direct-path evidence, exact SHA, limitation list and user UI confirmation request.

- [ ] **Step 1: Run repository checks once on the complete branch**

Run:

```bash
npm run typecheck
npm run build:web
npm test
```

Report exact pass/fail counts and do not describe the stage as passing if any command exits non-zero.

- [ ] **Step 2: Start a disposable local Taskboard instance**

Use a new `mktemp -d` data directory and a free loopback port. Keep the process in a supervised terminal session for the whole verification. Confirm `/health` and `/api/meta`; metadata must contain `wave: true`.

- [ ] **Step 3: Demonstrate the real local Executor path in the UI**

In the real browser/App surface:

1. Create a backlog Task.
2. Open TaskDetail and create a manual/local Research Wave.
3. Ingest one manual input through `taskctl wave ingest`.
4. Click “立即推进”.
5. Observe TaskCard “待决策”, one succeeded Run and one digest Artifact without reloading the page.
6. Reject with a reason; observe Task remains backlog and Wave returns ready.
7. Trigger again with no new input; observe `no_change`, no Codex process and no new comment.

- [ ] **Step 4: Demonstrate the Codex and scheduler paths**

Create a second backlog Task, then create its Research Wave using `codex-research` and a short interval policy. Ingest one input, run it, and observe a structured Artifact. Restart the service while a controlled fake Codex Run is active; inspect that the Run becomes interrupted and the Wave returns ready. Advance to an overdue schedule and observe one catch-up Run only.

- [ ] **Step 5: Demonstrate compatibility boundaries**

Show that:

```text
a todo with activeWave.ownsTask=true is skipped by the generated legacy automation prompt
a todo without activeWave remains eligible
cloud /api/meta reports wave=false
the cloud UI contains no Wave controls
```

Then use a controlled `promote_task` Research result on a third backlog Task: approve it, observe Task `todo`, Wave `completed` and no owner summary, let the existing Codex automation claim it, and observe the unchanged legacy path stop at `in_review`. This proves the phase-one handoff while the unified `codex-task` Executor remains phase two.

- [ ] **Step 6: Capture the implementation handoff**

Record changed files, branch, exact HEAD SHA, commits, command results, live UI evidence, review-complexity decision and remaining limitations. Stage-one limitations must explicitly list: no `codex-task`, no automatic candidate Task materialization, no file/RSS/web Provider, no cloud Wave, no OpenClaw import or shutdown action.

- [ ] **Step 7: Request the required UI confirmation**

Because this adds a new TaskDetail section and card information hierarchy, present the complete verified UI to the user and ask for final visual/interaction confirmation. Do not merge, release, mark a Task `done`, add a new regression suite, or expand into phase two before that confirmation and separate authorization.

## Acceptance Mapping

| Design acceptance criterion | Implemented by | Verified in |
| --- | --- | --- |
| Create Research Wave | Tasks 1-3, 8 | Task 9 Step 3 |
| Unique Run and duplicate protection | Tasks 1-2 | Task 9 Steps 3-4 |
| Consume Ingress and produce Artifact | Tasks 1-2, 5 | Task 9 Steps 3-4 |
| Delta zero avoids Codex/comments | Task 2 | Task 9 Step 3 |
| Human Gate protects backlog → todo | Tasks 1-3, 8 | Task 9 Step 3 |
| Approved research reaches the existing execution chain and in_review | Tasks 1-3, 7 | Task 9 Step 5 |
| Task detail shows inputs/results/errors/next step | Task 8 | Task 9 Step 3 |
| Pause/resume preserves cursor | Tasks 1-3, 8 | Task 9 Step 3 |
| Provider/model failure does not stop HTTP | Tasks 2, 5 | Task 9 Step 4 |
| No-Wave tasks remain unchanged | Tasks 1, 7 | Task 9 Step 5 |
| Cloud hides Wave | Tasks 3, 8 | Task 9 Step 5 |
| Restart recovery and one catch-up | Tasks 1, 6 | Task 9 Step 4 |
| One-time approve/reject | Tasks 1-3, 8 | Task 9 Step 3 |

设计 §14 阶段二仍负责把这条兼容交接统一为 `codex-task` Executor；阶段一通过旧自动化证明业务闭环，但不把兼容实现误称为最终调度架构。
