# Coffee Mini Program and OpenClaw Exit Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让咖啡微信小程序稳定读取 Coffee Catalog 已审核档案，把必要咖啡采集交给 Codex/Wave，并在可恢复的对照验证后停止远端 OpenClaw 咖啡运行机制。

**Architecture:** 先把当前具有大量未提交成果的 `coffee-brew-log` 原样复制到独立工作区，再将现有实体列表/详情客户端切换到 Coffee Catalog verified-only 公共 API。采集侧只迁移首个必要的手动链接/既有素材入口；新旧链路对照成功后停用明确的咖啡 supervisor/cron/Wave 项，历史数据保留归档。

**Tech Stack:** 微信小程序 TypeScript/WXML/WXSS、微信开发者工具、Coffee Catalog FastAPI/Harbor、Taskboard Wave、Codex、本机与远端只读运维检查。

**Spec:** `docs/superpowers/specs/2026-08-22-coffee-catalog-wave-integration-design.md`

## Global Constraints

- 本计划只在 Phase 2 五条真实审核闭环通过用户 UI 确认后执行。
- 小程序只读取 Coffee Catalog 的 verified-only 公共 API，不访问 Taskboard 或 Wave。
- Wave/Taskboard 停止时，小程序已有正式数据仍必须可读。
- 当前 `/Users/tmw/.openclaw/workspace/coffee-brew-log` 有约 271 项本地修改；复制当前真实状态，不从 Git HEAD 重建，不覆盖源目录。
- 保留现有豆子列表、地区、详情和 `BeanEntityService` 页面；做最小 API 切换，不重做小程序 UI。
- 首阶段采集只迁移“手动链接/已有素材 → Coffee Catalog 候选”真实路径；平台登录、反爬和全自动社交采集不进入本计划。
- OpenClaw 退出只针对盘点确认的咖啡服务、咖啡 Wave 和咖啡采集规则；不停止其他 OpenClaw 项目。
- 停用前必须有恢复命令、配置备份、新旧结果对照和用户确认。删除历史素材、远端目录或整个 OpenClaw 不在授权范围。
- 公网域名、证书、微信合法域名和正式发布属于外部状态变更；执行到该步骤时只使用已存在配置，否则请求用户提供授权，不猜测或更换生产域名。

## Execution Preflight

- [ ] **Step 1: Verify Phase 2 acceptance evidence**

确认五条审核记录、至少一个 verified 档案、幂等重试、重启恢复和用户 UI 确认均已记录。任一缺失则返回 Phase 2。

- [ ] **Step 2: Create isolated workspaces**

小程序目标路径固定为 `/Users/tmw/study/coffee-brew-log`。若已存在则只读盘点并停止。Taskboard/Coffee Catalog 使用各自已确认分支，不在 OpenClaw 源工作树开发。

- [ ] **Step 3: Record the real path**

记录：`Coffee verified decision → GET /v1/public/bean-entities → BeanEntityService → pages/bean/index → entity-detail → visible verified bean`，以及 `manual link → Coffee Wave → review → verified API → mini program`。

## File Map

### Standalone mini program

- `/Users/tmw/study/coffee-brew-log/`：当前小程序工作状态的独立副本。
- `miniprogram/services/bean-entity.ts`：改用 verified-only 公共实体接口和可配置 API base。
- `miniprogram/services/catalog-config.ts`：唯一 Coffee Catalog base URL 配置。
- `miniprogram/pages/bean/entity/index.ts`：正式档案搜索/筛选。
- `miniprogram/pages/bean/entity-detail/index.ts`：正式详情与来源信息。
- `miniprogram/typings/bean.d.ts`：verified 字段和公共响应类型。
- `MIGRATION_MANIFEST.md`：当前脏工作状态的复制清单。
- `docs/catalog-api-cutover.md`：开发、体验版和正式域名切换说明。

### Coffee Catalog and Wave

- `/Users/tmw/study/coffee-catalog/service/app/repositories/catalog_repository.py`：公共实体查询强制 verified-only。
- `/Users/tmw/study/coffee-catalog/service/contracts/http/public-bean-entities.yaml`：正式列表契约。
- `/Users/tmw/study/coffee-catalog/service/contracts/http/public-bean-entity.yaml`：正式详情契约。
- `/Users/tmw/study/coffee-catalog/service/tests/contract/test_public_verified_entities.py`：硬发布门测试。
- `/Users/tmw/study/coffee-catalog/service/app/repositories/review_material_repository.py`：手动链接与旧素材引用的幂等存储。
- `/Users/tmw/study/coffee-catalog/service/scripts/migrate_review_material_schema.py`：`review_materials` 表迁移。
- `server/waves/extensions/coffee-catalog.mjs`：增加 manual-link/legacy-material Ingress 调用。
- `docs/coffee-openclaw-exit-runbook.md`：远端盘点、并行验证、停用与恢复。

---

### Task 1: Preserve and extract the current mini program

**Files:**
- Create: `/Users/tmw/study/coffee-brew-log/MIGRATION_MANIFEST.md`
- Copy: `/Users/tmw/.openclaw/workspace/coffee-brew-log/` → `/Users/tmw/study/coffee-brew-log/`

**Interfaces:**
- Produces an independent mini-program workspace preserving all visible source changes.

- [ ] **Step 1: Inventory the dirty source**

Record `git status --short -- coffee-brew-log`, total changed paths, source file count, `project.config.json` hash and miniprogram directory hash manifest. Do not include secrets or build artifacts.

- [ ] **Step 2: Copy current files without reconstruction**

Copy the visible current workspace while excluding `.git`, `node_modules`, logs, caches, credentials and generated developer-tool output. Do not interpret deleted `.js` files as missing data when corresponding TypeScript sources are present; preserve the current state exactly.

- [ ] **Step 3: Compare manifests**

Verify every included relative path and hash between source and destination. Record exclusions and confirm the source remains unchanged.

- [ ] **Step 4: Open the copied project in WeChat DevTools**

Use `/Applications/wechatwebdevtools.app` and the copied `project.config.json`. Record compile result and existing warnings before changing API code.

- [ ] **Step 5: Commit the standalone baseline**

Initialize or use the independent repo and commit `chore: extract coffee brew mini program from openclaw`. Do not commit in the OpenClaw source repository.

### Task 2: Expose verified-only public Coffee Catalog entities

**Files:**
- Create: `service/contracts/http/public-bean-entities.yaml`
- Create: `service/contracts/http/public-bean-entity.yaml`
- Create: `service/app/resources/public_bean_entities.py`
- Create: `service/app/usecases/public_bean_entities.py`
- Create: `service/tests/contract/test_public_verified_entities.py`
- Modify: `service/app/repositories/catalog_repository.py`
- Modify: `service/app/bootstrap/app.py`

**Interfaces:**
- `GET /v1/public/bean-entities` supports `page`, `page_size`, `q`, `country`, `region`, `process`, `variety` and always filters verified/non-superseded records.
- `GET /v1/public/bean-entities/{entityId}` returns 404 for unverified, rejected or superseded records.

- [ ] **Step 1: Add the public repository queries**

SQL must include `is_verified = 1 AND verification_status = 'verified' AND superseded_by IS NULL`; no request parameter can disable this predicate.

- [ ] **Step 2: Preserve stable response fields**

Return existing `BeanEntityBrief/Detail` fields plus `verificationVersion` and public source summaries; exclude `reviewedBy`, internal notes, decision IDs and raw filesystem paths.

- [ ] **Step 3: Register contracts and resources**

Follow existing Harbor resource structure and add the routes to `create_app()`.

- [ ] **Step 4: Verify the hard gate**

On a disposable DB with one verified, one candidate, one rejected and one superseded record, assert list returns only verified and direct detail returns 404 for the other three.

- [ ] **Step 5: Run full Coffee checks and commit**

Run contract/integration/unit pytest, ruff and pyright. Commit `feat: expose verified coffee catalog entities`.

### Task 3: Switch the existing mini-program entity screens to the formal API

**Files:**
- Create: `miniprogram/services/catalog-config.ts`
- Modify: `miniprogram/services/bean-entity.ts`
- Modify: `miniprogram/pages/bean/entity/index.ts`
- Modify: `miniprogram/pages/bean/entity-detail/index.ts`
- Modify: `miniprogram/typings/bean.d.ts`
- Create: `docs/catalog-api-cutover.md`

**Interfaces:**
- `getCatalogBaseUrl(): string` is the only base URL source.
- `BeanEntityService.listPublicEntities(params)` calls `/v1/public/bean-entities`.
- `BeanEntityService.getPublicEntity(id)` calls `/v1/public/bean-entities/{id}`.

- [ ] **Step 1: Prove the existing screen path**

In WeChat DevTools, open 豆子库 → 豆子图谱/entity list → entity detail and record current requests to `https://api.compassway.fun/v1/beans/entities`.

- [ ] **Step 2: Centralize the base URL**

Move the hard-coded URL from `bean-entity.ts` into `catalog-config.ts`; keep the existing production value unless an authorized replacement is already configured.

- [ ] **Step 3: Switch only entity list and detail**

Change the existing methods/pages to public verified routes. Preserve page layout, filters, loading and empty states; display “暂无已审核档案” when no records match.

- [ ] **Step 4: Verify list/search/detail with real data**

In DevTools, confirm one Phase 2 verified record appears, an unverified ID cannot be opened, search/filter work, and detail fields/source summary render.

- [ ] **Step 5: Commit the minimal cutover**

Commit `feat: read verified coffee catalog entities` in the standalone mini-program repo.

### Task 4: Migrate the first useful coffee material input to Codex/Wave

**Files:**
- Modify: `server/waves/extensions/coffee-catalog.mjs`
- Modify: `/Users/tmw/study/coffee-catalog/service/app/resources/review.py`
- Create: `/Users/tmw/study/coffee-catalog/service/app/repositories/review_material_repository.py`
- Create: `/Users/tmw/study/coffee-catalog/service/scripts/migrate_review_material_schema.py`
- Create: `docs/coffee-material-ingress.md`

**Interfaces:**
- `POST /v1/review-materials` consumes `{sourceType: 'manual_link' | 'legacy_material', sourceUrl?, title?, content?, sourceRef?}` and returns `{materialId, created, candidateIds}`.
- Taskboard `coffee-catalog` adapter exposes `ingestMaterial(input)` and records returned IDs in Wave Ingress metadata.

- [ ] **Step 1: Choose one real historical material and one new manual link**

Select from existing `data/raw` and a user-provided link. Do not resume authenticated platform crawling in this task.

- [ ] **Step 2: Add the minimal material endpoint**

Create `review_materials(id TEXT PRIMARY KEY, source_type TEXT NOT NULL, source_url TEXT, source_ref TEXT, title TEXT, content TEXT, content_hash TEXT NOT NULL UNIQUE, collected_at TEXT NOT NULL, status TEXT NOT NULL, candidate_ids_json TEXT NOT NULL)`. Accept only manual links and relative references under the migrated raw directory; reject absolute/arbitrary filesystem paths. Duplicate hash returns the existing material ID.

- [ ] **Step 3: Connect Wave ingestion**

Create a Coffee Wave Ingress item using the material ID/hash, then let the existing Coffee Review flow produce or enrich a candidate. Codex writes suggestions only through the reviewed Coffee decision path.

- [ ] **Step 4: Prove the full information path**

Run `manual link → candidate/updated candidate → Taskboard review → verified Coffee API → mini-program visible detail`. Record every ID and observable result.

- [ ] **Step 5: Commit and document**

Commit the minimal changes in their owning repos and document how future RSS/social/e-commerce adapters can submit the same material envelope without adding them now.

### Task 5: Inventory and parallel-check remote OpenClaw coffee mechanisms

**Files:**
- Create: `docs/coffee-openclaw-exit-runbook.md`
- Create: a timestamped remote inventory report in the user-approved operational docs location.

**Interfaces:**
- Produces exact `legacyCoffeeUnits[]` entries: host, manager, unit, command, schedule, inputs, outputs, lastRun, disableCommand, enableCommand.

- [ ] **Step 1: Establish the authorized remote connection**

Use the user's existing remote access method. If host/credentials are unavailable, stop here and request them; do not guess. Perform read-only commands first.

- [ ] **Step 2: Inventory coffee-only units**

Inspect supervisor, cron/systemd, OpenClaw scheduled tasks, `micro_wave`, `inbox/coffee_waves`, fetch logs and coffee API processes. Separate coffee units from other OpenClaw projects.

- [ ] **Step 3: Map each legacy unit to the new path**

For every unit record whether it is replaced by Coffee Catalog service, Coffee Wave ingestion, Taskboard Scheduler, or deliberately retained. Any unmapped unit blocks shutdown.

- [ ] **Step 4: Run a bounded parallel comparison**

For one agreed observation window, compare input count, content hashes, candidate IDs, decisions and published records. “No new inputs” is acceptable only if both paths observed the same empty source window.

- [ ] **Step 5: Write disable and rollback commands without executing them**

Use exact unit names and paths from inventory. Rollback must restore the previous config and start only the stopped coffee units.

### Task 6: Cut over and stop the legacy coffee runtime

**Files:**
- Modify: `docs/coffee-openclaw-exit-runbook.md`
- Update: service and Taskboard operational documentation.

**Interfaces:**
- Consumes user-approved exact disable/rollback list.
- Produces a running standalone Coffee Catalog, Wave ingestion and mini-program path with no `.openclaw/workspace` runtime dependency.

- [ ] **Step 1: Verify cutover readiness**

Require: independent Coffee health, Wave health, latest backup/hash, successful manual-link closed loop, mini-program verified record, zero unmapped coffee units and tested rollback commands.

- [ ] **Step 2: Request authorization for external cutover**

Show the exact remote units and public routing changes. Proceed only after user authorizes these state changes; design confirmation alone does not authorize production DNS, process stop or mini-program release.

- [ ] **Step 3: Switch the consumer path first**

Point the authorized gateway/domain and mini-program environment at standalone Coffee Catalog. Verify health, list and detail from the same network path the mini program uses.

- [ ] **Step 4: Stop only mapped coffee units**

Disable schedules before processes, then stop legacy coffee API/Wave/collector units. Do not delete configs or data. Record timestamps and command results.

- [ ] **Step 5: Verify after stop and restart**

Submit one new manual link, complete review, observe it in the mini program, restart standalone Coffee Catalog and Taskboard, then confirm health and no duplicated decision.

- [ ] **Step 6: Roll back on any failed acceptance item**

Restore prior route and enable only previously stopped coffee units. Preserve all evidence for diagnosis; do not patch around an unexplained discrepancy during cutover.

- [ ] **Step 7: Finalize status without deleting history**

Mark legacy units disabled, source directories archived/read-only and new services authoritative. Keep historical OpenClaw files until the user separately authorizes deletion.

## Final Closure Checklist

- [ ] Wave Core is user-confirmed.
- [ ] Coffee Catalog Phase 2 five-record batch is user-confirmed.
- [ ] Standalone Coffee Catalog has no OpenClaw runtime path.
- [ ] Standalone mini program preserves prior local work.
- [ ] Public entity API returns only verified records.
- [ ] One new manual link completes the entire closed loop.
- [ ] Remote coffee-only units are fully mapped.
- [ ] Cutover and rollback are explicitly authorized and recorded.
- [ ] Legacy coffee units remain stopped after restart verification.
- [ ] Historical data remains recoverable.
- [ ] Runbooks identify startup, health, backup, restore and re-enable paths.
