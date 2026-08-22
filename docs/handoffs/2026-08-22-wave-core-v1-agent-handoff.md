# Wave Core V1 Agent 交接说明

更新时间：2026-08-22  
交接状态：Task 1–6 已实现并通过逐项复核；从 Task 7 开始继续。

## 1. 目标与阶段边界

本分支为 dashi-taskboard 增加本地 Wave Core V1：让一个 Task 可以拥有 Research Wave，接收素材、生成 Run/Artifact、人工审批，并按间隔自动推进。

只实施设计文档的阶段一。明确不在本轮实现：

- `codex-task` 执行器；
- 自动把候选物化为新 Task；
- 文件、RSS、网页等外部 Provider；
- Cloudflare/D1 云端 Wave；
- OpenClaw 数据导入与下线动作；
- 发布、生产部署等不可逆自动操作。

## 2. 仓库与工作位置

- 主仓库：`/Users/tmw/Documents/dashi-taskboard`
- 实施工作树：`/Users/tmw/Documents/dashi-taskboard/.worktrees/wave-core-v1`
- 分支：`feature/wave-core-v1`
- 建立分支时的基线：`ba5a2a43fef79c91767c565251c783ceb3b164af`
- 当前已复核代码 HEAD：`be7763e565c9949af4a27ea2a74603ba39706000`

接手前必须先执行只读检查：

```bash
cd /Users/tmw/Documents/dashi-taskboard/.worktrees/wave-core-v1
git status --short
git rev-parse --abbrev-ref HEAD
git rev-parse HEAD
```

预期：工作树除本交接文档外无产品代码未提交变更，分支为 `feature/wave-core-v1`，产品代码 HEAD 为 `be7763e...`。

主工作树有用户自己的无关改动，禁止覆盖或提交：

- `package.json`
- `scripts/start-shared-codex-cdp.sh`
- `test/codex-shared-launcher.test.mjs`

## 3. 先读的权威文档

按以下顺序阅读：

1. `AGENTS.md`：仓库实施、复核、UI 确认和合并规则。
2. `docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md`：整体设计和阶段边界。
3. `docs/superpowers/plans/2026-08-22-wave-core-v1-implementation.md`：Task 1–9 的执行计划。
4. `.superpowers/sdd/2026-08-22-wave-core-v1-implementation/progress.md`：逐项裁决与复核记录。
5. `.superpowers/sdd/2026-08-22-wave-core-v1-implementation/task-*-report.md` 与 `task-*-review.md`：已完成任务证据。

后续咖啡素材闭环方案已规划，但 Wave Core 未验收前不要启动：

- `docs/superpowers/plans/2026-08-22-coffee-catalog-wave-phase2-implementation.md`
- `docs/superpowers/plans/2026-08-22-coffee-miniprogram-openclaw-exit-phase3-implementation.md`

## 4. 已完成能力

### Task 1：领域与 SQLite 状态源

- 建立 `task_waves`、`wave_runs`、`wave_artifacts`、`wave_ingress_items` 四张表。
- Task 响应可附带 `activeWave` 摘要。
- 同一 Task 最多一个拥有调度权的 Wave。
- Ingress 游标最终采用 `{ sequence }`，不是计划初稿中的 `(createdAt,id)`；这是为避免同毫秒写入遗漏而做的已复核裁决。
- Ingress 幂等只忽略指定的去重冲突，不能吞掉其他约束错误。

### Task 2：Service、输入、执行与人工 Gate

- 支持 create、ingest、run、pause、resume、approve、reject。
- `local` 执行器支持 delta/no-change 和摘要 Artifact。
- 审批及其 policy/manual ingress 副作用在一个 SQLite 事务中提交。
- 每日运行上限导致 skip 时仍会推进下一次调度时间。
- `backlog → todo` 与 `in_progress → in_review` 必须人工批准。

### Task 3：HTTP、能力声明与 SSE

- 本地 `/api/meta` 返回 `capabilities.wave: true`。
- 云端 `/api/meta` 明确返回 `capabilities.wave: false`，且没有云端 Wave 路由。
- Wave HTTP 路由和 `wave.*` SSE 已接入。
- 错误边界已复核：资源不存在 404、版本冲突 409、非法状态转换 400。

### Task 4：taskctl

- `taskctl wave` 的创建、查看、输入、推进、暂停、恢复、审批、Run 和 Artifact 查询命令已接入 HTTP API。
- CLI 不直接访问 SQLite。

### Task 5：Codex Research 执行器

- 复用现有 Codex 进程基础设施，不复制 spawn 逻辑。
- 使用 ephemeral、read-only、never approval；不写 `ai_chat_*` 表。
- 严格解析结构化结果，服务端重算 Artifact hash。
- 非零退出、超时、缺失完成事件、非法 JSON/字段都会落成有界失败 Run。
- 全量测试在该任务完成时为 343 pass、1 skip；组件测试 9/9。

### Task 6：单主调度与重启恢复

- `WaveScheduler` 默认每 30 秒扫描，单次最多 10 个。
- tick 不重叠，同一轮每个 Wave 最多派发一次；单个冲突不阻断后续 Wave。
- `start()` 只立即补跑一次，不重放错过的每个周期。
- listen 成功后才启动；关闭顺序为 scheduler → Wave service → 既有 AI/summary → database。
- 修复 settled Promise 长期驻留问题，清理时带 identity guard，不会误删替换条目。
- 最终独立复核 APPROVED；服务器/关闭流程 26/26 通过。

## 5. 已提交的实现历史

```text
4f33971 feat: add wave domain persistence
fb29d41 fix: preserve ingress ordering
76ea212 feat: add wave application lifecycle
51fc28a fix: make wave review side effects atomic
5e24ac1 feat: expose local wave api
329c222 fix: distinguish missing wave actions
c3754ad fix: classify invalid wave pause
cb0d07a feat: add taskctl wave commands
a8d835d feat: add codex research executor
af60de8 feat: schedule local wave runs
be7763e fix: release settled wave completions
```

## 6. 接手后执行顺序

### Task 7：防止旧 Codex cron 与 Wave 抢任务

只修改 `shared/taskboard-automation.mjs`。

- 本地、远端自动化提示词都加入所有权规则。
- 若 `todo.activeWave.ownsTask === true`，必须跳过；选中其他任务后再次 `issue get`，若所有权已变化则结束本轮。
- 不改变“存在 todo 时不自动暂停”的旧规则。
- 用一次性 Node probe 验证本地和远端提示词，再运行：

```bash
node --test test/taskboard-automation.test.mjs
```

计划提交信息：`fix: keep legacy automation off wave tasks`。

### Task 8：能力门控的 Wave UI

新增 `web/src/waves/` 下的 types、API、卡片摘要和详情面板，并修改 App、TaskCard、TaskDetail、样式。

核心要求：

- 只有 `capabilities.wave === true` 才挂载整套 UI；云端不得显示。
- TaskCard 只增加紧凑 Wave 状态，不增加新看板列。
- TaskDetail 支持创建、立即推进、暂停、恢复、批准、拒绝，以及 Runs/Artifacts 历史。
- 拒绝必须填写原因；审批后刷新 Wave 和当前 Task。
- 监听 `wave.created`、`wave.updated`、`wave.run.updated`、`wave.artifact.created` 并刷新 Task。
- 展示 `waveReview` 审计记录。
- 不新增 modal、独立路由、Wave dashboard 或 Artifact manager。

验证：

```bash
npm run typecheck
npm run build:web
```

计划提交信息：`feat: show wave progress in taskboard`。

### Task 9：全链路验证和用户验收门

先运行：

```bash
npm run typecheck
npm run build:web
npm test
```

然后使用临时数据目录和空闲回环端口启动一次性本地实例，在真实浏览器/Codex App 界面证明：

1. backlog Task 创建 manual/local Research Wave；
2. CLI 输入一条素材；
3. UI 立即推进，实时看到待决策、成功 Run 和 digest Artifact；
4. 填原因拒绝，Task 保持 backlog、Wave 回到 ready；
5. 无新输入再次推进得到 `no_change`，不启动 Codex、不新增评论；
6. 第二个 Task 验证 `codex-research`、定时调度、受控中断恢复和只补跑一次；
7. 验证 Wave-owned todo 被旧自动化跳过，普通 todo 仍可处理；
8. 验证云端 `wave=false` 且 UI 无 Wave 控件；
9. 受控批准 `promote_task` 后，Task 到 todo、Wave completed，再由旧自动化推进到 in_review。

由于 Task 8 会新增明显的界面与交互层级，Task 9 完成后必须展示真实 UI 并等待用户确认。确认前不得合并、发布、标记 done 或进入 Phase 2。

## 7. 不可破坏的设计裁决

- Taskboard 是唯一业务状态源；不要另建状态服务或第二套所有权字段。
- Wave 是模块化单体，不拆微服务、不加队列、不做工作流 DSL/Connector SDK/通用 Agent 框架。
- 只保留四张业务表，不新增 Decision 表或候选 Task 表。
- Run 执行输入、输出、decision 在终态后不可变；review 是独立的一次性字段。
- `WaveService.run()` 对 HTTP/调度调用保持非阻塞；完成 Promise 只在执行期间可查询，settled 后必须释放。
- Scheduler 只是触发器，Service 负责 claim、完成和失败落库。
- `codex-research` 不得使用 resume，不得写 AI Chat 会话表。
- 云端仅声明 `wave:false`，不得增加 D1 表或 Worker Wave 路由。
- 不因接手而新增推测性测试工程、兼容层或抽象；遵循 `AGENTS.md` 的“先跑通真实路径”。

## 8. 复核与提交方式

Task 7 和 Task 8 各自完成后：

1. 运行任务指定的直接验证和现有检查；
2. 提交该任务；
3. 用独立 Agent 审查该任务相对上一已批准 SHA 的增量；
4. 只修 Critical/Important 的真实问题，最多五轮；
5. 记录报告与 review 到 `.superpowers/sdd/2026-08-22-wave-core-v1-implementation/`。

Task 9 后还需要一次覆盖整个 `ba5a2a4..HEAD` 的最终分支复核，再执行完成前验证。不要把“review approved”误称为用户已验收。

## 9. 可直接交给接手 Agent 的提示词

```text
继续实现 dashi-taskboard Wave Core V1。只在
/Users/tmw/Documents/dashi-taskboard/.worktrees/wave-core-v1
工作，分支必须是 feature/wave-core-v1。

先完整阅读：
1. AGENTS.md
2. docs/handoffs/2026-08-22-wave-core-v1-agent-handoff.md
3. docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md
4. docs/superpowers/plans/2026-08-22-wave-core-v1-implementation.md
5. .superpowers/sdd/2026-08-22-wave-core-v1-implementation/progress.md

Task 1–6 已在 be7763e565c9949af4a27ea2a74603ba39706000 完成并通过逐项复核，
不要重做。从 Task 7 开始，按 Task 7 → 独立复核 → Task 8 → 独立复核 →
Task 9 全链路验证 → 整分支最终复核的顺序连续推进。

严格遵守阶段一边界和文档中的已裁决接口，尤其是 ingress cursor {sequence}、
审批事务原子性、WaveService.run 非阻塞、settled completion 释放、云端 wave=false。
不要触碰主工作树的无关改动，不要合并、发布或进入 Phase 2。
Task 8/9 完成并全部复核通过后，把真实 UI 展示给用户，等待最终视觉与交互确认。
```

## 10. 当前完成判定

截至本交接：Task 1–6 为已完成且复核通过；Task 7–9 未开始。Wave 后端核心已经可用，但因为旧自动化兼容、前端 UI 和真实全链路验收尚未完成，整个 Wave Core V1 仍不能声明交付完成。
