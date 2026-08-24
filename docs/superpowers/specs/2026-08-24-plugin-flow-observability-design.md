# 插件化业务运行图与全链路留痕设计

**日期：** 2026-08-24

**状态：** 已按架构评审收敛，待实施确认

**适用范围：** dashi-taskboard 本地运行形态

**关联设计：** `2026-08-22-wave-taskboard-integration-design.md`、`2026-08-22-coffee-catalog-wave-integration-design.md`

## 1. 摘要

Taskboard 已经有两类真实能力：

- Task 保存业务承诺、负责人、优先级和工作状态；
- Wave 在 Task 内持续收集输入、运行 Executor、产生 Artifact，并通过人工审批推进
  Task。

现在缺少的是位于二者之上的只读业务视角：一条线索从哪里进入，经过哪些插件和
处理步骤，由什么触发，在哪一波被推进，如何变成候选、提案和 Task，以及所有变化
是否已经通知到飞书。

本设计增加 **业务运行图（Flow）**，但不增加新的工作流执行引擎：

- `FlowDefinition` 声明业务理论上如何运转；
- `FlowPulse` 表示一次真实触发形成的一波推进；
- `FlowEvent` 保存不可变的运行事实；
- `FlowEventReference` 保存事实涉及的输入、输出和受影响对象；
- `FlowLineageLink` 保存对象之间明确的演进关系；
- `NotificationDelivery` 保存这些事实如何被飞书通知；
- “某个对象的完整 Trace/Journey”由查询层按 Event 和 Lineage 动态生成，不单独
  保存为需要维护状态的实体。

核心原则是：

> Task/Wave 负责执行，Flow 负责解释；业务数据只存一份，来源关系显式留痕。

这样既保留原本的任务管理能力，又能从全局看到业务被一波波推进，同时避免形成
Task、Wave 之外的第三套状态机。

## 2. 问题、目标与范围

### 2.1 当前问题

现有信息分散在三个局部界面：

1. 看板、列表、Dashboard 和甘特图展示 Task；
2. Task 详情中的 Wave 区域展示单个 Wave、Run 和 Artifact；
3. Coffee Catalog、Recipe 和其他插件保存自己的领域数据。

这些数据没有消失，但缺少统一的关联和来源解释。用户需要分别打开多个界面，仍然
难以回答：

- 当前整个业务正在流向哪里；
- 哪一环积压、等待或失败；
- 这次处理了多少线索，最后留下多少候选；
- 某个 Task 是由哪些线索、Artifact 和人工决定演进而来；
- 某次变化是否已经通知到飞书。

### 2.2 产品目标

第一版必须做到：

1. 用一张只读图展示完整业务拓扑及边的触发条件；
2. 在图上叠加最近一波和历史波次的实际运行路径；
3. 从数据源开始，留存每一步的输入、输出、触发者、摘要和原对象引用；
4. 支持多条线索汇聚为一个候选，也支持一个对象拆分为多个下游对象；
5. 从任意 Task 反查来源线索、经过的 Pulse、Artifact 和人工决定；
6. 从图上的 Task 节点回到原看板或 Task 详情继续管理；
7. 插件升级或缺失后，历史拓扑和有限证据仍可阅读；
8. 所有成功写入的 Flow Event 都能追踪其飞书通知归属和结果；
9. 不改变尚未接入 Flow 的 Task、Wave 和插件行为。

### 2.3 原任务数据如何保留

Flow 不迁移、不复制，也不替代现有 Task 表：

- 看板、列表、Dashboard、甘特图和 Task 详情继续使用原 Task 数据；
- Flow 只通过 `FlowEventReference(type=task, id=<taskId>)` 引用 Task；
- Task 的状态修改仍在原 Task/Wave 入口发生；
- Flow 页面点击 Task 后进入原 Task 详情；
- 删除或归档 Task 不删除 Flow 历史，只使引用回退到当时保存的有限快照；
- 上线前已经存在、且没有来源事实的 Task 不伪造历史 Lineage，仍在原任务视图可见。

因此 Flow 是任务管理之上的解释层，不是新的任务列表。

### 2.4 非目标

第一版明确不做：

- 可视化流程编辑器、用户自定义节点和连线；
- 通用工作流 DSL 或统一插件执行器；
- Flow 页面内批准、拒绝、重试或修改 Task 状态；
- 分布式事务、Saga、通用补偿框架或外部消息队列；
- 多通知渠道、通知规则编辑器或用户订阅系统；
- 飞书入站、飞书审批回写、DM、多群路由或 Agent 会话；
- 将 OpenClaw Gateway 变成 Taskboard 的运行依赖；
- 为历史 Task 猜测或批量生成并不存在的来源关系；
- 在只有一个真实流程时建设通用自动布局平台和跨 Flow 搜索平台。

## 3. 核心概念

| 概念 | 含义 | 是否业务权威 |
| --- | --- | --- |
| Task | 需要完成的业务承诺及状态 | 是 |
| Wave | Task 内的持续收集、执行、产物和审批闭环 | 是 |
| FlowDefinition | 一个插件声明的完整业务拓扑 | 否，只读说明 |
| FlowPulse | 一次触发形成的一波推进 | 否，运行分组 |
| FlowEvent | 某节点实际发生的不可变事实 | 否，事实账本 |
| FlowEventReference | Event 的输入、输出或受影响对象 | 否，轻量引用 |
| FlowLineageLink | 两个业务对象明确的演进关系 | 否，来源证据 |
| FlowJourney | 围绕某个对象动态查询出的完整路径 | 否，不落库 |
| NotificationDelivery | 一条即时卡片或一份 Pulse 摘要的投递状态 | 否，出站状态 |

### 3.1 为什么不持久化 Trace

实际业务天然存在汇聚和拆分：

```text
线索 A ─┐
线索 B ─┼→ 候选 C → 提案 D → Task T
线索 C ─┘
```

如果为每条线索建立 Trace，就必须决定下游 Task 属于哪条 Trace，或者继续设计 Trace
的合并、拆分和状态迁移。这会形成第二套工作流模型。

本设计不创建 `flow_traces` 和 `flow_trace_links`。用户查看 Task T 时，查询层以
`task:T` 为中心，通过 Lineage 向上游和下游展开，再关联相关 Event、Pulse 和拓扑，
生成 `FlowJourney`。Journey 是可重复计算的视图，不需要额外维护生命周期。

### 3.2 Pulse 与 Event 的区别

- Pulse 回答“这一波为什么开始、推进了哪些对象、整体产出如何”；
- Event 回答“某个节点在某时刻实际发生了什么”；
- Lineage 回答“一个输出具体由哪些输入演进而来”。

一次 Wave Run 通常对应一个 Pulse；同一 Pulse 可以包含多个节点、多个 Event 和多个
业务对象。

## 4. 第一阶段真实操作路径

第一阶段只证明一条纵向闭环，不同时建设多个插件流程。

### 4.1 用户入口到可观察结果

```text
入口：Taskboard 顶部视图切换器 → Flow
  → GET /api/flows/research-execution/view
  → FlowQueryService 返回定义、最近 Pulse、节点统计和当前选中详情
  → Web 显示 Research → Gate → Task 的完整拓扑

动作：用户向 Research Wave 手动输入线索
  → POST /api/waves/:waveId/ingest
  → WaveService.ingest()
  → WaveStore.ingest() 在现有 SQLite 事务中同时写入 ingress、Pulse、Event、Reference
  → COMMIT 后 EventHub 发布 flow.event.created
  → Flow 页面出现从来源节点进入 Research Wave 的推进动画
  → 普通变化进入本 Pulse 的飞书摘要

动作：Wave Run 生成 proposal Artifact
  → WaveStore.finishRun() 在同一事务写入 Run/Artifact 与对应 Event/Reference/Lineage
  → Flow 图推进到人工 Gate，并在右侧显示输入、输出和证据摘要

动作：用户在原 Wave 界面批准 promote_task
  → POST /api/waves/:waveId/approve
  → WaveService.approve() → WaveStore.reviewRun()
  → 同一事务更新 Wave/Run/Task，并写入 approved Event、proposal → Task Lineage、
    飞书即时通知 Delivery
  → COMMIT 后 SSE 刷新 Flow
  → Task 节点显示 todo，点击后进入原 Task 详情
  → 飞书收到批准和 Task 推进卡片
```

### 4.2 真实现有连接点

| 现有边界 | 当前组件/文件 | 第一阶段接入点 |
| --- | --- | --- |
| Wave HTTP | `server/app.mjs` | 继续调用 `waves.ingest/approve/reject` |
| Wave 编排 | `server/waves/service.mjs` | 保持校验、执行和返回对象职责 |
| Wave 事务 | `server/waves/store.mjs` | 在 `ingest/claimRun/finishRun/reviewRun` 已有事务内追加 Flow 事实 |
| Task 数据 | `server/database.mjs` | 继续作为 Task 唯一权威；只有携带明确 Flow 上下文的独立 Task 操作才由 Task Adapter 记录 |
| SSE | `server/app.mjs` 中 `EventHub` | 事务提交后增加 Flow 定位事件 |
| Web 入口 | `web/src/App.tsx` | 增加并列的只读 `flow` 视图 |
| 本地配置 | 现有 env 加载链路 | 读取飞书 webhook 和签名密钥，不写数据库 |

这条路径同时证明：入口、用户动作、数据变化、事务边界、界面结果和飞书结果。实现
阶段先让这条主路径工作，再根据直接验证结果扩展。

## 5. 职责、分层与依赖方向

### 5.1 Task、Wave、Flow 的边界

| 模块 | 负责 | 不负责 |
| --- | --- | --- |
| Task | 业务状态、负责人、优先级、描述和关系 | 跨插件拓扑与来源推导 |
| Wave | 调度、Run、Artifact、审批和 Task 推进 | 全局业务图与飞书投递 |
| Flow | 拓扑快照、事实、来源关系和只读查询 | 执行插件、修改 Task/Wave |
| Notification | 将已提交事实发送到飞书 | 影响业务事务或决定状态 |

### 5.2 分层

```text
┌──────────────────────────────────────────────────────────┐
│ Presentation                                             │
│ FlowView：拓扑画布 + 右侧详情 + Pulse 条                 │
└──────────────────────────▲───────────────────────────────┘
                           │ read-only HTTP + SSE
┌──────────────────────────┴───────────────────────────────┐
│ Query / Projection                                       │
│ FlowQueryService：Map、Pulse、Journey、Event、通知状态   │
└──────────────▲────────────────────────────▲──────────────┘
               │                            │
┌──────────────┴──────────────┐  ┌──────────┴─────────────┐
│ Flow Observation Domain    │  │ Notification            │
│ Definition/Pulse/Event/    │  │ Outbox/Renderer/Feishu  │
│ Reference/Lineage          │  │ Dispatcher              │
└──────────────▲──────────────┘  └──────────▲─────────────┘
               │                            │
┌──────────────┴────────────────────────────┴─────────────┐
│ Recording Adapters / Existing Transaction Owners        │
│ WaveStore / TaskboardDatabase / external adapters       │
└──────────────────────────▲───────────────────────────────┘
                           │
┌──────────────────────────┴───────────────────────────────┐
│ Existing Business Modules                               │
│ Task / Wave / Recipe / Extension                         │
└──────────────────────────────────────────────────────────┘
```

依赖规则：

1. Task/Wave 不依赖 Flow 查询和 UI；
2. 已接入流程的本地 Store 可以在自己的事务内调用窄接口 `appendFlowFacts`；
3. Flow Domain 不调用 Task/Wave 改状态；
4. Query 层可以读取 FlowStore 和原业务只读查询，但不能写业务表；
5. Notification 只读取已提交 Delivery 和 Event，不反向依赖业务服务；
6. 前端只消费统一 DTO，不读取 Coffee、Recipe 等插件私有表。

实现连接采用可选注入：`WaveStore` 在已有事务内调用由服务组装层注入的
`WaveFlowRecorder`；Recorder 把已知业务结果映射为 facts，并使用同一个 SQLite
connection 写入。未注册该 Flow 时不注入 Recorder，原 Wave 路径保持不变。这里不引入
全局事件总线或通用事务框架。

### 5.3 建议模块

```text
server/flows/
  domain.mjs                # 模型校验和稳定枚举
  definitions.mjs           # 内置 Flow 定义及版本快照
  recorder.mjs              # 生成待写入的 Flow facts，不自行开启嵌套事务
  store.mjs                 # Flow 表读写，支持使用调用方当前 SQLite 事务
  query-service.mjs         # Map/Pulse/Journey/Event DTO
  reference-resolver.mjs    # 内部跳转与外部安全链接
  adapters/
    task.mjs                # 非 Wave 导致的独立 Task 事实
    wave.mjs                # Wave 事实映射和唯一事件所有权
  notifications/
    dispatcher.mjs          # 领取并投递 ready Delivery
    renderer.mjs            # 安全摘要 → 飞书卡片
    feishu-webhook.mjs      # 唯一渠道

web/src/flows/
  api.ts
  types.ts
  FlowView.tsx
  FlowCanvas.tsx
  FlowDetailPanel.tsx
  FlowPulseStrip.tsx
```

第一版不创建 `FlowCatalog`、`TraceInspector`、`LineageGraph` 等相互独立的产品页面；
相关能力都放在 `FlowView` 的不同选择状态中，待第二条真实流程接入后再判断是否拆分。

## 6. FlowDefinition 与插件边界

### 6.1 一个 Flow 只有一个拓扑拥有者

Provider、Executor、Recipe 和 Extension 可以继续使用各自现有插件注册机制，但不各自
提交一小段图。一个 Flow 插件负责组装完整拓扑，并引用其他插件暴露的稳定能力 ID：

```text
Provider capability ─┐
Executor capability ─┼→ FlowDefinition（唯一拓扑拥有者）
Recipe capability ───┘
```

这样不需要设计图片段合并、节点覆盖、连线冲突和多个插件版本组合规则。

### 6.2 定义模型

```ts
interface FlowDefinition {
  pluginId: string;
  flowId: string;
  version: number;
  title: string;
  description?: string;
  nodes: FlowNodeDefinition[];
  edges: FlowEdgeDefinition[];
}

type FlowNodeRole = "source" | "process" | "gate" | "task" | "output";

interface FlowNodeDefinition {
  id: string;
  role: FlowNodeRole;
  title: string;
  description?: string;
  capabilityId?: string;
  trigger: {
    type: "event" | "schedule" | "manual" | "upstream";
    description: string;
  };
  inputTypes: string[];
  outputTypes: string[];
}

interface FlowEdgeDefinition {
  id: string;
  from: string;
  to: string;
  condition: "always" | "success" | "failure" | "approved" | "rejected" | "no_change";
  label?: string;
}
```

节点不保存像素坐标。第一版前端按定义顺序、节点角色和连线关系做确定性分列；不先
自研通用自动布局引擎。第二条真实流程出现复杂汇聚或分支后，再通过 UI 技术验证决定
是否引入维护中的图布局库。

### 6.3 注册与版本

服务启动时校验并保存当前完整定义：

- `(flowId, version)` 唯一；
- 节点 ID 在 Flow 内唯一；
- 连线必须指向存在的节点；
- 至少存在一个 source 或可触发入口；
- 节点语义或连线变化必须增加版本；
- 纯文案变化可以不升版本；
- 同一版本内容哈希不允许发生变化。

第一阶段只有一个内置 `research-execution` 定义，使用内部注册接口。等第二个独立
Flow 证明协议能够复用后，再把它稳定为对外插件贡献协议，避免过早冻结接口。

历史 Event 和 Pulse 始终引用保存的定义版本。插件升级、停用或缺失后，旧定义仍可
只读展示。

## 7. Event 所有权与记录规则

### 7.1 一个业务事实只有一个语义拥有者

| 业务事实 | 唯一记录者 | 不再重复记录者 |
| --- | --- | --- |
| Wave 收到输入 | Wave Adapter，在 `WaveStore.ingest` 事务内 | Provider、Task Adapter |
| Wave Run 开始及其引起的 Task 状态变化 | Wave Adapter，在 `claimRun` 事务内 | Task Adapter |
| Run 完成和 Artifact 生成 | Wave Adapter，在 `finishRun` 事务内 | Recipe、Executor |
| Wave 审批及其引起的 Task 推进 | Wave Adapter，在 `reviewRun` 事务内 | Task Adapter |
| Recipe 内部步骤 | Recipe Adapter，只记录步骤级事实 | Wave Adapter 不展开相同步骤 |
| 带明确 Flow 上下文、且脱离 Wave 的独立 Task 操作 | Task Adapter | Wave Adapter |
| 外部系统返回的领域结果 | 对应 Extension Adapter | 通用 Flow 核心 |

同一次操作可以产生不同语义的多个 Event，例如 `wave.review.approved` 和
`task.promoted`，但它们由同一个事务拥有者一次性写入，其他 Adapter 不再观察后重复
补写。

### 7.2 Event 名称与幂等键

Event 同时包含：

- `name`：稳定业务语义，例如 `wave.ingress.received`、`wave.run.started`、
  `wave.review.approved`、`task.promoted`；
- `type`：用于通用展示的有限状态类型；
- `eventKey`：由语义拥有者产生的确定性幂等键。

示例：

```text
wave-ingress:<ingressItemId>:received
wave-run:<runId>:started
wave-run:<runId>:finished
wave-review:<runId>:approved
task:<taskId>:version:<version>:promoted
```

FlowStore 对 `(flow_id, event_key)` 建唯一约束。重试同一业务写入不会产生重复 Event。

## 8. 运行时模型

### 8.1 FlowPulse

```ts
interface FlowPulse {
  id: string;
  pulseKey: string;
  flowId: string;
  flowVersion: number;
  trigger: {
    type: "schedule" | "event" | "manual" | "upstream";
    ref?: string;
  };
  summary?: string;
  startedAt: string;
  finishedAt?: string;
  outcome?: "succeeded" | "failed" | "partial";
}
```

Pulse 是运行分组，不是调度器：

- Wave Run 使用 `wave-run:<runId>`；
- 外部批次使用插件提供的稳定 batch ID；
- 单次人工输入没有上游批次时使用该次写入的稳定 operation ID；
- Recipe Step 复用所属 Wave Run 的 Pulse；
- 手动 ingest Pulse 在输入提交后即可关闭；后续 Wave Run 使用新的 Pulse，并通过
  input Reference 和 Lineage 关联实际消费的 ingress，不强行共用一个 Pulse；
- Run 需要人工审批时，其 Pulse 在 `finishRun` 后保持打开并记录 waiting，直到
  `reviewRun` 批准或拒绝后关闭；无需审批的 Run 在 `finishRun` 时关闭；
- `outcome` 只是业务拥有者提交的展示摘要，不反向决定 Wave 或 Task 状态。

### 8.2 FlowEvent

```ts
type FlowEventType =
  | "received"
  | "started"
  | "succeeded"
  | "failed"
  | "waiting"
  | "approved"
  | "rejected"
  | "canceled";

interface FlowEvent {
  id: string;
  pulseId: string;
  flowId: string;
  flowVersion: number;
  nodeId: string;
  name: string;
  type: FlowEventType;
  eventKey: string;
  triggerType: "event" | "schedule" | "manual" | "upstream";
  triggerRef?: string;
  actor?: string;
  summary: string;
  error?: { code?: string; message: string };
  notificationDeliveryId: string;
  occurredAt: string;
}
```

Event 写入后不更新、不删除。Pulse 的完成摘要和 Delivery 状态可以更新，但不得修改
Event 所表达的业务事实。

### 8.3 FlowEventReference

```ts
interface FlowEventReference {
  id: string;
  eventId: string;
  role: "input" | "output" | "affected";
  type: "task" | "wave" | "run" | "artifact" | "external" | "file";
  refId: string;
  label: string;
  pluginId?: string;
  url?: string;
  contentType?: string;
  contentHash?: string;
  metadata?: Record<string, string | number | boolean | null>;
  snapshot?: Record<string, unknown>;
}
```

Reference 同时承担定位和有限历史证据：

- 本地对象保存稳定 ID；
- 外部对象保存插件 ID、业务 ID 和允许展示的 URL；
- 大文本、文件和完整响应继续保存在 Artifact 或插件领域库；
- Flow 只保存摘要、内容哈希和必要的白名单快照；
- 凭证、完整请求头、Prompt 全文和内部绝对路径不得进入快照。

### 8.4 FlowLineageLink

```ts
type FlowLineageRelation =
  | "derived_from"
  | "deduplicated_from"
  | "clustered_from"
  | "proposed_from"
  | "promoted_to"
  | "merged_into"
  | "split_into"
  | "supplemented_by"
  | "published_as";

interface FlowLineageLink {
  id: string;
  pulseId: string;
  eventId: string;
  from: { type: string; id: string; pluginId?: string };
  to: { type: string; id: string; pluginId?: string };
  relation: FlowLineageRelation;
  summary?: string;
  createdAt: string;
}
```

Lineage 必须由理解业务语义的 Adapter 显式写入。Flow 核心不能根据同一 Event 的所有
输入和输出自动做笛卡尔积，否则会制造错误来源关系。

对象自身的状态变化由 Event 表达，不为 `Task(backlog) → Task(todo)` 创建指向自己的
Lineage；提案和 Task 之间可以记录 `proposal → Task promoted_to`。

### 8.5 FlowJourney 查询投影

```ts
interface FlowJourney {
  center: ResolvedReference;
  upstream: LineageNode[];
  downstream: LineageNode[];
  events: FlowEventView[];
  pulses: FlowPulseView[];
  definitionVersions: FlowDefinitionView[];
}
```

默认只展开三层来源关系。用户继续点击节点时按需查询，既支持多入边和多出边，也避免
一次加载整个历史图。

### 8.6 最低证据契约

| 节点角色 | 必须留存 | 仅保存引用即可 |
| --- | --- | --- |
| source | 来源类型、稳定 ID、观察时间、标题、URL、正文摘要、哈希 | 完整网页或大文本 |
| process | 处理器、配置版本、时间、输入输出、结果摘要 | Prompt、模型原始事件流 |
| gate | 提案摘要、决定、操作者、理由、时间 | 大型候选 Artifact |
| task | Task ID、标题、前后状态和版本 | 完整描述、评论、附件 |
| output | 目标系统、对象 ID、版本/哈希、写入结果 | 外部完整对象 |

单个 Reference 快照上限 64 KiB。超过上限的内容进入现有 Artifact、受控文件或插件
领域库，Flow 只保存可读摘要和内容哈希。

## 9. SQLite 数据设计

第一版新增六张表，不新增 Trace 表。

### 9.1 `flow_definitions`

```sql
CREATE TABLE flow_definitions (
  flow_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  plugin_id TEXT NOT NULL,
  title TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (flow_id, version)
);
```

### 9.2 `flow_pulses`

```sql
CREATE TABLE flow_pulses (
  id TEXT PRIMARY KEY,
  pulse_key TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  flow_version INTEGER NOT NULL,
  trigger_type TEXT NOT NULL,
  trigger_ref TEXT,
  summary TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT,
  UNIQUE (flow_id, pulse_key),
  FOREIGN KEY (flow_id, flow_version)
    REFERENCES flow_definitions(flow_id, version)
);
```

### 9.3 `notification_deliveries`

Delivery 可以是一条关键事件卡片，也可以是一波普通事件的摘要。`collecting` 表示 Pulse
尚未结束，事件仍在归入该摘要；Pulse 关闭时变为 `pending`。

```sql
CREATE TABLE notification_deliveries (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  pulse_id TEXT REFERENCES flow_pulses(id),
  status TEXT NOT NULL,
  ready_at TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
```

`status` 固定为 `collecting | pending | sending | sent | failed | unconfigured`。Pulse
摘要使用 `feishu:pulse:<pulseId>:digest` 作为 `dedupe_key`，关键事件卡片使用
`feishu:event:<eventId>`，不增加可配置模板或规则表。

### 9.4 `flow_events`

```sql
CREATE TABLE flow_events (
  id TEXT PRIMARY KEY,
  pulse_id TEXT NOT NULL REFERENCES flow_pulses(id),
  flow_id TEXT NOT NULL,
  flow_version INTEGER NOT NULL,
  node_id TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_key TEXT NOT NULL,
  trigger_type TEXT NOT NULL,
  trigger_ref TEXT,
  actor TEXT,
  summary TEXT NOT NULL,
  error_json TEXT,
  notification_delivery_id TEXT NOT NULL
    REFERENCES notification_deliveries(id),
  occurred_at TEXT NOT NULL,
  UNIQUE (flow_id, event_key),
  FOREIGN KEY (flow_id, flow_version)
    REFERENCES flow_definitions(flow_id, version)
);
```

多个普通 Event 可以指向同一个 Pulse 摘要 Delivery；关键 Event 指向自己的即时
Delivery。因此从每个 Event 都能查到它最终由哪条飞书消息承载。

### 9.5 `flow_event_references`

```sql
CREATE TABLE flow_event_references (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES flow_events(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  url TEXT,
  content_type TEXT,
  content_hash TEXT,
  metadata_json TEXT,
  snapshot_json TEXT,
  UNIQUE (event_id, role, ref_type, ref_id, plugin_id)
);
```

### 9.6 `flow_lineage_links`

```sql
CREATE TABLE flow_lineage_links (
  id TEXT PRIMARY KEY,
  pulse_id TEXT NOT NULL REFERENCES flow_pulses(id),
  event_id TEXT NOT NULL REFERENCES flow_events(id),
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  from_plugin_id TEXT NOT NULL DEFAULT '',
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  to_plugin_id TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (
    event_id, from_type, from_id, from_plugin_id,
    to_type, to_id, to_plugin_id, relation
  )
);
```

### 9.7 索引

```sql
CREATE INDEX flow_pulses_recent
  ON flow_pulses(flow_id, started_at DESC);
CREATE INDEX flow_events_pulse_time
  ON flow_events(pulse_id, occurred_at, id);
CREATE INDEX flow_events_node_time
  ON flow_events(flow_id, node_id, occurred_at DESC);
CREATE INDEX flow_event_references_lookup
  ON flow_event_references(ref_type, ref_id, plugin_id);
CREATE INDEX flow_lineage_from
  ON flow_lineage_links(from_type, from_id, from_plugin_id);
CREATE INDEX flow_lineage_to
  ON flow_lineage_links(to_type, to_id, to_plugin_id);
CREATE INDEX notification_deliveries_ready
  ON notification_deliveries(status, next_attempt_at, ready_at, created_at);
```

不预先增加物化统计表、Trace 表或全文搜索表。只有真实查询数据证明 SQLite 聚合不足
时，才增加可以从 Event 重建的缓存。

## 10. 事务边界与失败语义

### 10.1 本地业务事实：同一个 SQLite 事务

`WaveStore` 已经在 `ingest`、`claimRun`、`finishRun`、`reviewRun` 等操作内使用
`BEGIN IMMEDIATE / COMMIT / ROLLBACK`。Flow 不在这些调用之后另开事务，而是在原事务
提交前追加事实：

```text
BEGIN IMMEDIATE
  → 写 Task/Wave/Run/Artifact
  → ensure Pulse
  → ensure NotificationDelivery
  → append Event
  → append EventReference
  → append LineageLink
COMMIT
  → 发布 SSE
  → 唤醒 Feishu Dispatcher
```

这不是新增通用 Unit of Work 框架。实现只需要让 FlowStore 的窄写入方法复用调用方
持有的同一个 SQLite connection，不自行开始嵌套事务。

一旦某条本地路径声明接入 Flow，业务写入和可解释事实必须一起成功或一起回滚，不能
出现“Task 已推进但来源永久丢失”。飞书 HTTP 请求不进入此事务。

### 10.2 外部副作用

外部 API 无法与本地 SQLite 组成事务：

1. Adapter 调用外部系统；
2. 外部返回稳定业务 ID；
3. Adapter 在本地同一事务保存领域结果、Event、Reference 和 Lineage；
4. 本地写入失败时，使用外部业务 ID 和确定性 `eventKey` 重试。

第一版不建设通用 reconciliation 或 Saga。某个插件只有在真实出现“外部成功、本地
未记录”并且外部系统支持查询时，才实现该插件自己的定向补录。

### 10.3 错误展示

- 业务事务失败：不产生 Event，不发送通知，原 API 返回失败；
- Flow 数据校验失败：作为同一事务错误返回，不能提交无来源的本地业务变更；
- 飞书失败：不影响已经提交的 Task/Wave/Event，只更新 Delivery；
- 引用对象已删除：Journey 使用有限快照展示，并标记原对象不可用；
- 插件缺失：历史定义和 Event 可读，外部跳转不可用。

## 11. 查询 API 与实时更新

### 11.1 第一阶段 API

```text
GET /api/flows
GET /api/flows/:flowId/view?version=&window=24h&pulseId=
GET /api/flows/:flowId/pulses?cursor=&limit=
GET /api/flow-references/:type/:id/journey?pluginId=&direction=both&depth=3
GET /api/flow-events/:eventId
GET /api/notification-deliveries?status=&cursor=&limit=
```

`GET /api/flows/:flowId/view` 返回一个页面所需的组合 DTO：

- 指定版本完整定义；
- 节点最近状态、事件数量和最后活动时间；
- 连线最近实际流量；
- 最近 Pulse 及输入、输出、等待、失败摘要；
- 当前选中 Pulse 的实际路径；
- 飞书积压和失败数量。

它不返回整个历史 Event。Pulse、Journey 和 Event 详情按需加载。

### 11.2 Journey 查询

Journey 以一个真实业务引用为中心：

```text
reference lookup
  → 找到直接相关 Event
  → 沿 flow_lineage_links 向上/下有界展开
  → 收集路径涉及的 Event 和 Pulse
  → 使用各 Event 的 flowVersion 解析历史定义
  → 解析仍存在的内部对象链接
  → 返回一个只读 FlowJourney
```

查询层不推断缺失关系。没有显式 Lineage 时只展示直接 Event，并明确显示“未记录上游
来源”，不能根据时间接近自动连线。

### 11.3 SSE

沿用 `server/app.mjs` 的 `EventHub`，事务提交后发布轻量定位事件：

```text
flow.definition.updated
flow.event.created
flow.pulse.updated
flow.notification.updated
```

载荷只包含 `flowId`、`flowVersion`、`pulseId`、`eventId`、`nodeId` 等刷新定位字段。
前端收到后重新请求相应 DTO，不通过 SSE 传完整快照。

## 12. FlowView 交互设计

### 12.1 页面结构

Flow 是与看板、列表、甘特图和 Dashboard 并列的只读视图：

```text
┌──────────────────────────────────────────────────────────────┐
│ Flow：Research → Execution  最近一波：#18 · 等待审批        │
├───────────────────────────────────────┬──────────────────────┤
│                                       │ 详情                 │
│ 来源 → Research → Gate → Task → 执行  │ 节点 / Pulse /       │
│  ●──────●────────●──────●──────●      │ Journey / Event      │
│       当前 Pulse 沿真实路径推进        │ 输入、输出、来源、通知│
│                                       │ [打开原 Task/Wave]    │
├───────────────────────────────────────┴──────────────────────┤
│ Pulse：#18 waiting  #17 succeeded  #16 partial              │
└──────────────────────────────────────────────────────────────┘
```

第一阶段只有一个 Flow 时直接进入该图，不增加单独 Catalog。第二个 Flow 接入后，先在
同一页面顶部增加流程切换器；只有流程数量和筛选需求实际增长后才拆 Catalog。

### 12.2 图的表达

- 主方向从左到右；
- source 在左侧，output 在右侧；
- gate 使用明确的人工标识；
- failure/rejected 回边位于主路径下方；
- 节点同时显示文本状态、数量和图标，颜色不是唯一信息；
- 图上显示“理论完整拓扑”，当前 Pulse 只高亮实际走过的节点和边；
- 点击 Task、Wave、Run、Artifact 时，右侧先展示引用，再跳转原业务界面。

### 12.3 一波波推进的视觉反馈

动画只表达已经提交的 Event，不预测执行：

1. 页面加载时默认显示最近 Pulse 的静态路径；
2. 收到 `flow.event.created` 后重新查询该 Pulse；
3. 新 Event 对应的边短暂高亮，节点计数和状态更新；
4. 用户选择历史 Pulse 时，按事件时间顺序回放其真实路径；
5. 等待或失败时推进停在对应节点，并显示文字原因；
6. 尊重系统“减少动态效果”设置，关闭动画后仍能通过标签理解变化。

这让用户直观看到业务被一波波推动，同时不会让持续动画掩盖真实状态。

### 12.4 右侧详情面板

同一个面板根据选择切换内容：

- 节点：最近事件、处理数量、等待和失败；
- Pulse：触发方式、投入、产出、实际路径和通知摘要；
- 对象：上下游 Lineage、相关 Pulse 和原对象入口；
- Event：时间、触发者、输入输出、摘要、错误和 Delivery 状态。

第一版不提供编辑按钮。所有改变仍在原 Task、Wave 或插件界面完成。

## 13. 飞书单渠道设计

### 13.1 渠道选择

第一版使用飞书群自定义机器人 Webhook，仅支持 Taskboard → 飞书单向通知。

不使用完整飞书自建应用，也不直接依赖 OpenClaw Feishu Gateway，因为当前不需要入站
消息、DM、群权限、会话路由和审批回写。借鉴 OpenClaw 的只有三个边界：

1. 渠道通过 Adapter 与领域隔离；
2. 事实先持久化，再异步投递；
3. 使用稳定 ID 识别重复并展示投递状态。

```ts
interface NotificationChannel {
  id: "feishu:default";
  send(input: RenderedNotification): Promise<NotificationSendResult>;
}
```

这个接口只用于隔离飞书协议，不在第一版实现动态渠道注册表。

### 13.2 配置

```text
CODEX_TASKBOARD_FEISHU_NOTIFICATIONS=true
CODEX_TASKBOARD_FEISHU_WEBHOOK_URL=https://open.feishu.cn/open-apis/bot/v2/hook/...
CODEX_TASKBOARD_FEISHU_WEBHOOK_SECRET=...
CODEX_TASKBOARD_EXTERNAL_URL=
```

- Webhook URL 和 Secret 只存在本地权限受控配置及进程内存；
- 不写入数据库、Event、日志或前端；
- 只有明确配置安全 `EXTERNAL_URL` 时，卡片才出现“打开 Flow/Task”；
- 未配置通知时 Flow 正常运行，Delivery 保持待配置状态并在页面显示。

### 13.3 “所有变动”的通知策略

所有成功写入 `flow_events` 的业务事实都必须被某个 Delivery 承载，但不是每个 Event
都单独发送一张卡片。

固定策略如下，不建设规则编辑器：

| 变化 | 方式 |
| --- | --- |
| failed、waiting、approved、rejected、canceled | 立即发送关键事件卡片 |
| Task 创建、Task 推进到 todo/in_review | 立即发送关键事件卡片 |
| received、started、普通 succeeded | 收入所属 Pulse 的完成摘要 |

普通 Event 在创建时指向本 Pulse 的 `collecting` Delivery；Pulse 结束时该 Delivery
转为 `pending`。关键 Event 创建独立 `pending` Delivery。因此每个 Event 都能查询：

- 它属于哪条飞书消息；
- 当前是 collecting、pending、sending、sent、failed 还是未配置；
- 尝试次数和最后错误摘要。

这种固定聚合保证所有变化都被通知，又避免把飞书变成逐条运行日志。只有真实使用
证明该策略不够时，才设计订阅或优先级规则。

### 13.4 卡片内容

关键事件卡片：

```text
[等待/失败/批准/拒绝/任务推进] Flow · 节点
波次：#18 / pulseId
变化：安全摘要
输入/输出：数量 + 主要对象标签
演进：clue → proposal → task（有明确 Lineage 时）
时间、操作者、eventId
[打开 Flow] [打开 Task]（仅安全 URL 可用时）
```

Pulse 摘要：

```text
[第 18 波完成] Research → Task
36 条线索 → 28 条去重结果 → 7 个主题 → 3 个候选 → 1 个 Task
经过：Source → Research → Gate → Task
关键结果、等待/失败数、pulseId
```

卡片不得包含完整正文、Prompt、凭证、绝对路径、请求头或未清理错误堆栈。

### 13.5 投递语义

```text
本地事务创建 Delivery + Event
  → Dispatcher 顺序领取 ready Delivery
  → 渲染卡片并调用 Feishu Webhook
  → 飞书明确成功：sent
  → 网络、限流或飞书错误：failed，设置 next_attempt_at
```

- 单实例顺序投递，避免本地并发放大限流；
- 重试节奏固定为 `30s → 2m → 10m → 1h`，之后每小时一次；
- 服务重启后继续处理未成功 Delivery；
- 飞书 Webhook 不支持 Taskboard 可控的端到端幂等键，因此崩溃窗口可能重复发送；
- 卡片包含稳定 `deliveryId/eventId/pulseId`，便于识别重复；
- 飞书失败永远不改变 Task、Wave、Pulse 或 Event 事实。

第一版明确提供至少一次投递，不宣称恰好一次，也不为此引入外部队列。

## 14. 首批 FlowDefinition

### 14.1 第一阶段：Research → Task

```text
[手动输入]
  → [Research Wave]
  → [Proposal Artifact]
  → [立项 Gate]
      ├─ rejected → [Research Wave]
      └─ approved → [Task: todo]
```

当前 `promote_task` 的真实语义是把承载 Research Wave 的 backlog Task 推进到 todo，
而不是另行创建一条 Task。Flow 在批准 Event 中保存 Task 的前后状态，并记录
`proposal → Task promoted_to` Lineage。用户感知上是线索经过筛选后成为可执行任务，
数据上仍复用原 Task ID。

### 14.2 完整目标拓扑：Research → Execution

第一阶段图可以显示完整目标拓扑，但直接验证只要求走通 Research → Task：

```text
[Task: todo]
  → [Execution Wave]
  → [验收 Gate]
      ├─ rejected → [Execution Wave]
      └─ approved → [Task: in_review]
```

Execution 段在 Research → Task 主路径确认后再接入事实记录，避免一次改动同时覆盖两种
Wave 生命周期。

### 14.3 后续候选流程

Coffee Material 和 Money Radar 只作为后续验证对象，不进入第一阶段实现承诺：

```text
Coffee Material → Review Wave → Candidate → Human Decision → Catalog
Schedule → Tavily → Report → Top2 → Daily JSONL → Deduplicated JSONL
```

第二条真实流程的作用是验证抽象是否可复用；如果不能，应调整内部接口，而不是增加
兼容层掩盖不合适的模型。

## 15. 插件生命周期和历史兼容

### 15.1 新增与升级

- 新定义注册后即保存快照，即使尚无 Event，也能显示完整拓扑；
- 拓扑语义变化增加 `version`；
- 新 Event 使用当前版本；
- 历史 Event 继续解析旧版本；
- 同一版本禁止改变内容哈希。

### 15.2 停用或缺失

- 定义快照、Pulse、Event、Reference 和 Lineage 保留；
- QueryService 将保存的定义与当前内存 Registry 对照，UI 标记插件当前不可用；
- 内部 Task/Wave/Artifact 仍可解析；
- 外部对象无法解析时展示保存的标签、ID 和快照；
- 缺失插件不能在旧定义上产生新 Event。

第一版不建设任意版本迁移器。旧事实保持原义，新语义使用新版本。

## 16. 安全、保留与性能边界

### 16.1 安全与隐私

- Flow API 继承当前 Taskboard 本地访问边界；
- Reference URL 只能由受信 Adapter 产生，前端仅允许内部路由和 `http/https`；
- 文件引用不提供任意本地路径读取能力；
- 错误和 snapshot 写入前清理 Authorization、Cookie、token 和常见密钥；
- metadata 使用每种 Adapter 的字段白名单；
- 飞书 renderer 只读取安全摘要 DTO，不能直接序列化 snapshot；
- Task/Wave 删除不级联删除 Flow 历史。

### 16.2 数据保留

第一版 Event 和 Lineage 随本地数据库共同备份并默认保留。不预先建设冷热分层、归档
服务或跨设备同步。只有真实容量数据证明需要时再设计归档。

### 16.3 性能边界

- Map 统计必须带时间窗，默认 24 小时；
- Event 和 Pulse 分页，默认 100、最大 500；
- Journey 默认深度 3，继续展开时增量查询；
- FlowView 一次只绘制一个定义；
- SSE 只发送定位字段；
- 飞书 Dispatcher 每次领取有限批次；
- 先使用索引查询，不预建物化视图。

## 17. 交付阶段

### 17.1 阶段一：最小纵向闭环

范围：

- 一个内置 `research-execution` 定义及版本快照；
- Pulse、Event、EventReference、Lineage、Delivery 六表模型；
- Wave Adapter 接入 `ingest/claimRun/finishRun/reviewRun` 的真实事务；
- Research 输入 → Proposal → 人工批准 → Task todo；
- 一个 `FlowView`，包含画布、右侧详情和 Pulse 条；
- Journey 查询和原 Task/Wave/Artifact 跳转；
- SSE 实时推进；
- 一个 FeishuWebhookChannel，关键事件即时通知、普通事件 Pulse 摘要。

完成标准：用户可以完成第 4 节真实路径，并在浏览器中看到同一批线索沿图推进，从
最终 Task 反查来源和人工决定，同时在飞书看到相应关键卡片与波次摘要。

### 17.2 阶段二：用第二条流程验证抽象

从 Coffee 或 Money Radar 中选择一条真实流程：

- 接入第二个完整 FlowDefinition；
- 验证多插件能力 ID、外部引用和多入/多出 Lineage；
- 验证现有 UI 布局是否够用；
- 验证内部定义接口后再决定是否开放通用插件注册协议；
- 根据实际流程数量决定是否增加 Flow 切换器或 Catalog。

阶段二不自动同时接入 Coffee 和 Money Radar。

### 17.3 阶段三：有证据后的扩展

只根据实际使用问题选择：

- 复杂图布局库；
- Flow Catalog 和跨 Flow 搜索；
- 聚合缓存或历史归档；
- 更多通知渠道；
- 通知订阅和优先级规则；
- 云端共享只读投影；
- 原业务界面的受控快捷动作。

这些都不是阶段一的隐含承诺。

## 18. 第一阶段验收场景

1. 无任何运行记录时，FlowView 仍显示完整 Research → Task 拓扑；
2. 原看板、列表、Dashboard、甘特图和 Task 详情继续显示现有任务数据；
3. 手动输入 Research Wave 后，来源节点出现 `received` Event；
4. 输入、Event、Reference 和摘要 Delivery 与 ingress 在同一事务提交；
5. 同一 Wave Run 的开始、完成、Artifact 和审批属于同一 Pulse；
6. Proposal Artifact 产生后，图推进到 Gate，右侧可打开原 Artifact；
7. `promote_task` 等待审批时，Gate 显示 waiting 并立即通知飞书；
8. 批准后原 backlog Task 变为 todo，图推进到 Task 节点；
9. Proposal 与 Task 之间存在明确 `promoted_to` Lineage；
10. 从 Task 可以反查输入线索、Proposal、Pulse 和审批 Event；
11. 多条线索汇聚为一个候选时，Journey 显示多个明确上游，不产生笛卡尔关系；
12. 拒绝后显示 rejected 回边，Task/Wave 状态仍由原业务规则决定；
13. Run 失败时显示失败节点、有限错误和 Run 引用；
14. 重试相同 `eventKey` 不产生重复 Event；
15. Wave 引起的 Task 变化不会被 Wave Adapter 和 Task Adapter 重复记录；
16. 插件升级后，新旧 Event 使用各自定义版本；
17. 插件缺失时历史 Journey 和快照仍可读；
18. 每个 Event 都能查到一个 NotificationDelivery；
19. 关键变化立即发送，普通变化全部出现在 Pulse 摘要；
20. 飞书断网不回滚业务，Delivery 保留并按顺序重试；
21. 飞书卡片不包含 webhook、密钥、Prompt、绝对路径或完整业务正文；
22. 页面收到 SSE 后只重新查询相关 Pulse，不依赖 SSE 携带完整业务数据；
23. FlowView 没有批准、拒绝或修改 Task 状态的第二写入口。

## 19. 设计决策总结

| 决策 | 选择 | 原因 |
| --- | --- | --- |
| Flow 定位 | 业务可观测层 | 不成为第三套状态机 |
| 原任务数据 | 保持原表和原界面 | Flow 只引用，不迁移或替代 |
| 运行主轴 | Pulse + Event | 同时表达一波推进和具体事实 |
| Trace/Journey | 查询时生成，不落库 | 自然支持汇聚拆分，避免维护重叠状态 |
| 演进关系 | Adapter 显式写 Lineage | 不让核心或前端猜测来源 |
| 事件所有权 | 一个事实一个语义拥有者 | 避免 Wave/Task/Recipe 重复记录 |
| 本地一致性 | 业务和 Flow 事实同事务 | 不产生成功业务但缺少来源的永久缺口 |
| 插件拓扑 | 一个 Flow 一个完整拥有者 | 避免图片段合并和版本组合复杂度 |
| 插件协议 | 第一阶段内部使用，第二流程后再开放 | 避免过早冻结抽象 |
| 证据保存 | 有限快照 + 引用 + 哈希 | 可追溯但不复制插件领域库 |
| UI | 一个 FlowView + 详情面板 | 先证明主路径，不建设五套页面 |
| 布局 | 第一版确定性分列 | 无真实复杂图前不自研布局引擎 |
| 通知 | 飞书 Webhook 单渠道 | 满足当前单向单群需求 |
| 通知粒度 | 关键即时 + 普通 Pulse 摘要 | 所有变化可追踪，同时控制噪音 |
| 投递语义 | 本地 Outbox，至少一次 | 不引入外部队列或伪恰好一次 |
| 性能 | 索引查询，证据出现后再缓存 | 避免预建基础设施 |

最终系统保持三个清晰层次：Task 管理承诺，Wave 推动任务，Flow 解释整个业务如何从
数据源一路演进。用户看到的是一张不断被真实 Pulse 点亮的全局图；开发者维护的是
六个稳定事实模型和明确的模块边界，而不是另一套工作流平台。

## 20. 外部参考

- [OpenClaw Feishu Channel](https://docs.openclaw.ai/channels/feishu)：参考渠道 Adapter、
  事件持久化和投递职责边界；
- [飞书自定义机器人使用指南](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)：
  第一阶段群机器人 Webhook、签名和消息卡片能力；
- [飞书发送消息 API](https://open.feishu.cn/document/server-docs/im-v1/message/create)：未来需要
  多接收方或完整应用能力时的升级参考；
- [飞书 tenant_access_token](https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal)：
  说明完整自建应用的鉴权成本，第一阶段 Webhook 方案不依赖该令牌。
