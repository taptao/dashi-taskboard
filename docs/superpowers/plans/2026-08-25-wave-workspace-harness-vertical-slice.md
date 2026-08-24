# Wave Workspace Harness Vertical Slice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver one real Project-scoped Stream that consumes real inputs, runs through a DeepSeek Harness plugin worker, materializes Sources → Signals → Insights → Ideas → Tasks, supports a human Gate, and lets the user inspect and compare two real Waves.

**Architecture:** Taskboard remains the sole owner of Stream, Wave, Artifact, Gate, and Task data. The existing Wave Engine is extended so one controller can belong to either a Task or a Stream; each successful Run is presented as one user-visible Wave. A headless DeepSeek Harness process receives run-scoped context and can interact only through six run-token-scoped Wave tools.

**Tech Stack:** Node.js 22+, SQLite, existing Taskboard HTTP/SSE server, React 19, TypeScript, DeepSeek Harness 0.1.1-rc.2 Cordis plugins and stdio JSON-RPC runtime.

**Spec:** `docs/superpowers/specs/2026-08-24-wave-workspace-product-design.md`

## Global Constraints

- Before implementation, create a feature branch from verified current `origin/main` in an isolated worktree; never implement on `main`.
- Before every edit, record the operation path: entry → action → component/API/data change → observable result.
- Implement only the Project-scoped vertical slice. Workspace aggregation, configurable stages, multiple templates, cloud scheduling, release packaging, and general plugin discovery remain out of scope.
- Fixed stage order is `sources → signals → insights → ideas → tasks`.
- Taskboard SQLite is the only business authority. Harness Session JSONL is diagnostic history, not product state.
- DeepSeek Harness may propose Artifacts and Links but may not approve a Gate or mutate a Task.
- A user-visible Wave is one business Run. Tool calls, database events, and ingestion batches do not increase its count.
- Existing Task-detail Waves must remain readable and operable; do not invent lineage for old records.
- Per the current repository rules, do not add speculative fallbacks or regression tests before user confirmation. Verify each task through its real API or browser path.
- Do not silently fall back from `deepseek-harness` to `deepseek-direct` when a Stage needs tools.
- Do not modify `/Users/tmw/github/deepseek-harness`; the product-owned plugin stays in `integrations/deepseek-harness/`.

## Delivery boundary and files

This plan delivers the first independently usable vertical slice. Later plans may add Workspace aggregation, templates, packaged Harness runtime discovery, and explicitly requested post-acceptance tests.

Server files:

- Modify `server/waves/domain.mjs`: Stream kind, staged Artifact kinds, `request_gate`, and `deepseek-harness`.
- Modify `server/waves/store.mjs`: Stream ownership, Artifact stage/state/title, links, Gates, and run candidates.
- Modify `server/waves/service.mjs`: Task-or-Stream execution context and atomic candidate promotion.
- Create `server/waves/streams.mjs`: Stream queries, Gate approval, and Task creation.
- Create `server/waves/harness-run-api.mjs`: run-token scope and six tool endpoints.
- Create `server/waves/executors/deepseek-harness.mjs`: headless subprocess and JSON-RPC lifecycle.
- Modify `server/app.mjs`: service wiring and HTTP routes.

Harness integration files:

- Create `integrations/deepseek-harness/worker.js`: six model tools.
- Create `integrations/deepseek-harness/worker.cordis.yml`: unattended restricted composition.
- Modify `integrations/deepseek-harness/package.json` and `README.md`.

Web files:

- Create `web/src/wave-workspace/types.ts`, `api.ts`, `WaveWorkspaceView.tsx`, `StageBoard.tsx`, `WaveTimeline.tsx`, `WaveInspector.tsx`, and `WaveWorkspaceView.css`.
- Modify `web/src/App.tsx`: add the Project `waves` view and open created Tasks in the existing detail.

Verification files:

- Create `scripts/verify-wave-workspace-path.mjs`: operator script for two real Waves.
- Modify `docs/overall-flow.md`: document only the verified path.

---

### Task 1: Isolate execution and prove the current path

**Files:**
- Read: `AGENTS.md`
- Read: `docs/superpowers/specs/2026-08-24-wave-workspace-product-design.md`
- Read: `server/waves/service.mjs`, `server/waves/store.mjs`, `integrations/deepseek-harness/index.js`, `web/src/waves/WavePanel.tsx`
- Change: none

**Interfaces:**
- Consumes: verified `origin/main` and the current Task-bound Wave runtime.
- Produces: isolated `codex/wave-workspace-harness` worktree and current/target path evidence.

- [ ] **Step 1: Inspect state**

```bash
git fetch origin
git status --short
git rev-parse origin/main
git worktree list
```

Expected: unrelated dirty files are identified and left untouched.

- [ ] **Step 2: Create the isolated worktree**

Use `superpowers:using-git-worktrees`; create `codex/wave-workspace-harness` from the verified `origin/main`.

- [ ] **Step 3: Prove the current operation**

Run the exact Taskboard runtime and perform:

```text
Task detail → WavePanel → POST /api/tasks/:taskId/waves
→ WaveService.createWave() → WaveStore.createWave()
→ task_waves row → WavePanel shows the Task-bound Wave
```

Record runtime URL, Task ID, Wave ID, API response, and visible result before editing.

- [ ] **Step 4: Record the target operation**

```text
Project → Waves tab → create Stream → POST /api/projects/:projectId/wave-streams
→ WaveStreamsService → wave_streams + stream-owned task_waves
→ add real input → run DeepSeek Harness → staged Artifacts + pending Gate
→ approve Idea → native Task → Tasks stage and existing Task detail
```

---

### Task 2: Add Project Streams and staged Artifact persistence

**Files:**
- Modify: `server/waves/domain.mjs`
- Modify: `server/waves/store.mjs`
- Create: `server/waves/streams.mjs`
- Modify: `server/app.mjs`

**Interfaces:**
- Produces:
  - `WaveStreamsService.createStream({ projectId, title, objective, actor })`
  - `listProjectStreams(projectId)`
  - `getStreamView(streamId, { waveRunId?, compareRunId? })`
  - `GET|POST /api/projects/:projectId/wave-streams`
  - `GET /api/wave-streams/:streamId/view`

- [ ] **Step 1: Extend shared domain values**

Add exact values:

```js
export const STREAM_STAGES = ["sources", "signals", "insights", "ideas", "tasks"];
// WAVE_KINDS: add "stream"
// WAVE_ARTIFACT_KINDS: add "signal", "insight", "idea", "task_reference"
// WAVE_DECISIONS: add "request_gate"
// executor types: add "deepseek-harness"
```

`resolveRunOutcome("request_gate", null, cadence)` returns:

```js
{ waveStatus: "waiting_review", reviewStatus: "pending", taskStatus: null }
```

Do not change existing Task decisions.

- [ ] **Step 2: Install the Stream, Link, and Gate schema**

Create:

```sql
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
```

When the installed `task_waves` SQL does not contain `stream_id`, rebuild it once inside the existing migration pattern to add nullable `stream_id`, allow nullable `task_id`, and enforce:

```sql
CHECK ((task_id IS NOT NULL) <> (stream_id IS NOT NULL))
```

Add a unique active-owner index for `stream_id`. Extend `wave_artifacts`:

```sql
stage TEXT CHECK (stage IS NULL OR stage IN ('sources','signals','insights','ideas','tasks')),
title TEXT,
state TEXT NOT NULL DEFAULT 'active'
  CHECK (state IN ('active','superseded','rejected','promoted'))
```

Existing Task Wave rows retain IDs, Task ownership, and `stage = NULL`.

- [ ] **Step 3: Add focused store methods**

```js
createStream({ projectId, title, objective, actor })
listProjectStreams(projectId)
getStream(streamId)
createStreamWave({ streamId, objective, cadence, policy, actor })
listStreamArtifacts(streamId)
listStreamRuns(streamId)
listArtifactLinksForRuns(runIds)
listStreamGates(streamId)
```

Creating a Stream also creates one active `kind: "stream"` controller using manual input and `executor.type: "deepseek-harness"`.

- [ ] **Step 4: Return one stable view payload**

```js
{
  stream,
  controller,
  stages: STREAM_STAGES.map(id => ({
    id, activeCount: 0, waveDelta: 0, artifacts: []
  })),
  waves: [],             // derived from wave_runs
  selectedWave: null,
  comparedWave: null,
  pendingGates: [],
}
```

One Run appears once in `waves`, regardless of its tool calls.

- [ ] **Step 5: Add routes**

```text
GET  /api/projects/:projectId/wave-streams
POST /api/projects/:projectId/wave-streams
GET  /api/wave-streams/:streamId/view?waveRunId=&compareRunId=
```

- [ ] **Step 6: Verify the direct path**

Create and read one Stream using `curl`. Expected: one Stream, one controller, five empty stages, zero Waves. Re-open an existing Task Wave detail to confirm the old direct path still works.

- [ ] **Step 7: Commit**

```bash
git add server/waves/domain.mjs server/waves/store.mjs server/waves/streams.mjs server/app.mjs
git commit -m "feat: add project wave streams"
```

---

### Task 3: Add run-scoped candidates and Gate-to-Task promotion

**Files:**
- Modify: `server/database.mjs`, `server/waves/store.mjs`, `server/waves/service.mjs`, `server/waves/streams.mjs`, `server/app.mjs`
- Create: `server/waves/harness-run-api.mjs`

**Interfaces:**
- Produces:
  - `HarnessRunApi.issue(runId, readableInputIds, readableArtifactIds)`
  - six internal run-tool routes
  - `WaveStreamsService.approveGate(streamId, gateId, input)`

- [ ] **Step 1: Add candidate staging tables**

```sql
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
```

- [ ] **Step 2: Implement short-lived Run Tokens**

The in-memory token scope is exactly:

```js
{ runId, streamId, readableInputIds, readableArtifactIds, expiresAt }
```

Revoke it when the Run finishes, fails, interrupts, or the server closes. This is required validation at the external Harness boundary, not a general permission system.

- [ ] **Step 3: Implement six tool operations**

```text
GET  /api/internal/wave-runs/:runId/context
GET  /api/internal/wave-runs/:runId/artifacts?q=&stage=
GET  /api/internal/wave-runs/:runId/sources/:inputId
POST /api/internal/wave-runs/:runId/candidates
POST /api/internal/wave-runs/:runId/links
POST /api/internal/wave-runs/:runId/finish
```

All require `Authorization: Bearer <run-token>`. Candidate input:

```json
{
  "clientKey": "idea-wave-workspace",
  "stage": "ideas",
  "kind": "idea",
  "title": "增加阶段产物工作台",
  "requiresGate": true,
  "content": {
    "summary": "让每波产物可见并可继续推进",
    "evidenceRefs": [],
    "uncertainties": []
  }
}
```

- [ ] **Step 4: Promote a completed candidate set atomically**

Add `WaveStore.finishStreamRun()`. In one transaction it:

1. validates the running Stream Run;
2. inserts all staged candidates into `wave_artifacts`;
3. resolves candidate keys and existing Artifact IDs into Links;
4. creates pending Gates for gated Ideas;
5. finishes with `request_gate`, `continue`, or `no_change`;
6. advances the input cursor;
7. clears candidate rows only after commit.

No Stage becomes visible before `wave_finish`.

- [ ] **Step 5: Approve an Idea into a native Task**

Extract the SQL body of `TaskboardDatabase.createTask()` into `createTaskRecord(input, { manageTransaction = true })`. The public method keeps `manageTransaction = true`; Gate approval calls it with `false` while holding its own transaction. `approveGate()` receives Stream version, final title, description, and actor; it creates a `todo` Task with priority `no_priority`, empty labels, the actor as creator and assignee, then marks the Idea `promoted`, creates a `task_reference` Artifact in `tasks`, adds `creates_task`, and marks the Gate approved.

- [ ] **Step 6: Add public Stream mutations**

```text
POST /api/wave-streams/:streamId/inputs
POST /api/wave-streams/:streamId/actions/run
POST /api/wave-streams/:streamId/gates/:gateId/approve
POST /api/wave-streams/:streamId/gates/:gateId/reject
```

The run route delegates to existing `WaveService.run()`; do not create a second scheduler.

- [ ] **Step 7: Verify without a model**

Manually submit Source, Signal, Insight, and gated Idea candidates through the tool routes, finish, approve, then read the Stream.

Expected:

```text
Sources 1 → Signals 1 → Insights 1 → Ideas 1 → Tasks 1
Gate approved; native Task visible and openable
```

- [ ] **Step 8: Commit**

```bash
git add server/database.mjs server/waves/store.mjs server/waves/service.mjs server/waves/streams.mjs server/waves/harness-run-api.mjs server/app.mjs
git commit -m "feat: promote stream artifacts through gates"
```

---

### Task 4: Turn the Harness integration into a headless Wave Worker

**Files:**
- Create: `integrations/deepseek-harness/worker.js`
- Create: `integrations/deepseek-harness/worker.cordis.yml`
- Create: `server/waves/executors/deepseek-harness.mjs`
- Modify: `integrations/deepseek-harness/package.json`, `README.md`, `server/app.mjs`

**Interfaces:**
- Consumes: run token and internal tool APIs.
- Produces: `DeepSeekHarnessExecutor.execute(input)`, `interrupt(runId)`, `close()`.

- [ ] **Step 1: Register six Harness tools**

`worker.js` exports `name`, `inject = ["tools"]`, and `apply(ctx)`. Register:

```text
wave_get_context
wave_search_artifacts
wave_read_source
wave_emit_artifact
wave_link_artifacts
wave_finish
```

Each calls `TASKBOARD_WAVE_RUN_URL` with `TASKBOARD_WAVE_RUN_TOKEN` and returns canonical JSON.

- [ ] **Step 2: Compose the restricted worker**

`worker.cordis.yml` contains only JSON-RPC server, DeepSeek LLM, agent spine with workspace context and skills disabled, Session persistence/checkpointing, the Wave worker, token meter, and compaction. It excludes bash, filesystem write/edit, terminal, subagent, todo, jobs, schedule, and approval UI.

- [ ] **Step 3: Export worker assets**

Add `./worker` export and include `worker.js` and `worker.cordis.yml` in package files without changing the existing Web Entry behavior.

- [ ] **Step 4: Implement the Taskboard JSON-RPC executor**

Constructor:

```js
new DeepSeekHarnessExecutor({
  harnessRoot,
  configPath,
  sessionRoot,
  callbackBaseUrl,
  apiKey,
  model,
  harnessRunApi,
})
```

For each Run:

1. issue a token;
2. start the real Harness JSON-RPC runtime from `DEEPSEEK_HARNESS_ROOT`;
3. initialize provider `deepseek-official`, model, and run Session ID;
4. prompt with objective, stage contract, and required `wave_finish`, but no raw source bodies;
5. consume events through `turn/end`;
6. read the canonical submitted finish result;
7. shut down and revoke token;
8. return decision and summary to `WaveService`.

`interrupt(runId)` terminates the owned child. `close()` terminates all children.

- [ ] **Step 5: Register only when configured**

Require the DeepSeek credential, `DEEPSEEK_HARNESS_ROOT`, and the Taskboard worker config. If any is absent, `WaveService.run()` returns `HARNESS_UNAVAILABLE` with “DeepSeek Harness Worker is not configured”; never silently use direct API.

- [ ] **Step 6: Prove the real Harness path**

```text
POST Stream run → WaveService claims Run
→ DeepSeekHarnessExecutor starts Worker
→ model calls Wave tools → wave_finish
→ Taskboard materializes Artifacts atomically
→ Stream view contains exactly one new user-visible Wave
```

Capture Run ID, Session path, observed tool names, Artifact counts, Gate ID, and HTTP result.

- [ ] **Step 7: Commit**

```bash
git add integrations/deepseek-harness server/waves/executors/deepseek-harness.mjs server/app.mjs
git commit -m "feat: run stream waves through deepseek harness"
```

---

### Task 5: Add the Project Wave Workspace UI

**Files:**
- Create: `web/src/wave-workspace/types.ts`, `api.ts`, `WaveWorkspaceView.tsx`, `StageBoard.tsx`, `WaveTimeline.tsx`, `WaveInspector.tsx`, `WaveWorkspaceView.css`
- Modify: `web/src/App.tsx`

**Interfaces:**
- Consumes: Stream routes from Tasks 2–4.
- Produces: `WaveWorkspaceView({ project, onOpenTask, onError })` and `BoardView = ... | "waves"`.

- [ ] **Step 1: Define exact client shapes**

```ts
export type StreamStageId = "sources" | "signals" | "insights" | "ideas" | "tasks";

export interface StreamArtifact {
  id: string;
  runId: string;
  stage: StreamStageId;
  kind: string;
  title: string;
  state: "active" | "superseded" | "rejected" | "promoted";
  content: Record<string, unknown>;
  createdAt: string;
}

export interface StreamWaveSnapshot {
  id: string;
  sequence: number;
  status: string;
  summary: string | null;
  startedAt: string;
  finishedAt: string | null;
  stageDeltas: Record<StreamStageId, number>;
}
```

Do not reuse the Task Wave `Wave` type for Stream Runs.

- [ ] **Step 2: Add focused API functions**

```ts
listProjectStreams(projectId, signal?)
createProjectStream(projectId, input)
getStreamView(streamId, { waveRunId?, compareRunId? }, signal?)
ingestStreamInput(streamId, input)
runStreamWave(streamId, version)
approveStreamGate(streamId, gateId, input)
rejectStreamGate(streamId, gateId, input)
```

Use existing `requestTaskboard`.

- [ ] **Step 3: Add the Project “波次 / Waves” tab**

Extend `BoardView` with `waves`, persist it using the existing Project view key, and render `WaveWorkspaceView`. Do not add another router.

- [ ] **Step 4: Build Stream empty/create/select states**

Empty state has one primary action “创建长期主题流”. The form asks only title and objective. The active state shows a compact selector plus “添加材料” and “运行一波”.

- [ ] **Step 5: Build five stable Stage columns**

Always render:

```text
来源 → 信号 → 洞察 → Idea → Task
```

Each header shows active total and selected-Wave delta. Cards show title, state, evidence count where available, and selected-Wave marker. Do not draw every Lineage edge by default.

- [ ] **Step 6: Build real Wave selection and comparison**

Render Runs as:

```text
当前状态 | Wave #12 · 20:14 | Wave #11 · 18:02
```

Selection sets `waveRunId`; “对比上一波” sets `compareRunId`. Never stack animated paths.

- [ ] **Step 7: Build Inspector and Gate action**

Prioritize why the Wave ran, input count, per-stage changes, created/rejected/promoted Artifacts, pending Gate, and next proposal. Approving asks for final Task title/description, refreshes the view, and offers “打开任务” through `onOpenTask`.

- [ ] **Step 8: Style hierarchy**

The horizontal Stage board is primary; Inspector is narrower and subordinate. Embedded narrow hosts use horizontal Stage scrolling.

- [ ] **Step 9: Verify in the real Taskboard-launched App**

```text
Project → 波次 → create/select Stream
→ add real material → run Harness Wave
→ staged Artifacts appear → approve Idea
→ Task appears → existing Task detail opens
```

Capture a screenshot with real IDs/data, not seeded Runs.

- [ ] **Step 10: Commit**

```bash
git add web/src/App.tsx web/src/wave-workspace
git commit -m "feat: add wave workspace stage board"
```

---

### Task 6: Demonstrate two real Waves and prepare review

**Files:**
- Create: `scripts/verify-wave-workspace-path.mjs`
- Modify: `docs/overall-flow.md`
- No new regression or mutation tests before user confirmation.

**Interfaces:**
- Consumes: complete server, Harness, and UI path.
- Produces: two real Run IDs, visual proof, exact head SHA, and an unmerged review-ready PR.

- [ ] **Step 1: Add the manual operator script**

Inputs are `TASKBOARD_URL` and `PROJECT_ID`. It creates one Stream, ingests first material, runs Wave #1 and waits, ingests second material, runs Wave #2 and waits, then prints Stream ID, Run IDs, stage totals/deltas, Gate IDs, and created Task ID. It never writes SQLite directly or inserts fake Runs.

- [ ] **Step 2: Execute two real Waves**

Use understandable Taskboard product material. Expected:

```text
Wave count = 2
Wave #1 and #2 have distinct Run IDs
Each is independently selectable
Wave #2 can reference active Artifacts from Wave #1
Stage totals and deltas agree
```

- [ ] **Step 3: Approve one real Idea in the UI**

Confirm the native Task appears and opens. Do not mark it `done`.

- [ ] **Step 4: Document the observed path**

Update `docs/overall-flow.md` with:

```text
Project Waves tab → Stream API → existing WaveService
→ DeepSeek Harness Worker → staged Artifact transaction
→ human Gate → native Task
```

Document the local Harness environment; do not claim packaged release support.

- [ ] **Step 5: Build and re-run the direct path**

```bash
npm run typecheck
npm run build:web
```

Then repeat the real browser path after the build. Build success does not replace operation proof.

- [ ] **Step 6: Commit**

```bash
git add scripts/verify-wave-workspace-path.mjs docs/overall-flow.md
git commit -m "docs: verify wave workspace harness path"
```

- [ ] **Step 7: Open the PR and record evidence**

Push the feature branch and record changed files, commits, exact head SHA, two Run IDs, Stream/Task IDs, API proof, screenshot, build results, CI state, and limitations: Project-only, local Harness checkout required, no release packaging.

- [ ] **Step 8: Complete risk-based review**

This is complex UI and execution work. The execution conversation submits PR URL and exact SHA to ChatGPT web Pro, waits for the complete correctness review, and fixes actionable blockers without adding speculative scope.

- [ ] **Step 9: Put the reviewed head into the injected App**

After verification and review, launch the reviewed head in the Taskboard-launched Codex App and ask the user to confirm the complete visual style and real two-Wave behavior. Do not merge before confirmation.

## Completion Boundary

This plan ends when the reviewed feature is available for user inspection with two real Waves and one real Gate-created Task. It does not authorize merge, release, marking a Task `done`, adding post-acceptance tests, or implementing deferred Workspace/global features.
