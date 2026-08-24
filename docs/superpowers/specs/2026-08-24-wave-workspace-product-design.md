# Wave Workspace：轻量的长期信息收敛与 Idea 推进系统

**日期：** 2026-08-24

**状态：** 已完成架构收敛，待用户最终审阅

**适用范围：** dashi-taskboard 本地与工作区产品形态

**关联文档：**

- `docs/2026-08-24-idea-wave-product-prd.md`
- `docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md`
- `docs/superpowers/specs/2026-08-24-plugin-flow-observability-design.md`

## 1. 摘要

Wave Workspace 是一个面向长期主题的轻量信息加工与行动推进系统。它持续接收多个
上游数据源，以一波一波的方式把大量原始材料加工为较少的信号、洞察和 Idea，最后
将已经明确的 Idea 交给 Taskboard 执行。

它借鉴 OpenClaw 已经验证有效的机制：增量门控、阶段产物落盘、结构化沉淀、策略反馈、
低噪声运行和下一波自适应推进；但不复制 OpenClaw 的通用 Agent 平台、聊天网关、自由
工具市场、多 Agent 会话系统或任意工作流编排能力。

产品只保留五个核心概念：

```text
Workspace → Stage → Wave → Artifact → Gate
```

- Workspace 是长期主题及其工作语境；
- Stage 是稳定的加工位置；
- Wave 是一次有边界的增量加工；
- Artifact 是每个阶段留下的明确产物；
- Gate 决定哪些产物进入下一阶段或 Taskboard。

模型不是产品本身。第一版以 DeepSeek Harness Plugin 作为首选智能 Worker，通过统一的
`ModelHarness` 契约参与某一阶段的具体加工；阶段、状态、版本、来源关系、审批和 Task
推进始终由 Wave Workspace 掌握。现有 DeepSeek API 直连只保留为无工具、单轮加工的
受限降级执行器。

## 2. 产品定义

### 2.1 一句话定义

> Wave Workspace 把持续进入的上游材料，一波一波加工成越来越少、越来越明确、可以追溯的 Idea，并把成熟 Idea 交给 Taskboard 落地。

### 2.2 用户需要随时回答的问题

产品必须让用户不理解内部技术也能回答：

1. 上游最近进来了什么；
2. 这一波为什么启动；
3. 每个阶段具体留下了什么产物；
4. 哪些内容被去重、合并、淘汰或提升；
5. 本波之后，结论比之前清楚在哪里；
6. 下一阶段正在等待什么；
7. 某个 Idea 为什么值得进入 Taskboard；
8. 下一波会在什么条件下发生。

### 2.3 产品边界

Wave Workspace 不是聊天机器人，也不是通用自动化平台。它聚焦于一个明确闭环：

```text
长期来源
  → 增量采集
  → 结构化信号
  → 形成洞察
  → 收敛 Idea
  → 人工决定
  → Taskboard 执行
  → 执行反馈回流
```

用户可以在 Workspace 级管理跨项目来源，也可以在 Project 级维护专属主题和判断标准。
两者使用相同的 Stage、Wave、Artifact 和 Gate 机制，不建设两套产品。

产品不假设用户在开始时已经知道重点。真实起点是线索而不是主题：上游材料先进入
Workspace 的线索池（Clue Inbox），在未绑定任何主题的状态下积累；线索池经过发现
与聚类，浮现出候选主题；用户确认候选主题后，Stream 才诞生，其长期目标从候选
主题继承。因此"创建 Stream"是加工的结果，不是预先声明的输入。

## 3. 为什么当前 Flow 与 Wave 不成立

当前实现已经保存 Wave、Run、Ingress 和 Artifact，但产品表达仍然以内部运行结构为中心：

- Flow 把 Source、Research Wave、Gate 和 Task 等不同层次对象画成并列节点；
- 多次运行以重叠连线表现，无法说明每一波具体发生了什么；
- Artifact 折叠在 Run 下，以原始 JSON 展示，像调试日志而不是工作产物；
- 用户看到运行成功，却看不到输入如何减少、结论如何变清楚；
- 下一条 Wave 可以创建，但上一波产物如何成为下一阶段输入并不直观；
- Task 过早成为所有信息的容器，模糊探索阶段也被迫长成任务；
- 右侧详情、主图、底部波次选择器属于不同信息层级，却被平铺在同一页面。

因此问题不是画线不好看，而是产品对象和视觉层级错误。目标不应继续修补当前流程图，
而应建立以阶段产物为核心的工作台。

## 4. 从 OpenClaw 保留什么、删除什么

### 4.1 保留的机制

旧 Coffee Waves 证明了以下机制具有长期产品价值：

1. **Explore → Exploit → Elevate**：先扩大输入，再筛选利用，最后把学习写回策略；
2. **增量门控**：先判断是否有新价值，再决定 Micro-wave、Full-wave 或 Skip；
3. **阶段产物落盘**：输入工作集、抓取记录、结构化事件、Digest、Policy 分开保存；
4. **无增量也可审计**：Skip 或 Micro-wave 仍说明检查了什么及为何不继续；
5. **策略反馈**：来源质量、重复率和采用结果改变下一波的权重与阈值；
6. **每波闭环**：每一波都有输入、目标、处理、产物、判断和下一步。

旧机制的典型产物对应关系如下：

| 阶段 | 旧产物示例 | 新产品语义 |
| --- | --- | --- |
| 输入 | `inbox/.../*__url_workset.txt` | Source Batch / Input Set |
| 获取 | `fetch_log/.../*__fetch_log.jsonl` | Fetch Evidence |
| 结构化 | `events_daily/.../*__events.jsonl` | Signal Set |
| 提炼 | `reports/.../*__feedback_digest.md` | Insight Digest |
| 学习 | `policy/.../*__policy.json` | Strategy Patch |
| 复盘 | `reports/.../*__daily_review.md` | Wave Review |

### 4.2 明确删除的复杂度

第一版不复制以下 OpenClaw 能力：

- 多聊天渠道与消息路由；
- 通用 Agent 会话和人格系统；
- 任意工具发现、安装和授权市场；
- 多 Agent 自由协作网络；
- 模型自行发明或修改工作流；
- 通用 Cron 管理器和系统级 Gateway；
- 任意代码执行环境；
- 面向所有业务的工作流 DSL；
- 把聊天历史当作业务权威数据。

这些能力会扩大安全、权限、可恢复性和理解成本，却不直接帮助 Idea 收敛。

## 5. 核心概念与层级

```text
Workspace
├── Shared Sources
├── Clue Inbox（线索池：未绑定主题的材料与候选主题）
├── Workspace Streams
└── Projects
    ├── Project Sources
    ├── Streams
    │   ├── Stages
    │   │   └── Materialized Artifacts
    │   ├── Waves
    │   ├── Gates
    │   └── Strategy
    └── Tasks
```

### 5.1 Workspace

Workspace 是一个组织或个人的长期信息环境。它管理共享来源、跨项目 Inbox（线索池）、
运行总览和需要人工处理的 Gate。Workspace 可以直接承载尚未归属项目的 Stream。

Workspace 是产品的真正起点，它直接承载"什么都还不清楚"的状态：上游材料先进入
线索池，不绑定任何主题；线索池定期运行发现波，通过聚类与主题提取产出候选主题
Artifact；用户确认一个候选主题后，Stream 才诞生，其长期目标从候选主题继承。
线索池不是新的核心概念——候选主题是 Artifact，"成立为 Stream"是 Gate 决定，线索池
只是 Workspace 的 Inbox 状态。线索池阶段的产物在 Stream 诞生前先挂在 Workspace，
Stream 成立后继承其来源关系。

### 5.2 Project

Project 提供具体业务语境，包括关注的问题、专属来源、判断标准、阶段策略和最终 Task。
Project 不是执行流程的必要前提：早期信号可以先存在 Workspace，明确后再归入 Project。

### 5.3 Stream

Stream 是一个长期被维护的主题流，例如”咖啡用户需求””Taskboard 产品机会”或”竞品
变化”。它拥有稳定阶段和连续 Wave。Stream 比 Idea 更早出现，也比单个 Task 活得更久；
但它不是产品的起点——Stream 由线索池中确认的候选主题诞生，因此比”用户知道自己
关注什么”更晚出现。

### 5.4 Stage

Stage 是稳定的产物位置，不是一次运行状态。第一版固定五个主阶段：

```text
Sources → Signals → Insights → Ideas → Tasks
```

允许配置每个阶段的目标、输入来源、输出结构、模型、工具和 Gate 条件，但不允许任意添加、
删除或连线。固定骨架能保持产品一致，也避免演变成工作流编辑器。

### 5.5 Wave

Wave 是一次从触发到决策的完整推进。它可以跨越一个或多个相邻阶段，但必须有明确边界：

```text
Trigger → Input Snapshot → Work → Artifacts → Difference → Decision → Next Trigger
```

一次数据写入、一次模型调用或一次数据库事件都不是独立 Wave。一个 Wave 可以包含多个 Run，
但用户看到的波次数只按业务推进计算。

### 5.6 Artifact

Artifact 是产品中的一等对象，不是 Run 附件。每个 Artifact 必须包含：

- 所属 Stream、Stage 和 Wave；
- 类型和可读标题；
- 面向用户的内容；
- 来源 Artifact 或 Source Item；
- 产生方式和模型版本；
- 当前状态：active、superseded、rejected 或 promoted；
- 置信度、证据和不确定性；
- 版本与创建时间。

Artifact 默认不可原地覆盖。新一波修正旧结论时创建新版本，并把旧版本标为 superseded。

### 5.7 Gate

Gate 是阶段之间的明确决策，不是图上的装饰节点。Gate 支持：

- 批准进入下一阶段；
- 退回当前阶段补充；
- 合并多个 Artifact；
- 拆分为多个 Artifact；
- 暂停等待外部条件；
- 淘汰并保留理由；
- 将成熟 Idea 创建为 Task。

模型只能提出建议，不能绕过 Gate 改变 Task 状态。

## 6. Model Harness

### 6.1 定义

Model Harness 是把 DeepSeek、Codex 或其他模型包装成受约束执行器的适配层。模型负责
理解和加工，Harness 负责准备工作环境并把结果转换为产品可接受的结构。

第一版使用 DeepSeek Harness Plugin 作为首选实现。用户界面显示“DeepSeek Harness”，
内部仍使用 `ModelHarness` 契约，避免 Stream、Wave 和 Artifact 与单一模型绑定。

### 6.2 架构决策

Taskboard 和 DeepSeek Harness 的职责关系固定为：

```text
Wave Workspace
  产品界面、Stream、Stage、Artifact、Gate、Task
                    ↓ Stage Run
Wave Engine
  增量、调度、输入快照、状态、恢复、结果校验
                    ↓ ModelHarness 契约
Harness Executor Adapter
  启动或复用 Worker、创建 Session、传递权限和 Schema
                    ↓
DeepSeek Harness Plugin Worker
  Agent Loop、模型调用、受控工具、阶段加工
                    ↓ 结构化候选结果
Wave Engine
  保存 Artifact、Lineage，创建 Gate
```

Taskboard 数据库是唯一业务权威。Harness Session 是一次 Stage Run 的执行记录，可以用于
诊断和恢复模型上下文，但不作为 Stream、Artifact、Gate 或 Task 的事实来源。

不引入 LangGraph、Temporal、Dify、Mastra 或第二套工作流引擎。现有 Wave Engine 已具备
本地调度、Run、Artifact、租约和重启恢复基础；第一版只补齐 Stream/Stage 产品模型和
Harness 执行适配。只有真实运行证明现有恢复能力不足时，才重新评估底层运行框架。

### 6.3 DeepSeek Harness Plugin 形态

插件由两个互相独立的部分组成：

1. **Web Entry**：复用现有 `integrations/deepseek-harness`，在 Harness 侧栏打开当前
   Taskboard 的 Wave Workspace；
2. **Headless Worker**：由 Taskboard 按需启动或复用，不依赖 Harness Web 页面是否打开，
   通过 Harness JSON-RPC/SDK 接收 Stage Run 并返回结构化结果。

Web Entry 只负责入口和宿主体验；Headless Worker 才负责运行。关闭 DeepSeek Harness
桌面页面不会停止定时 Wave，也不会影响等待 Gate 的业务状态。

Taskboard 不把整个 Wave Engine 写成 Harness 插件。这样即使插件未安装、Harness 暂时不可用
或未来替换执行后端，历史产物、人工 Gate 和 Taskboard 仍然完整可用。

### 6.4 Harness 负责什么

每次 Stage Run 中，Harness 负责：

1. 接收 Wave Engine 给出的目标和只读输入快照；
2. 装配该阶段的系统指令、输出 Schema 和领域策略；
3. 向模型开放该阶段明确允许的工具；
4. 执行模型调用及受控的工具循环；
5. 要求模型返回结构化 Artifact、依据和建议；
6. 校验返回值是否符合 Schema；
7. 记录模型、版本、耗时、用量和工具调用摘要；
8. 将成功结果或明确失败交还 Wave Engine。

### 6.5 Harness 不负责什么

Harness 不得：

- 创建或删除 Stage；
- 修改 Stream 工作流；
- 直接写入权威业务表；
- 自行触发下一波；
- 直接批准 Artifact；
- 直接创建、移动或完成 Task；
- 在未授权阶段调用任意工具；
- 把模型对话当成最终产物。

### 6.6 Wave 专用工具

DeepSeek Harness Plugin 只向本次 Stage Session 注册以下领域工具：

| 工具 | 作用 | 数据权限 |
| --- | --- | --- |
| `wave_get_context` | 读取目标、策略、输入快照和输出 Schema | 只读本次 Run |
| `wave_search_artifacts` | 查询当前 Stream 的历史产物 | 只读、按 Stage 限制 |
| `wave_read_source` | 读取输入快照中已授权的原始来源 | 只读指定 Source |
| `wave_emit_artifact` | 提交一个候选 Artifact | 写入 Run 暂存区，不直接入业务库 |
| `wave_link_artifacts` | 声明来源、支持、反对、合并或替代关系 | 写入 Run 暂存区 |
| `wave_finish` | 提交摘要、不确定性、建议决定和下一波建议 | 结束本次 Stage Session |

这些工具通过 Taskboard 的受限 Run Token 调用内部 API。Token 只绑定一个 `runId`、一个
Stage 和一组可读对象，并在 Run 结束后失效。Harness 不获得 Taskboard 数据库文件权限。

`wave_emit_artifact` 和 `wave_link_artifacts` 只形成候选结果。Wave Engine 在 Session 完成后
统一做 Schema 校验并在事务中保存，避免模型完成一半时留下部分业务产物。

### 6.7 阶段工具边界

工具按阶段配置，而不是给模型一个全能工具箱：

| 阶段 | 典型允许工具 | 禁止能力 |
| --- | --- | --- |
| Sources | HTTP 获取、RSS、文件读取、已注册 Provider | 任意代码执行、业务写入 |
| Signals | 解析、去重、实体识别、证据引用 | 外部发布、Task 修改 |
| Insights | 检索已有 Artifact、比较、聚类、反证分析 | 改写来源、绕过证据 |
| Ideas | 约束检查、方案比较、风险分析 | 自动立项、自动承诺资源 |
| Tasks | 只读项目上下文、生成任务草案 | 自动批准、自动标记完成 |

### 6.8 Harness 输入输出契约

输入示例：

```json
{
  "stage": "insights",
  "objective": "从新增信号中形成可验证判断",
  "currentArtifacts": [],
  "newInputs": [],
  "strategy": {},
  "allowedTools": ["artifact.search", "source.read"],
  "outputSchema": "insight-set-v1"
}
```

输出示例：

```json
{
  "summary": "36 条信号归并为 3 个洞察",
  "artifacts": [],
  "relations": [],
  "rejectedInputs": [],
  "uncertainties": [],
  "recommendedDecision": "request_gate",
  "nextWaveProposal": {}
}
```

输出通过 Schema 校验只说明系统可读取，不表示内容正确。是否向前推进仍由规则或人工 Gate
决定。

### 6.9 三种执行后端

第一版保留统一契约下的三种执行方式，但不要求能力完全相同：

| 后端 | 定位 | 能力 |
| --- | --- | --- |
| `deepseek-harness` | 首选智能 Worker | 多轮 Agent、阶段工具、Session、可中断 |
| `deepseek-direct` | 降级路径 | 单轮 API、无工具、只处理已给定输入 |
| `local` | 确定性轻量处理 | Delta、去重、计数、无模型规则 |

某个 Stage 配置了必须使用的工具时，不允许静默从 Harness 降级到直连 API。页面应明确显示
“Harness 不可用”，由用户选择稍后重试或切换为能力足够的执行方式。

## 7. Wave Engine

Wave Engine 是小型、确定性的产品内核，不是 Agent。它只负责：

- 检查触发条件和输入增量；
- 创建不可变 Input Snapshot；
- 选择 Micro、Full 或 Skip 运行档位；
- 调用指定 Stage Runner 或 Model Harness；
- 保存 Run、Artifact 和 Lineage；
- 计算本波 Before / After；
- 创建 Gate 请求；
- 根据批准结果生成下一阶段输入；
- 安排下一次检查；
- 在失败后从已保存状态恢复。

### 7.1 三种运行档位

| 档位 | 使用条件 | 最小产物 |
| --- | --- | --- |
| Skip | 没有新输入且没有时间或策略触发 | Gate Check 记录 |
| Micro | 增量较小或只需低成本观察 | 短 Digest、差异、升级建议 |
| Full | 增量和预期价值足够 | 完整阶段 Artifact、Lineage、策略建议 |

Skip 不生成下游内容，但必须留下可读的检查说明，不显示为失败，也不制造 Task。

### 7.2 一次真实 Wave 的操作路径

```text
入口：Workspace / Project → 打开某个 Stream
  → 用户点击“运行一波”，或增量条件自动触发
  → Wave Engine 检查上次游标后的新 Source Items
  → 创建 Input Snapshot 和 Wave
  → Harness Executor Adapter 启动或复用 Headless Harness Worker
  → 为本 Stage Run 创建受限 Session 和短期 Run Token
  → Harness Plugin 通过 Wave 专用工具读取授权材料并提交候选结果
  → Harness 完成后，Adapter 返回结构化 Stage Result
  → Wave Engine 保存 Artifacts 与来源关系
  → 计算数量收敛和结论变化
  → 若需决策，创建 Gate；否则记录 Skip/Micro 结果
  → 页面实时出现本波结果和阶段计数变化
  → 用户批准后，promoted Artifacts 成为下一阶段输入
  → 成熟 Idea 经 Gate 创建原生 Task
```

### 7.3 策略更新

模型可以生成 Strategy Patch Artifact，例如来源权重、重复阈值、白名单、黑名单或主题权重。
Wave Engine 不直接应用建议；只有规则允许的低风险字段或人工批准的 Patch 才成为下一波策略。
每次策略变化保留版本，并可说明由哪些运行结果触发。

## 8. 产物收敛与来源关系

阶段之间不是文件搬运，而是带来源证明的收敛：

```text
128 Source Items
      ↓ 去重、过滤、实体化
36 Signals
      ↓ 聚类、交叉验证、反证
9 Insights
      ↓ 价值、约束和可行性判断
3 Candidate Ideas
      ↓ 人工 Gate
1 Approved Idea
      ↓ 拆解
3 Tasks
```

数量不要求每波都严格减少。例如新来源可能增加，但向后阶段的 active Artifact 应呈总体收敛。
系统同时显示绝对数量、增量数量和转化原因，不用一个虚构的“清晰度百分比”代替事实。

### 8.1 Lineage

每个提升、合并、拆分和否定都写入明确关系：

- derived_from：由上游材料形成；
- supports / contradicts：支持或反对；
- merges：多个对象合并；
- splits_into：一个对象拆分；
- supersedes：新版本替代旧版本；
- promotes_to：经 Gate 进入下一阶段；
- creates_task：Idea 创建 Task。

默认界面只显示关键来源摘要；完整 Lineage 在 Artifact 详情中展开。

## 9. 前端产品设计

### 9.1 一级入口

顶部保留看板、列表、甘特图和项目文档；将当前 `Flow` 重构为 `Waves` 或“波次工作台”。
入口在 Workspace 和 Project 都可使用：

- Workspace 视图聚合跨项目 Stream、共享来源和待处理 Gate；
- Project 视图只显示该项目的来源、Stream、Idea 和 Task；
- 二者使用同一个界面模型，通过范围筛选切换。

### 9.2 主视图：阶段产物工作台

主视图不画自由拓扑，以横向阶段和纵向产物卡片为主体：

```text
┌ Sources 128 ─┬ Signals 36 ─┬ Insights 9 ─┬ Ideas 3 ─┬ Tasks 1 ┐
│ 本波 +24     │ 本波 +11    │ 本波 +3     │ 本波 +1  │ 本波 +1 │
│              │              │              │           │         │
│ 来源分组     │ 信号卡片     │ 洞察卡片     │ Idea 卡片 │ Task卡片│
│ 获取状态     │ 证据/重复    │ 支持/反证    │ Gate状态  │ 执行状态│
└──────────────┴──────────────┴──────────────┴───────────┴─────────┘
```

阶段是稳定位置，Artifact 卡片是可操作对象。连线只在用户选择单个 Artifact 并查看来源时出现，
不在默认状态展示所有关系。

### 9.3 波次时间轴

页面底部或顶部提供真实 Wave 时间轴：

```text
当前状态 | Wave #12 · 08/24 20:14 | Wave #11 · 18:02 | Wave #10 · 昨天
```

选择某次 Wave 后，阶段结构不改变，只叠加该波次的差异：

- 本波新增、更新、淘汰和提升数量；
- 本波经过的阶段；
- 每阶段输入和输出；
- 本波 Gate 决策；
- 下一波建议。

两次 Wave 可以进入对比模式，比较产物和策略变化，不同时叠加四套路径线。

### 9.4 Wave 详情

Wave 详情以业务变化为中心：

```text
为什么运行
  新增 24 条来源，其中 8 条来自新增数据源

这一波发生了什么
  24 → 去重 9 → 拒绝 4 → 形成 11 条信号
  11 → 合并为 3 条洞察
  3 → 推荐 1 个 Idea 进入人工判断

留下的产物
  11 条 Signal、3 条 Insight、1 个 Idea Proposal、1 个 Strategy Patch

需要你的决定
  批准 Idea / 退回补证据 / 暂停观察 / 淘汰

下一波
  若两个指定来源出现新证据，或 7 天后再次检查
```

模型调用、工具日志、原始 JSON 和数据库事件放在“运行诊断”二级区域。

### 9.5 Artifact 详情

Artifact 必须按业务类型渲染，至少显示：

- 一句话结论；
- 关键字段；
- 支持证据和反对证据；
- 来源数量与来源入口；
- 本波相对上一版本的变化；
- 当前状态与 Gate 结果；
- 可执行动作。

第一版不再把原始 JSON 作为默认产物界面。JSON 仅作为开发诊断视图。

### 9.6 真实运行反馈

用户点击“运行一波”后，页面逐步显示真实阶段，而不是播放预制动画：

```text
检查增量 → 锁定 24 条输入 → 分析中 → 已生成 11 条信号
→ 正在形成洞察 → 等待人工决定
```

每个状态来自后端真实事件。刷新或重启后能够恢复到当前状态。

## 10. Taskboard 的角色

Taskboard 继续承接最终行动，不承担早期材料和模糊判断：

- Source、Signal、Insight 和 Candidate Idea 留在 Wave Workspace；
- 只有通过 Gate 的 Approved Idea 才能创建 Task；
- 创建 Task 时保存 Idea 快照、来源链接和验收建议；
- 一个 Idea 可以拆分多个 Task；
- Task 的执行结果可以作为新 Source Item 回流原 Stream；
- 看板、列表、甘特图和现有任务详情继续使用原生 Task 数据。

因此 Wave Workspace 回答“为什么做、如何逐渐明确”，Taskboard 回答“谁来做、做到什么
程度、如何验收”。

## 11. 数据模型方向

本设计优先复用现有 `task_waves`、`wave_runs`、`wave_artifacts` 和
`wave_ingress_items`，但需要解除 Wave 必须从属于 Task 的产品假设。目标模型为：

| 对象 | 关键关系 |
| --- | --- |
| workspace_streams | 属于 Workspace，可选属于 Project |
| stream_stages | 属于 Stream，对应固定 Stage 定义和配置 |
| waves | 属于 Stream，保存触发、范围、状态和前后差异 |
| wave_runs | 属于 Wave 和 Stage，保存执行快照 |
| artifacts | 属于 Stream、Stage、Wave 和 Run |
| artifact_links | 保存来源、支持、反对、合并、替代和提升关系 |
| gates | 属于 Wave 和阶段边界，保存建议与人工决定 |
| stage_strategies | 保存版本化的阶段策略 |

具体迁移方式在实施计划前另行核对现有 schema，不在产品设计阶段提前决定新建还是扩展表。
既有 Task Wave 历史必须继续可读，但不在第一阶段伪造其不存在的阶段来源。

## 12. 调度、错误与恢复

### 12.1 调度

每个 Stream 支持三种触发：

- 手动运行；
- 数据源出现增量；
- 到达轻量检查时间。

第一版不提供通用 Cron 编辑器。用户只选择“手动”“有新增时”“每日/每周检查”等产品化
选项，系统转换为内部计划。

### 12.2 错误表达

错误归属到明确阶段：

- Source 获取失败：保留成功输入，显示失败来源和原因；
- Model Harness 失败：不保存半成品 Artifact，Run 可重试；
- 输出 Schema 不合格：显示为“产物格式未通过”，不伪装成业务失败；
- Gate 冲突：保留原决定，请用户基于最新版本重新确认；
- Task 创建失败：Approved Idea 保持可用，可从同一 Gate 重试。

### 12.3 恢复

Wave 的输入快照、Run 状态和已完成 Artifact 必须落库。服务重启后：

- 已完成 Stage 不重复执行；
- 正在执行且失去租约的 Run 标为 interrupted；
- 用户可以从失败 Stage 重试；
- 重试不会重复提升同一 Artifact 或创建重复 Task。

## 13. 配置体验

第一版配置一个 Stream 只需要：

1. 名称和长期目标（在真实入口中，二者从确认的候选主题继承，不需要从头手填）；
2. 选择 Workspace 或 Project；
3. 选择数据源；
4. 为五个固定 Stage 选择默认或自定义目标；
5. 选择每阶段模型和允许工具；
6. 选择触发方式；
7. 选择哪些 Gate 必须人工确认。

系统提供“产品研究”“资料追踪”和“长期知识维护”等少量模板，但模板只是预设，不是插件
或 DSL。

## 14. 第一版范围

第一版直接以"Project 中创建 Stream"作为简化入口，证明 Stream 之后的收敛主路径；
线索池 → 候选主题 → Stream 诞生的真实入口属于后续工作。第一版允许直接创建
Stream，不等于产品假设用户在开始时已明确主题。

第一版只证明一条完整而真实的主路径：

```text
Project 中创建 Stream
  → 添加手动输入与一个真实数据源
  → 运行一波
  → 形成 Signal、Insight 和 Idea Proposal
  → 页面按阶段显示真实产物及数量收敛
  → 用户批准 Idea
  → 创建原生 Task
  → Task 可反查原 Wave 和关键证据
```

第一版包括：

- Project 与 Workspace 范围切换；
- 固定五阶段工作台；
- 手动触发和一种真实增量来源；
- 一个 DeepSeek Harness Plugin Headless Worker；
- Harness 侧栏中的 Wave Workspace 入口；
- `deepseek-harness`、`deepseek-direct` 与 `local` 统一执行契约；
- 六个受 Run Token 约束的 Wave 领域工具；
- 每阶段受控工具配置；
- Artifact 类型化展示；
- 单次 Wave 和两次 Wave 对比；
- 人工 Gate；
- Approved Idea 创建 Task；
- 真实运行状态和重启恢复。

第一版不包括：

- 自定义阶段和自由连线；
- 线索池与候选主题发现（Stream 从材料中诞生，而不是先声明 Stream）；
- 通用多 Agent 系统；
- 聊天渠道和消息网关；
- 插件市场；
- 云端分布式调度；
- LangGraph、Temporal、Dify、Mastra 或其他工作流内核迁移；
- 全自动批准 Idea；
- 任意脚本执行；
- 同时交付多个垂直模板。

## 15. 验收标准

产品完成后，用户应能在真实界面验证：

1. Workspace 和 Project 都能进入同一个波次工作台；
2. 两小时内发生两次 Wave 时，用户能单独查看每次结果；
3. 每次 Wave 都能看到输入、阶段产物、淘汰项、提升项和下一步；
4. 阶段之间显示明确的数量收敛，而不是重叠运行线；
5. 每个 Artifact 能反查来源和生成它的 Wave；
6. 第二波能明确读取第一波已批准产物和最新策略；
7. DeepSeek Harness 失败不会留下半成品 Artifact，也不会改变 Gate 或 Task 状态；
8. 用户批准一个真实 Idea 后，Taskboard 出现原生 Task；
9. Task 能返回原 Idea、Wave 和关键证据；
10. 服务重启后未完成 Wave 和历史产物仍可查看；
11. 不理解 Run、Event、JSON 或模型调用的用户，也能说清每一波发生了什么；
12. 页面中显示的数量全部来自真实数据，不创建演示波次混入生产历史。
13. 关闭 Harness Web 页面后，已调度 Wave 仍可由 Headless Worker 运行；
14. Harness Session 只能读取本次 Run 授权的数据，不能直接修改 Taskboard 业务状态；
15. Harness 不可用且阶段需要工具时，系统明确等待重试，不静默降级为能力不足的单轮调用。

## 16. 成功标准

第一版不以“支持多少模型、工具和流程”为成功标准，而以主路径是否成立判断：

- 用户能够长期把上游材料放进一个 Stream；
- 每一波都留下可读、可复用、可追溯的阶段产物；
- 越接近 Task，活跃对象总体越少、语义越明确；
- 用户能理解任意两波之间发生了什么变化；
- 成熟 Idea 能自然进入现有 Taskboard；
- 更换 Model Harness 不改变产品的业务状态和历史。

## 17. 后续演进原则

只有真实使用证明需要时才扩展：

1. 至少两个领域需要不同阶段后，才考虑可配置 Stage；
2. 至少两个 Harness 共享稳定接口后，才建设模型注册表；
3. 至少三个外部来源需要同类认证后，才抽象 Provider 管理；
4. 只有人工 Gate 成为明确瓶颈后，才讨论低风险自动批准；
5. 只有单机调度无法满足真实负载后，才考虑独立 Runner 或消息队列；
6. 不因”像 OpenClaw”而添加聊天、多 Agent、插件市场或 Gateway；
7. 只有真实使用证明”开始时不知道主题”是普遍起点、手动声明 Stream 成为摩擦后，
   才建设线索池与候选主题发现；在此之前保留直接创建 Stream 的简化入口。

目标始终是让信息持续向明确行动收敛，而不是建设一个能力最多的 Agent 平台。
