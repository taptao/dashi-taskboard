# Coffee Catalog × Wave Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有 Coffee Catalog 从 OpenClaw 运行目录安全迁出，并让 Taskboard Wave 使用五条真实咖啡档案完成候选分析、人工审核和幂等回写闭环。

**Architecture:** 复用现有 `coffee-catalog-service`、Harbor Core、SQLite 和咖啡素材，建立独立本地工作区 `/Users/tmw/study/coffee-catalog`；Coffee Catalog 继续拥有咖啡主数据和审核事务。Taskboard 通过静态 Coffee Extension 调用本机 HTTP API，Codex 只生成结构化建议，人的决定成功回写后任务才结束。

**Tech Stack:** Python 3.12、FastAPI/Harbor Core、SQLite、pytest、ruff、pyright、Node.js ES modules、React/TypeScript、现有 Wave Core HTTP/SSE。

**Spec:** `docs/superpowers/specs/2026-08-22-coffee-catalog-wave-integration-design.md`

## Global Constraints

- 本计划在 `docs/superpowers/plans/2026-08-22-wave-core-v1-implementation.md` 已完成并通过用户确认后执行。
- Coffee Catalog 主数据不进入 Taskboard SQLite；Taskboard 不直接打开咖啡数据库。
- 复用现有 `bean_entities`、`bean_listings`、原始素材、字典和 Harbor 服务，不重新建模或重新抓取已有数据。
- `transparency_score` 只用于排序和提示；只有人工决定能设置 `is_verified = true`。
- 首批固定为 5 条：2 条结构完整、2 条疑似重复、1 条明显异常。
- Coffee Catalog 决定接口使用 `decisionId + expectedVersion`；相同决定重试不重复执行，版本冲突不覆盖新数据。
- 服务只监听 `127.0.0.1`；鉴权、公网部署和多租户不进入本阶段。
- 不建设插件市场、动态加载、消息队列、工作流 DSL 或 Connector SDK。
- 迁移源 `/Users/tmw/.openclaw/workspace` 当前是脏工作树：`coffee-catalog-service` 整体未跟踪，`coffee_knowledge` 有本地改动。迁移必须复制并核对当前文件状态，不能用 `git archive HEAD`、checkout 或 reset 还原旧版本。
- 迁移只复制；不删除、不移动、不改写 OpenClaw 源目录。
- Coffee Catalog Python 代码遵循源工作区 `AGENTS.md`：`ruff format`、`ruff check`、`pyright --strict`、现有 pytest 全部通过。
- Taskboard 代码遵循本仓库 `AGENTS.md`：先证明真实路径和最小实现；用户确认 UI 前不主动增加 Taskboard 新测试或推测性保护。
- 保留 dashi-taskboard 当前无关改动：`package.json`、`scripts/start-shared-codex-cdp.sh`、`test/codex-shared-launcher.test.mjs`。

## Execution Preflight

- [ ] **Step 1: Verify the Wave Core prerequisite**

在独立 Taskboard 工作树运行 `git log --oneline -- server/waves web/src/waves`，并通过真实界面验证：`TaskDetail → 创建 Wave → POST /api/tasks/:taskId/waves → Run/Artifact → 人工 review → 可见结果`。若 Wave Core 尚未被用户确认，停止本计划。

- [ ] **Step 2: Create isolated workspaces without touching dirty sources**

使用 `superpowers:using-git-worktrees` 为 dashi-taskboard 创建 `feature/coffee-wave-extension` 工作树。Coffee Catalog 新工作区固定为 `/Users/tmw/study/coffee-catalog`；若该路径已存在，先只读盘点并停止，不覆盖。

- [ ] **Step 3: Record real paths in the Taskboard issue**

记录：`Wave run → CoffeeSourceAdapter → GET /v1/review-candidates → coffee-review Artifact → CoffeeReviewArtifact UI → 用户动作 → POST Coffee decision API → bean_entities/bean_review_decisions → Task done + public API result`。

## File Map

### Standalone Coffee Catalog workspace

- `/Users/tmw/study/coffee-catalog/service/`：从当前未跟踪的 `coffee-catalog-service` 复制并独立版本化。
- `/Users/tmw/study/coffee-catalog/packages/harbor-core/`：复制当前 420 KB Harbor Core 必要包，移除对 `.openclaw/workspace/HarborPlatformKit` 的运行时路径依赖。
- `/Users/tmw/study/coffee-catalog/packages/harbor-testing/`：保留现有契约/集成测试依赖。
- `/Users/tmw/study/coffee-catalog/catalog-data/coffee_knowledge.db`：Coffee Catalog 独立数据库副本。
- `/Users/tmw/study/coffee-catalog/catalog-data/dicts/`：枚举字典副本。
- `/Users/tmw/study/coffee-catalog/catalog-data/knowledge/`：知识条目副本。
- `/Users/tmw/study/coffee-catalog/catalog-data/raw/`：原始证据副本。
- `/Users/tmw/study/coffee-catalog/MIGRATION_MANIFEST.md`：源路径、文件数、数据库 SHA-256、表行数和复制时间。
- `/Users/tmw/study/coffee-catalog/pyproject.toml`：本地 workspace 包与检查配置。
- `/Users/tmw/study/coffee-catalog/service/app/repositories/review_repository.py`：候选、证据、决定和事务写入。
- `/Users/tmw/study/coffee-catalog/service/app/usecases/review_candidates.py`：固定混合批次用例。
- `/Users/tmw/study/coffee-catalog/service/app/usecases/review_decision.py`：五类人工决定用例。
- `/Users/tmw/study/coffee-catalog/service/app/resources/review.py`：审核 HTTP resources。
- `/Users/tmw/study/coffee-catalog/service/app/schemas/review.py`：请求/响应类型。
- `/Users/tmw/study/coffee-catalog/service/contracts/http/review-*.yaml`：审核 API 契约。
- `/Users/tmw/study/coffee-catalog/service/scripts/migrate_review_schema.py`：仅作用于独立数据库副本的可重复 schema 迁移。
- `/Users/tmw/study/coffee-catalog/service/tests/unit/test_review_usecases.py`：候选和决定用例。
- `/Users/tmw/study/coffee-catalog/service/tests/integration/test_review_resources.py`：真实 SQLite 副本结构上的 HTTP/事务验证。

### dashi-taskboard Coffee extension

- `server/waves/extensions/registry.mjs`：静态扩展注册和查找。
- `server/waves/extensions/coffee-catalog.mjs`：Coffee Catalog HTTP Adapter 与健康检查。
- `server/waves/executors/coffee-review.mjs`：把候选与证据交给 Codex 并约束 JSON 输出。
- `server/waves/coffee-review-service.mjs`：创建审核 Artifact、提交领域决定、成功后映射 Task 状态。
- `server/app.mjs`：读取本机 Coffee 配置并注册扩展；增加 Coffee review action 路由。
- `web/src/waves/CoffeeReviewArtifact.tsx`：咖啡审核材料和五类操作。
- `web/src/waves/types.ts`：Coffee Artifact 与决定类型。
- `web/src/waves/api.ts`：Coffee review action 客户端。
- `web/src/waves/WavePanel.tsx`：按 Artifact kind 渲染 Coffee Review。
- `web/src/styles.css`：审核卡最小布局。
- `docs/coffee-catalog-local-runbook.md`：本地启动、路径、健康检查和恢复。

---

### Task 1: Preserve and extract the current Coffee Catalog assets

**Files:**
- Create: `/Users/tmw/study/coffee-catalog/MIGRATION_MANIFEST.md`
- Create: `/Users/tmw/study/coffee-catalog/pyproject.toml`
- Copy: `/Users/tmw/.openclaw/workspace/coffee-catalog-service/` → `/Users/tmw/study/coffee-catalog/service/`
- Copy: Harbor packages → `/Users/tmw/study/coffee-catalog/packages/`
- Copy: selected Coffee data → `/Users/tmw/study/coffee-catalog/catalog-data/`

**Interfaces:**
- Produces: standalone service root and immutable migration evidence used by all later tasks.
- Produces environment paths: `COFFEE_CATALOG_DB_PATH`, `COFFEE_CATALOG_DICTS_DIR`, `COFFEE_CATALOG_KNOWLEDGE_DIR`, `COFFEE_CATALOG_RAW_DIR`.

- [ ] **Step 1: Inventory the source without changing it**

Record `git status --short -- coffee-catalog-service coffee_knowledge`, `find ... -type f | wc -l`, `shasum -a 256 coffee_knowledge/api/coffee_knowledge.db`, and SQLite counts for `beans`, `bean_entities`, `bean_listings`. Expected design snapshot is 192/125/163, but record actual execution-time values.

- [ ] **Step 2: Copy the current working files**

Create `/Users/tmw/study/coffee-catalog` and copy the visible current service, Harbor Core/testing packages, database, `dicts`, `knowledge`, and `raw`. Exclude `.env`, logs, caches, virtual environments, `._*`, credentials and generated bytecode. Do not use Git to reconstruct source content.

- [ ] **Step 3: Write the migration manifest**

Include explicit source/destination mappings, database hash, table counts, raw file count, excluded patterns and the statement “source remained unchanged.”

- [ ] **Step 4: Point the service at standalone paths**

Set defaults in `CatalogSettings.from_env()` relative to `/Users/tmw/study/coffee-catalog/catalog-data`, while preserving environment overrides. Replace pyright `extraPaths` with `packages/harbor-core/src` and `packages/harbor-testing/src`.

- [ ] **Step 5: Prove read parity**

Start legacy on `127.0.0.1:8000` only if already safe to do so, start standalone on `127.0.0.1:8002`, then run existing `scripts/check_legacy_parity.py`. Also compare `/healthz`, `/readyz`, one entity detail and one listings response.

- [ ] **Step 6: Verify engineering checks and commit standalone baseline**

Run existing pytest, `ruff format --check`, `ruff check`, and `pyright --strict`. Commit only in the new standalone repository with `chore: extract coffee catalog from openclaw`. Do not commit or modify the OpenClaw source repo.

### Task 2: Add review state and idempotent decision storage

**Files:**
- Create: `/Users/tmw/study/coffee-catalog/service/scripts/migrate_review_schema.py`
- Create: `/Users/tmw/study/coffee-catalog/service/app/repositories/review_repository.py`
- Create: `/Users/tmw/study/coffee-catalog/service/tests/integration/test_review_repository.py`
- Modify: `/Users/tmw/study/coffee-catalog/service/docs/data-model.md`

**Interfaces:**
- Produces `ReviewRepository.list_candidates(limit: int) -> list[ReviewCandidate]`.
- Produces `ReviewRepository.get_evidence(entity_id: str) -> ReviewEvidence | None`.
- Produces `ReviewRepository.apply_decision(command: ReviewDecisionCommand) -> ReviewDecisionResult`.
- `ReviewDecisionCommand`: `decision_id`, `entity_id`, `action`, `expected_version`, `reviewed_by`, `review_note`, `patch`, `target_entity_id`, `target_expected_version`.

- [ ] **Step 1: Add review schema to a temporary database copy**

Migration adds to `bean_entities`: `verification_status TEXT NOT NULL DEFAULT 'candidate'`, `verification_version INTEGER NOT NULL DEFAULT 0`, `verified_at TEXT`, `verified_by TEXT`, `verification_note TEXT`, `last_decision_id TEXT`, `superseded_by TEXT`. Add `bean_review_decisions(decision_id TEXT PRIMARY KEY, entity_id TEXT NOT NULL, action TEXT NOT NULL, request_json TEXT NOT NULL, result_json TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL)`.

- [ ] **Step 2: Make the migration repeatable**

Run it twice against a disposable database copy. The second run must make no schema or data changes and return success.

- [ ] **Step 3: Implement candidate and evidence reads**

Eligibility requires unverified/nonterminal status, country, process, and one of region/sub_region/station/farm. Evidence joins listings and their original `beans` record; raw evidence is returned as relative references under configured `raw_dir`, never as base64 copied into Taskboard.

- [ ] **Step 4: Implement atomic decisions**

Within `BEGIN IMMEDIATE`: return stored result for an existing `decision_id`; compare entity versions; apply exactly one of `verify`, `update_and_verify`, `merge`, `enrich`, `reject`; insert decision result; commit. A version mismatch returns `VERSION_CONFLICT` without modifying the entity.

- [ ] **Step 5: Cover direct repository paths**

Use a temporary SQLite copy to verify: first verify sets `is_verified=1`; repeated decision returns identical result; stale version changes nothing; merge moves `bean_listings.bean_entity_id` to target and marks source `superseded`; reject never sets verified; enrich sets `enriching` and increments version.

- [ ] **Step 6: Run Coffee Catalog checks and commit**

Run the new repository test plus full existing pytest, ruff and pyright. Commit `feat: add coffee review decision storage`.

### Task 3: Expose the minimal Coffee review HTTP contract

**Files:**
- Create: `service/app/schemas/review.py`
- Create: `service/app/usecases/review_candidates.py`
- Create: `service/app/usecases/review_decision.py`
- Create: `service/app/resources/review.py`
- Create: `service/contracts/http/review-candidates.yaml`
- Create: `service/contracts/http/review-evidence.yaml`
- Create: `service/contracts/http/review-decision.yaml`
- Create: `service/tests/unit/test_review_usecases.py`
- Create: `service/tests/integration/test_review_resources.py`
- Modify: `service/app/bootstrap/app.py`
- Modify: `service/docs/api-contract.md`

**Interfaces:**
- `GET /v1/review-candidates?limit=5` returns `{items, cursor}`.
- `GET /v1/bean-entities/{id}/evidence` returns `{entity, listings, sourceRefs, version}`.
- `POST /v1/bean-entities/{id}/review-decisions` consumes `ReviewDecisionRequest` and returns `{decisionId, entityId, status, version, verified, targetEntityId?}`.
- Action enum: `verify | update_and_verify | merge | enrich | reject`.

- [ ] **Step 1: Define exact request and response schemas**

Reject unknown actions and patches outside: `standard_name`, country/location fields, variety, process, grade, harvest season, roast level, flavor profile and conflict note. `merge` requires target ID/version; other actions reject merge fields.

- [ ] **Step 2: Implement the 2+2+1 candidate selector**

Return at most two eligible clean records, two duplicate suspects and one anomaly. Deterministic ordering is `category`, then transparency descending, then entity ID; do not pretend transparency proves correctness.

- [ ] **Step 3: Wire Harbor resources**

Follow existing validator → usecase → repository → presenter resource construction and register the three resources in `create_app()`.

- [ ] **Step 4: Verify real HTTP behavior**

Against a disposable database, request a five-item batch, evidence for one item, apply one verify decision twice, and apply one stale decision. Expected: 5 categorized items, evidence references, identical duplicate response, HTTP 409/version conflict for stale input.

- [ ] **Step 5: Run all service checks and commit**

Run contract, unit, integration, parity, ruff and pyright checks. Commit `feat: expose coffee catalog review api`.

### Task 4: Add the static Coffee extension and review executor to Taskboard

**Files:**
- Create: `server/waves/extensions/registry.mjs`
- Create: `server/waves/extensions/coffee-catalog.mjs`
- Create: `server/waves/executors/coffee-review.mjs`
- Create: `server/waves/coffee-review-service.mjs`
- Modify: `server/waves/service.mjs`
- Modify: `server/app.mjs`

**Interfaces:**
- `registerWaveExtension(extension)` and `getWaveExtension(id)`.
- `CoffeeCatalogAdapter.health()`, `nextBatch({limit})`, `evidence(entityId)`, `applyDecision(command)`.
- Extension id `coffee-catalog`; Wave kind `coffee-review`; Artifact kind `coffee-review-candidate`.
- `CoffeeReviewService.submitDecision({taskId, waveId, runId, artifactId, action, expectedVersion, ...})`.

- [ ] **Step 1: Prove the direct adapter path before editing**

Use a small read-only Node probe to call standalone `/healthz` and `/v1/review-candidates?limit=5`. Record the response and actual base URL in the Taskboard issue.

- [ ] **Step 2: Add static registration**

Register Coffee only when `COFFEE_CATALOG_BASE_URL` is set and its health request succeeds. A missing/unhealthy Coffee service disables only this extension and leaves general Wave/HTTP running.

- [ ] **Step 3: Normalize candidates into Ingress**

Use source key `coffee-catalog:<entityId>:<verificationVersion>`. Preserve entity/version/evidence refs in metadata so repeated polling is idempotent.

- [ ] **Step 4: Add the constrained Codex contract**

Require JSON `{entityId, version, recommendation, fields, missingFields, conflicts, duplicateCandidates, evidenceRefs, rationale, uncertainties}`. Recommendation is advisory and must never invoke Coffee write APIs.

- [ ] **Step 5: Implement review submission ordering**

Persist the user's Wave review first, call Coffee decision API, store the returned version in the Run/Artifact result, then move the Task to `done`. On network failure keep the Task in review with visible retry state; on 409 create a conflict Artifact.

- [ ] **Step 6: Verify the main path without adding Taskboard tests**

Run one manual Coffee Wave through CLI/API and confirm candidate Ingress, structured Artifact and no Coffee DB change before review. This is the repository-required real path proof.

- [ ] **Step 7: Run existing Taskboard checks and commit**

Run existing lint/type/build/server checks affected by imports. Commit `feat: add coffee catalog wave extension` without adding speculative Taskboard tests.

### Task 5: Render the Coffee review experience

**Files:**
- Create: `web/src/waves/CoffeeReviewArtifact.tsx`
- Modify: `web/src/waves/types.ts`
- Modify: `web/src/waves/api.ts`
- Modify: `web/src/waves/WavePanel.tsx`
- Modify: `web/src/styles.css`

**Interfaces:**
- `CoffeeReviewArtifactData` matches the executor JSON contract.
- `CoffeeReviewDecisionInput` carries `decisionId`, action, versions, patch, target and note.
- `onDecision(input) -> Promise<void>` keeps UI pending until Coffee returns success.

- [ ] **Step 1: Add exact Coffee types and API call**

Use a discriminated Artifact kind. Do not add Coffee fields to the generic Task type.

- [ ] **Step 2: Render evidence-first content**

Show standard name, completeness, fields, source links, conflicts, duplicates, recommendation and uncertainties. Do not embed large raw images; link to evidence endpoint.

- [ ] **Step 3: Add five explicit actions**

Buttons are 批准、修改后批准、合并、继续补充、拒绝发布. Merge requires choosing one returned duplicate; update requires a visible field patch; all decisions permit a note.

- [ ] **Step 4: Keep completion behind remote success**

Disable duplicate clicks while pending. Show retryable API error or version-conflict state; do not optimistically mark the Task complete.

- [ ] **Step 5: Build and visually inspect**

Run the existing web build, open the Taskboard-launched Codex App, inspect normal, duplicate and anomaly cards, and capture visual evidence at the actual panel width.

- [ ] **Step 6: Commit the UI**

Commit `feat: render coffee catalog review artifacts`.

### Task 6: Run the first five-record end-to-end acceptance batch

**Files:**
- Create: `docs/coffee-catalog-local-runbook.md`
- Update: Taskboard issue comments/activity through the actual runtime.

**Interfaces:**
- Consumes the standalone Catalog API, Coffee extension, Wave Core and review UI.
- Produces five auditable Coffee decisions and at least one verified public record.

- [ ] **Step 1: Start both services from independent paths**

Start Coffee Catalog on `127.0.0.1:8002` from `/Users/tmw/study/coffee-catalog`; start the exact Taskboard runtime with `COFFEE_CATALOG_BASE_URL=http://127.0.0.1:8002`. Verify both health endpoints and extension capability.

- [ ] **Step 2: Create and run one Coffee Review Wave**

Expected Artifact set is two clean, two duplicate-suspect and one anomaly candidate. If the actual database cannot fill a category, record the shortfall and stop rather than silently substitute five easy records.

- [ ] **Step 3: Exercise at least three decision paths**

Use real UI to complete approval, merge or modify, and reject/enrich paths. Read back Coffee DB versions, decision rows and Task activity after each action.

- [ ] **Step 4: Verify the hard publication gate**

Query the public verified endpoint: approved record is visible; untouched/rejected/superseded candidates are absent. Repeat one decision ID and verify no row/version changes.

- [ ] **Step 5: Verify restart recovery**

Interrupt after Taskboard persisted a decision but before confirming remote success, restart, and verify exactly one Coffee outcome and a completed visible Task after retry.

- [ ] **Step 6: Request final UI confirmation**

Place the fully implemented, reviewed five-record flow in the Taskboard-launched Codex App and ask the user to confirm the final Coffee review presentation. Keep work in `in_review`; do not merge before confirmation.

- [ ] **Step 7: Finalize the runbook and commit**

Document independent paths, environment variables, startup, health, backup and recovery. Commit `docs: add coffee catalog wave runbook`.

## Acceptance Mapping

| Design requirement | Implemented by | Verified in |
| --- | --- | --- |
| Preserve current dirty assets | Task 1 | Task 1 Steps 1-3 |
| No OpenClaw runtime path | Task 1 | Tasks 1 and 6 |
| Coffee owns primary data | Tasks 2-3 | Task 6 Steps 3-4 |
| Static lightweight extension | Task 4 | Task 6 Step 1 |
| 2+2+1 batch | Task 3 | Task 6 Step 2 |
| Five human actions | Tasks 2-5 | Task 6 Step 3 |
| Idempotent decision | Tasks 2-4 | Task 6 Step 4 |
| Version conflict visible | Tasks 2-5 | Tasks 3 and 5 |
| Publish only verified | Tasks 2-3 | Task 6 Step 4 |
| UI confirmation gate | Task 5 | Task 6 Step 6 |
