# Wave 视角的 Codex Taskboard 重构设计

- 日期：2026-08-22
- 状态：已评审，待实施规划
- 目标仓库：`taptao/dashi-taskboard`

## 1. 摘要

本设计把 Taskboard 从“等待用户放入待办、再由 Codex 认领”的任务列表，扩展为“能够持续推动任务取得进展”的工作台。

核心判断是：

- **Task 是用户希望最终完成的承诺和验收对象。**
- **Wave 是绑定在 Task 上、可以周期性运行的推进策略。**
- **Wave Run 是一次具体推进尝试。**
- **Artifact 是本次推进形成的证据、结论或交付物。**
- **Gate 决定任务应继续研究、等待用户、进入执行、进入审核或停止。**

Wave Engine 直接进入本地 Taskboard 服务和 SQLite 数据库。Codex 是首个执行适配器，但 Wave 协议不绑定 Codex：网页、RSS、文件夹、API、手动输入或未来其他 Agent，都通过相同的接入协议提供输入或执行能力。第一版明确只开放本地 Wave 能力；云端 D1 模式继续提供现有看板能力，但不展示或运行 Wave。

第一版不删除现有任务状态，不把每次采集结果变成任务，也不复制 OpenClaw 的网关与聊天系统。它保留 OpenClaw 中已经验证有效的增量门控、结构化沉淀、策略调权和反馈闭环，并让这些能力服务于 Taskboard 中的具体任务。

## 2. 背景与现状

### 2.1 当前 Taskboard 的真实执行路径

当前项目已经具备一条可用的 Codex 自动执行路径：

```text
项目头部“自动化”入口
  → ProjectAutomationMenu 提交项目、间隔、模型和推理强度
  → Codex host bridge 创建或更新定时自动化
  → 自动化通过 taskctl 查询项目 todo
  → 读取任务、评论、依赖和版本
  → 认领任务并绑定 Codex 会话
  → Codex 完成工作和验证
  → 写入评论并将任务移动到 in_review
  → 用户验收后进入 done
```

这条路径的优点是任务归属、并发版本、依赖、会话、分支与 worktree 均可追踪。它的局限也很明确：只有进入 `todo` 的任务才能被推动；自动化每轮只寻找可认领的 `todo`；没有结构化的研究过程、证据、决策门、运行历史和下一次推进条件。

对应代码边界为：UI 入口 `web/src/components/ProjectAutomationMenu.tsx`，项目级状态与 host 消息在 `web/src/App.tsx`，自动化规格和 Prompt 在 `shared/taskboard-automation.mjs`，任务 API 在 `server/app.mjs`，持久化与版本控制在 `server/database.mjs`，Agent 操作入口在 `cli/taskctl.mjs`。

### 2.2 本地与云端运行形态

Taskboard 当前不是单一存储和实时传输形态：

- 本地模式由 `server/app.mjs`、SQLite 和 SSE 组成，具备启动 Codex 进程和运行进程内调度器的条件。
- 云端模式由 `cloud/src/index.mjs`、Cloudflare D1 和 revision 轮询组成，没有本地 Codex 进程控制能力，也没有常驻进程内调度循环。

因此，“一个服务、一个状态源”在本设计中专指一次部署内的业务状态归属，不表示本地 SQLite 与云端 D1 是同一数据库。Wave V1 以本地运行形态为交付边界，避免出现“云端有表和界面、但没有执行与调度”的半成品能力。

### 2.3 OpenClaw 中需要保留的机制

迁移的是机制，不是 OpenClaw 本身：

1. **增量门控**：每次运行先判断输入是否有变化，再选择轻量推进、完整推进或跳过。
2. **结构化产物**：原始来源、事件、摘要、策略与结论分别保存，可回溯而不只留在聊天中。
3. **策略反馈**：来源质量、重复率、用户评分和采用结果可以改变下一轮策略。
4. **低噪声运行**：没有变化时不创建任务、不刷消息；只有需要决策或出现阻塞时提醒。
5. **波次推进**：每一轮都必须说明输入、目标、产物、判断和下一步。

不迁移 OpenClaw Gateway、OpenClaw 内部 Cron、模型认证、消息递送、远端 HTML 看板和 Agent 会话存储。

## 3. 设计目标与非目标

### 3.1 工程设计原则

本项目采用**模块化单体**，不在第一版引入微服务、消息队列、工作流 DSL 或通用插件市场。

具体约束：

- **先形成稳定边界，再决定是否拆进程。** Task、Wave、运行器和 Codex 适配器在代码上分模块，在本地部署上仍是一个 Taskboard 服务。
- **领域层不依赖 UI、HTTP 或 Codex。** Wave 的状态转换和 Gate 判断由纯领域方法完成；API、数据库和 Codex 只在外层适配。
- **接口按真实变化点抽象。** 当前只有“输入来源”和“执行者”两个明确变化点，因此只定义 Input Provider 与 Executor 两个端口；不预建完整插件体系。
- **共享事实，不共享实现。** Task 状态、Wave 状态和 Run 结果只由 Taskboard 数据库保存；适配器返回结果，不能直接改业务表。
- **渐进交付。** 先证明一个 Research Wave 能推进一个真实任务，再扩展来源、计划策略和更多领域。
- **避免双轨永久化。** 兼容旧自动认领只作为迁移路径，最终统一经过 Wave Engine；不长期维护两套互相复制的调度逻辑。
- **可删除的抽象优于不可逆框架。** 第一版策略使用版本化 JSON 和少量枚举；出现至少两个真实变体后再提炼更复杂的公共模型。

### 3.2 目标

- 本地 Taskboard 服务同时管理任务状态、Wave 状态、运行历史、证据与决策。
- Wave 能推动研究型、创作型、开发型和运营型任务，而不局限于代码。
- 每次推进都可审计、可重试、可暂停，并且不会重复创建任务或重复处理同一输入。
- 自动运行只能产生低风险内部结果；立项、正式执行、外部发布和最终完成保留人工决策门。
- 复用现有本地 Taskboard HTTP API、SQLite、SSE、Codex host bridge、`taskctl` 和会话绑定能力。
- 接入器和执行器采用稳定协议，未来替换 Codex 或增加来源时不改 Wave 核心。

### 3.3 非目标

- 第一版不做通用爬虫平台、消息中心或新的 Agent 框架。
- 不把 Taskboard 的列替换成 OpenClaw 的 Explore / Exploit / Elevate。
- 不把每个 Wave Run 建成一张子任务卡。
- 不允许 Wave 自动把 `backlog` 提升为 `todo`，也不允许自动把 `in_review` 变为 `done`。
- 不在第一版自动发布社交内容、自动部署生产服务或执行其他外部不可逆动作。
- 不立即删除远端 OpenClaw；迁移验证完成后再单独执行下线与归档。
- 不建立独立 Workflow Hub 服务、事件总线、Connector SDK 或可视化流程编排器。
- 第一版不在云端 D1 建 Wave 表，不在 Cloudflare Worker 中实现 Wave 调度或 Codex 执行。

## 4. 方案比较

### 4.1 方案 A：只用标签、评论和子任务模拟 Wave

做法是在现有任务上添加 `wave:*` 标签，以评论记录每轮结果，以子任务代表后续步骤。

优点是改动最小。缺点是运行状态不可查询，证据与评论混杂，无法可靠去重、加锁、恢复或形成通用接入协议。适合手动试验，不适合作为长期机制。

### 4.2 方案 B：建立独立 Workflow Hub，再同步 Taskboard

做法是新建独立服务保存 Wave、证据和连接器，通过 Taskboard HTTP API 创建或更新任务。

边界清晰，但会出现两个数据库、两个状态源、同步冲突和额外部署。用户希望“一套服务提供任务级推动”，因此不采用。

### 4.3 方案 C：在 Taskboard 内建立 Wave Engine（采用）

Wave 使用独立领域表和 API，但与任务共用 Taskboard 服务、项目、身份、版本控制和实时更新。Codex 自动化变成执行适配器，连接器变成输入适配器。

该方案既保留 Taskboard 的人工可控性，也提供持续推进能力，不需要再运行 OpenClaw。

## 5. 核心领域模型

### 5.1 Task

Task 继续使用现有状态：

```text
backlog → todo → in_progress → in_review → done
              ↘ blocked
backlog/todo/in_progress/in_review → canceled
```

Task 表示用户可理解、可排序、可验收的结果。例如：

- 验证“AI 欧亨利短剧”是否值得立项。
- 完成咖啡小程序的冲煮记录 MVP。
- 每周筛选三个值得继续研究的个人创业机会。

### 5.2 Wave

一个 Task 可以有多个历史 Wave，但同一时间最多有一个拥有调度权的 Wave；具体状态集合在 §13.2 定义。这样 Research、Execution 和 Monitor 按阶段接力，不在同一 Task 上并行争夺推进权。Wave 保存长期推进规则：

| 字段 | 含义 |
| --- | --- |
| `id` | Wave 唯一标识 |
| `task_id` | 所属任务 |
| `kind` | `research`、`execution` 或 `monitor` |
| `objective` | 本 Wave 要推进的问题 |
| `status` | `draft`、`ready`、`running`、`waiting_review`、`blocked`、`paused`、`completed`、`canceled` |
| `cadence` | 手动、固定周期或事件触发 |
| `policy` | 来源、阈值、预算、停止条件与允许动作 |
| `next_run_at` | 下一次可运行时间 |
| `version` | 并发控制版本 |

Wave 状态不替代 Task 状态。Task 反映业务承诺，Wave 反映推进引擎的工作状态。

### 5.3 Wave Run

Wave Run 是一次不可变的推进记录：

| 字段 | 含义 |
| --- | --- |
| `id` | 本次运行标识 |
| `wave_id` | 所属 Wave |
| `trigger` | `manual`、`schedule`、`event`、`task_transition` |
| `status` | `queued`、`running`、`succeeded`、`failed`、`skipped`、`interrupted` |
| `decision` | `continue`、`wait_user`、`promote_task`、`review_task`、`complete_wave`、`no_change` |
| `review_status` | `not_required`、`pending`、`approved` 或 `rejected` |
| `input_cursor` | 本次消费到的输入游标 |
| `summary` | 人类可读结论 |
| `error` | 失败原因与分类 |
| `started_at` / `finished_at` | 起止时间 |

一次成功或跳过的 Run 必须只给出一个最终 decision，避免同一轮同时“继续研究”和“进入执行”；失败或中断的 Run 只记录 error，不伪造业务 decision。Run 的执行快照不可变；需要人工 Gate 时，审批状态是同一记录上的独立一次性裁决信息，不会改写模型给出的 decision。

### 5.4 Artifact

Artifact 保存本次运行形成的产物，而不是把长内容塞进任务评论：

- `source`：原始链接、文件或外部事件。
- `evidence`：带来源的事实、摘录和结构化字段。
- `digest`：供用户阅读的摘要。
- `proposal`：候选选题、需求、行动或子任务。
- `deliverable`：脚本、代码、分镜、报告等交付物。
- `policy_change`：下一轮来源、关键词、权重或阈值调整。

Artifact 保存内容、文件引用或外部 URL，并记录内容哈希、来源和创建它的 Run。

### 5.5 Ingress Item

所有来源先归一化为 Ingress Item：

```json
{
  "provider": "rss",
  "externalId": "feed-id:item-id",
  "observedAt": "2026-08-22T13:00:00+08:00",
  "title": "内容标题",
  "body": "可选正文或摘要",
  "sourceUrl": "https://example.com/item",
  "tags": ["ai-short-drama"],
  "metadata": {},
  "contentHash": "sha256:..."
}
```

`provider + externalId` 是首选幂等键；没有稳定外部 ID 时使用规范化内容哈希。Ingress Item 只是输入，不自动成为 Task。

## 6. Wave 推进状态机

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Ready: 配置完成
  Ready --> Running: 手动/定时/事件触发
  Running --> Ready: continue + 安排下一轮
  Running --> WaitingReview: wait_user / promote_task / review_task
  Running --> Completed: complete_wave
  Running --> Blocked: 不可自动恢复的依赖或认证错误
  Running --> Ready: no_change + 下次检查
  WaitingReview --> Ready: 用户拒绝/补充信息/要求继续
  WaitingReview --> Completed: 用户批准 promote_task / review_task
  Blocked --> Ready: 阻塞解除
  Ready --> Paused
  Paused --> Ready
  Draft --> Canceled
  Ready --> Canceled
  WaitingReview --> Canceled
```

一次 Tick 的固定过程如下：

```text
加载 Task、Wave、策略和上次游标
  → 获取 Wave 运行租约
  → 连接器读取增量输入
  → Delta Gate 判断是否有推进价值
  → 调用执行适配器完成本轮目标
  → 保存 Artifact 与 Run
  → Gate 计算唯一 decision
  → 更新 Wave、任务或候选子任务
  → 通过 SSE 刷新界面
```

### 6.1 Delta Gate

Delta Gate 保留 Wave 机制的核心，但改成通用判断：

- `delta = 0` 且未到兜底时间：`no_change`，不调用模型。
- 有少量新输入：运行轻量模式，只生成摘要或更新证据。
- 输入充分或任务缺口明确：运行完整模式，生成 proposal 或 deliverable。
- 连续重复、认证失败或来源不可用：进入退避；达到不可恢复条件后 `blocked`。

### 6.2 人工决策门

以下动作必须等待用户：

- `backlog → todo`：确认立项或开始执行。
- 对外发布、发送、付款、部署生产或其他外部动作。
- `in_review → done`：确认最终验收。
- 修改会显著扩大任务目标的 Wave policy。

Wave 可以自动创建 `backlog` 候选任务、追加 Artifact、写运行摘要、安排下一轮和提出决策，但不能绕过上述门槛。

服务端在 `domain.mjs` 中维护封闭的 decision 枚举及允许动作映射，不接受执行器返回任意状态转换。人工裁决语义固定如下：

| Run decision | 用户批准 | 用户拒绝 |
| --- | --- | --- |
| `wait_user` | 用户回复作为新的 Ingress Item；若 proposal 是 policy 变更，则先应用获批的 policy 差异；Wave 回到 `ready` | 拒绝原因作为新的 Ingress Item，Task 与 policy 不变，Wave 回到 `ready` |
| `promote_task` | Task 从 `backlog` 移到 `todo`，Research Wave 完成 | Task 不变，Wave 回到 `ready` |
| `review_task` | Task 从 `in_progress` 移到 `in_review`，Execution Wave 完成 | Task 不变，Wave 回到 `ready` |

`continue`、`no_change` 和 `complete_wave` 不进入人工审批；外部发布等不可逆动作第一版只生成 proposal，不提供自动执行入口。审批请求必须携带 `runId` 和 Wave `version`，重复或过期裁决返回冲突，不覆盖已有结果。

## 7. 服务架构

### 7.1 Taskboard Core

继续负责项目、任务、评论、附件、关系、版本和 SSE。现有 API 保持兼容。

### 7.2 Wave Engine

作为 `server/waves/` 内独立领域模块，负责：

- 创建、暂停、恢复和完成 Wave。
- 选择到期或事件触发的 Wave。
- 为每次 Run 获取带过期时间的租约，避免并发重复执行。
- 调用 Input Provider、Executor 和 Gate。
- 在一个数据库事务中提交 Run、Artifact、游标和 Wave 新状态。

第一版采用本地 Taskboard 进程内的单一调度循环，不另起服务。该循环是带 Wave 任务的唯一调度所有者；Codex host 只执行已派发的一轮工作，不自行决定下一次 Tick。耗时执行复用现有 Codex 运行控制能力，Taskboard 保存 Wave 业务状态。执行失败不会使 HTTP 服务退出；运行状态记录为失败并按策略退避。

启动时，服务将上次进程遗留的 `running` Run 标记为 `interrupted`，释放租约，并把对应 Wave 恢复为 `ready`，再根据 `next_run_at` 重新计算可运行项。即使停机期间错过多个周期，每个 Wave 也最多立即补跑一次，之后从当前时间计算下一周期，避免补跑风暴。正常关闭时先停止接收新 Run，再中断仍在执行的 Run。

### 7.3 Input Provider

Input Provider 只负责把来源变成 Ingress Item，不决定任务状态。第一版保持最小接口：

```ts
interface WaveInputProvider {
  collect(input: {
    cursor: unknown;
    policy: unknown;
    limit: number;
  }): Promise<{
    items: IngressItem[];
    nextCursor: unknown;
  }>;
}
```

第一版只提供：

1. `manual`：用户或 Codex 通过 API/CLI 提交内容。
2. `file`：读取任务绑定工作区下明确配置的文件或目录。

OpenClaw 历史资产通过一次性迁移命令转换成 `manual` 输入，不做常驻 legacy Adapter。RSS、网页、微信、小红书等只有在出现真实需求时才实现新的 Provider；需要登录态的来源可由外部脚本调用 Ingress API。

### 7.4 Executor

Executor 接收本轮目标和 Artifact 上下文，返回结构化结果：

```ts
interface WaveExecutor {
  execute(input: WaveExecutionInput): Promise<WaveExecutionResult>;
}
```

第一版执行器只有：

- `codex-research`：调研、总结、比较、生成候选结论。
- `codex-task`：复用现有自动认领与会话绑定路径完成已批准的 `todo`。
- `local`：运行不需要模型的去重、聚合、阈值和格式转换。

Codex 不保存 Wave 的业务状态。它只完成一次 Run，所有状态和产物以 Taskboard 数据库为准。

#### 与现有 AI Chat 的关系

Wave 不复用 `ai_chat_threads`、`ai_chat_runs` 或 `ai_chat_events` 作为业务表。聊天记录与任务推进记录具有不同的删除、迁移和审计语义，强行共表会让聊天生命周期影响 Wave 历史。

`codex-research` 直接复用 `server/ai-chat-process.mjs` 已导出的 `spawnCodexTurn`、Codex 事件归一化、进程组终止和完成状态判定；中断、关闭和孤儿 Run 回收沿用 `AiChatService` 的现有实现范式。第一版只抽取完成 Wave Executor 所需的最小运行控制边界，不建立新的通用 Agent 框架。AI Chat 和 Wave 分别写自己的业务表，但不复制 Codex 进程管理实现。

### 7.5 Gate Evaluator

Gate 是确定性规则优先、模型建议辅助：

- 先检查输入数量、内容哈希、质量阈值、预算、失败次数和 Task 状态。
- 模型只能在允许的 decision 集合内提出建议。
- 最终 decision 由服务端校验后写入。
- 需要人工批准的 decision 只把 Wave 变为 `waiting_review`，不直接改变受保护的任务状态。

### 7.6 分层与依赖方向

建议目录边界：

```text
server/waves/
  domain.mjs          Wave、Run、Decision 与状态转换；无数据库和网络依赖
  service.mjs         create/run/pause/resume/approve 等应用用例
  store.mjs           SQLite 持久化实现
  scheduler.mjs       进程内到期扫描与运行租约
  input-providers/    manual、file
  executors/          local、codex-research、codex-task

web/src/waves/
  api.ts              Wave HTTP 客户端
  types.ts            前端传输类型
  WaveSummary.tsx     任务卡摘要
  WavePanel.tsx       任务详情中的运行轨迹与操作
```

依赖只能朝内：

```text
UI / HTTP / CLI
      ↓
Application Service
      ↓
Wave Domain
      ↑
SQLite / Scheduler / Input Provider / Executor
```

`domain.mjs` 不读取环境变量、不执行 SQL、不调用 Codex，也不生成 UI 文案。`service.mjs` 组织事务和用例；外部能力通过两个端口传入。这样未来拆分 Runner 或更换执行器时，不需要重写任务状态和 Gate 规则。

只有当单个文件因真实功能增长超过一个清晰职责时才继续拆分；不为假想扩展创建空目录或基类。

## 8. 数据库设计

第一版新增四张表：

```text
task_waves
wave_runs
wave_artifacts
wave_ingress_items
```

Input Provider 配置保存在 `task_waves.policy_json`。模型产生的 `decision` 属于 Run 的不可变执行快照；用户裁决写入同一 `wave_runs` 记录中独立的 `review_status`、`reviewed_at`、`reviewed_by` 和 `review_reason` 字段，并同时以 `field: "waveReview"` 的变更项进入现有 `task_activities.changes` 审计流。审批字段只允许从 `pending` 一次性变为 `approved` 或 `rejected`。只有真实需求证明查询或权限边界不足时，才拆出独立 Provider 配置表或 Decision 表。

关键约束：

- 同一 Task 最多一个拥有调度权的 Wave；由部分唯一索引与领域校验共同保证。
- 同一 Wave 最多一个持有有效租约的 `running` Run。
- Ingress Item 的幂等键在 Input Provider 范围内唯一。
- Run 一旦终态，不修改输入、输出和 decision；用户只能填写一次独立审批结果，后续修正通过新 Run 完成。
- Artifact 删除遵循现有附件和 Task 删除边界，不在自动清理中物理删除。
- Task 与 Wave 的状态写入使用事务；Task 继续使用现有 `version` 做乐观并发控制。

四张表第一版只加入本地 SQLite。云端 `/api/meta` 返回 `capabilities.wave: false`，本地返回 `capabilities.wave: true`；前端必须据此隐藏入口，不能依靠 Wave API 失败后再降级。未来确认云端需求后，使用唯一的 `0011_*` 及后续编号为 D1 增加等价表，并另行设计云端调度所有者。

现有 Task、评论、关系、附件和 AI Chat 表不迁移。新增表为空时，产品行为与当前版本一致。

## 9. HTTP API 与 CLI

### 9.1 HTTP API

```text
GET    /api/tasks/:taskId/waves
POST   /api/tasks/:taskId/waves
GET    /api/waves/:waveId
PATCH  /api/waves/:waveId
POST   /api/waves/:waveId/actions/run
POST   /api/waves/:waveId/actions/pause
POST   /api/waves/:waveId/actions/resume
GET    /api/waves/:waveId/runs
GET    /api/waves/:waveId/artifacts
POST   /api/waves/:waveId/actions/approve
POST   /api/waves/:waveId/actions/reject
POST   /api/waves/:waveId/inputs
```

`POST /run` 只入队或启动一轮，不保持长 HTTP 请求。本地客户端通过 SSE 和 Runs API 获取进度。云端模式不注册这些端点，而是通过能力声明让 UI 不展示 Wave。

`approve` 请求包含 `runId`、Wave `version` 和可选 `response`；会改变 Task 状态的批准还必须包含客户端所见的 Task `version`。`reject` 请求包含 `runId`、Wave `version` 和必填 `reason`。服务端根据 Run 的不可变 decision 执行上节映射，客户端不能在请求中指定任意目标 Task 状态。

### 9.2 taskctl

新增命令：

```text
taskctl wave list --task ID
taskctl wave create --task ID --kind research --objective "..."
taskctl wave get WAVE_ID
taskctl wave run WAVE_ID
taskctl wave pause WAVE_ID
taskctl wave resume WAVE_ID
taskctl wave approve WAVE_ID --run RUN_ID --if-version VERSION [--if-task-version TASK_VERSION] [--response "..."]
taskctl wave reject WAVE_ID --run RUN_ID --if-version VERSION --reason "..."
taskctl wave artifact list WAVE_ID
taskctl wave ingest WAVE_ID --file INPUT.json
```

CLI 始终消费 JSON API，不直接读写 SQLite。

## 10. 用户界面

### 10.1 保留现有任务列

看板继续使用 `backlog / todo / in_progress / in_review` 等现有列。Wave 不是新的列，因为同一 Wave 可以在一个任务状态内运行多次。

Wave 区域只在 `/api/meta` 声明 `capabilities.wave: true` 时显示。云端模式继续显示原有任务、评论、附件和协作能力，不出现不可用的 Wave 按钮或空面板。

### 10.2 任务卡

有 Wave 的任务卡显示紧凑状态：

```text
Wave · 研究中 · 2h 后再检查
```

需要用户决策时显示：

```text
Wave · 待决策 · 3 个候选
```

### 10.3 任务详情

任务详情增加“Wave”区域：

- 当前目标和 Wave 类型。
- 当前状态、下次运行时间和最近一次 decision。
- 输入增量、Artifact 数量、失败次数和预算摘要。
- 按时间排列的 Run 轨迹。
- `立即推进`、`暂停`、`恢复`、`批准`、`拒绝`按钮。
- 最近 Run 展开后显示来源、证据、摘要、候选与交付物；第一版不增加独立 Artifact 管理页面。

Task 评论只记录需要协作阅读的阶段结论，不再承载所有机器运行日志。

### 10.4 项目自动化入口

现有“自动认领待办”保留，并在兼容期显示为“执行任务”。新增“Wave 推进”配置：

- 是否允许自动推进。
- 检查间隔或事件触发。
- 默认模型与推理强度。
- 单日运行次数或预算上限。
- 自动允许的 Wave 类型。

长期上，现有自动认领逻辑由 `codex-task` Executor 承担，但 UI 仍保留用户熟悉的开关。

现有项目自动化设置保存在设备本地，而不是 Taskboard 数据库，因此 Wave Scheduler 不能在后台动态读取它。用户从项目自动化入口创建 Wave 时，UI 用当前设备上的项目模型和推理强度作为初始值写入 Wave policy；没有可用设置时使用当前模型目录的默认值。每次 Run 保存实际采用的模型、推理强度和预算快照，后续设备设置变化不追溯修改历史 Run。第一版的运行次数和预算上限明确保存在 Wave policy 中；在项目级预算尚未进入服务端持久化前，不声称存在隐式继承关系。

## 11. 场景映射

### 11.1 AI 短剧

```text
Task：验证并制作一个欧亨利式 AI 短剧
Research Wave：采集样本 → 提取反转模式 → 生成三个选题
Gate：用户选择选题
Execution Wave：剧本 → 分镜 → 视觉/声音方案 → 生成与剪辑任务
Gate：用户审核成片
Monitor Wave：发布数据 → 复盘 → 下一部候选
```

### 11.2 微信小程序

```text
Task：完成冲煮记录 MVP
Research Wave：需求信号 → 竞品 → MVP 边界
Gate：用户批准 PRD
Execution Wave：拆分 todo → Codex 开发 → 测试 → in_review
Monitor Wave：反馈与错误 → 候选 backlog
```

### 11.3 自媒体选题

```text
Task：维护本周选题池
Monitor Wave：RSS/网页/手动收藏 → 去重与聚类
Research Wave：价值、受众、差异化与制作成本评分
Gate：高分候选进入 backlog；用户确认后进入 todo
Execution Wave：资料包 → 文稿 → 发布前审核
```

## 12. 失败处理、降噪与安全

- Input Provider 认证失败只阻塞对应 Wave，不影响 Taskboard 服务和其他 Wave。
- 可恢复网络错误按固定上限退避；不可恢复认证错误直接 `blocked`，等待重新授权。
- 同一输入不重复生成 Artifact；同一 Run 不重复派发 Codex 会话。
- 自动创建候选 Task 时，proposal Artifact 固定记录 `createdTaskId`，并在候选 Task 与来源 Task 之间建立现有 `related` 关系，使候选进入 `todo` 后仍可追溯来源 Wave 和 Run。
- 每次 Run 有最大输入数、最大执行时间和预算限制。
- 连续 `no_change` 不创建评论，只更新 `next_run_at`。
- `waiting_review` 只提醒一次；内容或用户决定变化后才再次提醒。
- 外部凭证不写入任务、Artifact 或 SQLite；数据库只保存凭证引用。
- LAN 模式沿用现有安全边界；包含私密来源的 Input Provider 默认仅允许 loopback。
- 服务重启时回收遗留 `running` Run；租约过期的 Run 不会原地继续，而是先记为 `interrupted`，再由新 Run 重试。

## 13. 兼容与迁移

### 13.1 现有任务

没有 Wave 的任务完全按当前方式工作。新增表和 API 不改变现有状态、排序、标签、评论、关系和会话绑定。

### 13.2 现有自动认领

当前项目自动化继续可用，但迁移期必须只有一个调度源拥有同一任务。“拥有调度权的 Wave”指状态为 `ready`、`running`、`waiting_review`、`blocked` 或 `paused` 的 Wave；`draft`、`completed`、`canceled` 不占用调度权：

- 有调度权 Wave 的任务只由 Wave Scheduler 推动；`paused` 也不能被旧 cron 绕过。
- 没有 Wave 的任务继续由旧 Codex cron 扫描和认领。
- `issue list` 返回紧凑的调度权 Wave 摘要，旧 Prompt 必须在认领前再次读取 Task 并跳过这类任务。
- 创建、恢复或结束一个调度权 Wave 时，在同一事务中触碰 Task `version`；旧 cron 使用先前版本认领会发生冲突。Wave 租约和 Task `version` 共同提供最终并发保护。

阶段二完成后，现有自动化 Prompt 改为通过 Wave API 获取 `execution` 工作，不再自行扫描全部 `todo`；兼容入口至少保留一个发布周期，随后删除重复的调度逻辑。

### 13.3 云端模式

Wave V1 不进入 Cloudflare Worker 和 D1。云端项目不展示 Wave，避免本地与云端产生两个 Wave 状态源。未来若需要云端共享 Wave，必须同时交付 D1 schema、revision 轮询事件、明确的单一调度所有者和本地 Executor 连接方式，不能只同步数据表。

### 13.4 OpenClaw 资产

迁移顺序：

1. 冻结远端 OpenClaw 的自动任务配置，不删除历史文件。
2. 运行一次性迁移命令，读取 Wave、Digest、Events、Policy 和 State。
3. 将原始内容导入为 Ingress Item / Artifact，并记录原路径和哈希。
4. 在 Taskboard 中重建需要继续推进的 Task 与 Wave。
5. 新旧链路并行验证至少两个计划周期。
6. 对比输入数量、去重率、Artifact、决策和任务推进结果。
7. 用户确认新链路覆盖核心能力后，再单独归档并关闭远端 OpenClaw。

任何迁移步骤都不直接删除远端数据。

## 14. 分阶段交付

以下四项是通用 Wave 引擎的技术拆分。面向咖啡资料库、小程序与 OpenClaw 退出的三阶段产品路线，见 `2026-08-22-coffee-catalog-wave-integration-design.md`：其阶段一复用本节 Wave 核心，阶段二以 Coffee Catalog 验证通用接入与执行闭环，阶段三完成业务消费和旧机制退出。两种拆分服务于不同层级，不改变当前 Wave Core V1 的实施范围。

### 阶段一：Wave 核心

- 本地 SQLite 数据表、领域方法、API、SSE 事件与 `taskctl wave`；云端通过 capability 隐藏 Wave。
- 任务详情显示 Wave 和 Run 轨迹。
- 支持手动创建、立即运行、暂停、恢复和人工 Gate。
- `manual`、`local` 与 `codex-research` 最小路径可用；Codex 进程控制复用 AI Chat 基础能力。
- 旧 Codex cron 跳过有活动 Wave 的任务，服务重启能够回收遗留 Run。

### 阶段二：执行闭环

- 接入现有 Codex 自动认领能力作为 `codex-task` Executor。
- `backlog → 用户批准 → todo → in_progress → in_review` 全链路可见。
- 任务依赖、branch/worktree 和版本规则保持不变。`codex-task` 使用任务已有的
  worktree/线程 workspace/项目 workspace 定位执行目录，但作为服务端独立
  ephemeral Run，不创建或恢复可见的 Codex 任务会话。

### 阶段三：通用接入

- 增加 `file` 与事件触发。
- 根据已经确认的真实来源，逐个增加 RSS、网页或其他 Provider。
- 只有当两个以上外部 Provider 出现重复配置需求时，才增加统一的连接器管理页面。

### 阶段四：OpenClaw 迁移与下线

- 导入历史资产并完成双轨验收。
- 形成归档清单、停用清单和恢复办法。
- 经用户确认后关闭远端 OpenClaw 服务；删除另行授权。

## 15. 验收标准

第一版满足以下条件才算完成：

1. 用户可以给一个现有 Task 创建 Research Wave。
2. 手动或计划 Tick 能创建唯一 Run，并在重复触发时避免并发执行。
3. Run 能消费至少一种 Ingress Item，生成可追溯 Artifact。
4. Delta 为零时不调用 Codex、不创建评论，只安排下一次运行。
5. Gate 可以要求用户决策，且不会自动把 `backlog` 移到 `todo`。
6. 用户批准后可以进入现有 Codex 执行链路，并最终停在 `in_review`。
7. Task 详情能看到每轮输入、产物、决策、错误和下一步。
8. 暂停 Wave 后不会继续计划运行；恢复后从保存的游标继续。
9. 一个 Input Provider 或模型认证失败不会导致 Taskboard HTTP 服务退出。
10. 无 Wave 的现有任务与项目行为保持不变。
11. 云端模式不显示或调用 Wave，现有 D1 看板行为不变。
12. 服务重启能把遗留 Run 记为 `interrupted`，且每个到期 Wave 最多立即补跑一次。
13. approve/reject 只能裁决一次，拒绝后 Task 状态不变且原因进入下一 Run 输入。

## 16. 关键产品决策

- **Wave 是 Task 的推进器，不是 Task 的替代品。**
- **Run 是审计记录，不是看板卡片。**
- **Artifact 保存机器产物，评论保存协作结论。**
- **Taskboard 是唯一业务状态源，Codex 与 Input Provider 都是适配器。**
- **自动化可以发现和准备，但受保护状态必须由用户批准。**
- **先集成研究与执行两条最小路径，再扩充具体平台连接器。**
- **Wave V1 本地优先；云端只有在数据、实时更新与调度闭环能同时交付时再启用。**
- **复用 AI Chat 的 Codex 运行控制，不复用聊天业务表。**
