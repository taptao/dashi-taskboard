# 插件化业务运行图与全链路留痕设计

**日期：** 2026-08-24

**状态：** 待用户评审

**适用范围：** dashi-taskboard 本地运行形态

**关联设计：** `2026-08-22-wave-taskboard-integration-design.md`、`2026-08-22-coffee-catalog-wave-integration-design.md`

## 1. 摘要

Taskboard 当前能够管理 Task，也能够在单个 Task 内运行 Wave、保存 Run 与
Artifact、进行人工审批，但缺少一个更高层的视角来回答：

- 一项业务从哪里进入系统；
- 经过哪些插件和处理环节；
- 每一步由什么触发；
- 输入和输出保存在哪里；
- 当前停在何处，为什么等待或失败；
- 最终结果如何反查到源头。

本设计新增只读的 **业务运行图（Flow Map）**。流程拓扑由插件以代码声明，
用户不在界面编辑节点或连线。现有 Task、Wave、Executor 和外部业务系统继续
负责真实执行；Flow 子系统只负责注册拓扑、记录跨模块运行事实、生成查询投影
并展示运行情况。

核心原则：

> 声明拓扑，记录事实，展示运行；不接管全部业务执行。

这样既避免把 Taskboard 变成通用工作流平台，也避免前端直接拼接各插件私有表
形成难以维护的临时方案。

## 2. 问题与目标

### 2.1 当前问题

现有界面分散在三层：

1. 看板、列表、Dashboard 和甘特图展示 Task；
2. Task 详情中的 Wave 区域展示单个 Wave 的输入、Run 和 Artifact；
3. Coffee Catalog、配方脚本及其他插件保存各自领域数据。

这些界面能够查看局部状态，却不能呈现跨模块业务逻辑。`docs/overall-flow.md`
可以静态描述链路，但无法显示当前有哪些实例正在运行、等待或失败，也无法从
最终输出点击追溯到某条输入。

### 2.2 产品目标

第一版必须做到：

1. 显示插件声明的完整业务拓扑和每条边的触发条件；
2. 统一留存一次业务流经各节点的事实，不复制插件完整业务对象；
3. 将设计拓扑与实时运行状态叠加在同一张图上；
4. 支持从全局图进入某个流程，再进入单次 Trace；
5. 支持从 Trace 节点跳转到 Task、Wave、Run、Artifact 或外部对象；
6. 插件缺失或升级后，历史 Trace 仍能阅读；
7. 不改变没有接入 Flow 的现有 Task、Wave 和插件行为。

### 2.3 非目标

第一版明确不做：

- 可视化流程编辑器；
- 用户自定义节点和连线；
- 通用工作流 DSL；
- 由 Flow 核心统一执行所有插件；
- 分布式事务、Saga 或自动补偿框架；
- 通用消息队列；
- 任意脚本节点；
- 云端 D1 Flow 执行或跨设备统一调度；
- 取代 Task 看板、Wave 状态机或插件领域数据库。

## 3. 真实操作路径

### 3.1 用户观察完整业务

```text
Taskboard 顶部视图切换器
  → 用户打开 Flow
  → Web 调用 GET /api/flows
  → FlowQueryService 合并插件拓扑与运行投影
  → 页面显示所有业务流程、当前实例数、等待数和失败数
  → 用户打开某个流程
  → GET /api/flows/:flowId/map
  → 展示节点、触发边和状态覆盖层
```

可观察结果：用户不进入任何 Task 详情，也能看到业务整体如何运转，以及当前
积压、等待审批和失败集中在哪一环。

### 3.2 用户追踪一条业务数据

```text
Flow Map 中点击运行实例或异常计数
  → GET /api/flow-traces/:traceId
  → FlowQueryService 按时间读取不可变 Flow Event
  → 页面只高亮该 Trace 实际走过的节点和边
  → 用户点击节点引用
  → 打开对应 Task / Wave / Run / Artifact / 外部对象
```

可观察结果：从最终发布结果能够反查源材料、处理步骤、人工决定和失败重试。

### 3.3 插件记录运行事实

以已有 Wave 链路为例：

```text
WaveService.ingest()/run()/approve()/reject()
  → 对应业务事务成功提交
  → FlowRecorder 追加 received/started/succeeded/waiting/approved/rejected 事件
  → flow.events SSE 通知前端
  → Flow Map 局部刷新状态覆盖层
```

Flow 事件只在对应业务写入成功后记录。Flow 留痕失败不得回滚已经成功的外部
系统调用；此类错误进入本地诊断日志并由 reconciliation 补录已知的本地事实。

### 3.4 与当前代码的连接点

| 现有边界 | 当前文件 | Flow 接入方式 |
| --- | --- | --- |
| Task CRUD 与状态变化 | `server/app.mjs`、`server/database.mjs` | Task Adapter 记录关联事件和对象引用 |
| Wave 生命周期 | `server/waves/service.mjs` | Wave Adapter 在成功提交点记录事件 |
| Wave 持久化 | `server/waves/store.mjs` | 保持原表不变，只引用现有 ID |
| 数据源 | `server/waves/input-providers/`、`sources/` | Provider 插件贡献 source 节点 |
| 执行器 | `server/waves/executors/` | Executor 插件贡献 process 节点 |
| 配方 | `server/waves/recipes/registry.mjs` | Recipe 贡献稳定的步骤拓扑 |
| 外部扩展 | `server/waves/extensions/registry.mjs` | Extension 贡献外部节点和引用解析器 |
| 实时更新 | `server/app.mjs` 中 EventHub/SSE | 增加 `flow.event.created` 等事件 |
| 前端视图 | `web/src/App.tsx` | 增加并列的 `flow` 视图 |

## 4. 设计原则

### 4.1 Task、Wave、Flow 各自负责什么

| 对象 | 职责 | 不负责 |
| --- | --- | --- |
| Task | 业务承诺、责任人、优先级和工作状态 | 描述跨插件全链路 |
| Wave | 单 Task 内持续推进、调度、Run、Artifact 和审批 | 组织多个业务系统的全局拓扑 |
| Flow | 跨模块拓扑、Trace、运行事实和只读投影 | 接管业务执行或成为第二套状态机 |

Flow 状态全部由事件投影得出，不允许 Flow 页面直接修改 Task 或 Wave 状态。
需要操作时跳转到原业务界面完成，原模块仍是唯一写入入口。

### 4.2 稳定抽象与暂缓抽象

第一版只抽象已经在多个业务中反复出现的概念：

- `FlowDefinition`：插件声明的业务拓扑；
- `FlowNode`：来源、处理、人工门、Task 或输出；
- `FlowEdge`：节点间的触发关系；
- `FlowTrace`：一份业务数据的一次端到端流转；
- `FlowEvent`：某节点在某时刻发生的不可变事实；
- `FlowReference`：指向原业务对象的轻量引用。

暂不抽象执行协议、补偿协议、通用重试策略和插件间 RPC。它们仍由现有模块负责，
只有真实的第二个或第三个实现证明公共边界后再抽取。

## 5. 总体架构

```text
┌────────────────────────────────────────────────────────────┐
│ Web: Flow Catalog / Flow Map / Trace Inspector             │
└───────────────────────────▲────────────────────────────────┘
                            │ read-only HTTP + SSE
┌───────────────────────────┴────────────────────────────────┐
│ FlowQueryService                                            │
│ definitions + runtime projection + reference links          │
└──────────────▲───────────────────────────▲─────────────────┘
               │                           │
┌──────────────┴──────────────┐  ┌─────────┴────────────────┐
│ FlowTopologyRegistry        │  │ FlowStore / Projection    │
│ 插件声明“应该如何运作”      │  │ 留存“实际上发生了什么”   │
└──────────────▲──────────────┘  └─────────▲────────────────┘
               │                           │
┌──────────────┴───────────────────────────┴────────────────┐
│ FlowRecorder + Domain Adapters                             │
│ Task / Wave / Recipe / Coffee / future plugins             │
└──────────────▲───────────────────────────▲────────────────┘
               │                           │
┌──────────────┴──────────────┐  ┌─────────┴────────────────┐
│ Taskboard 本地业务模块       │  │ 外部插件和业务系统        │
└─────────────────────────────┘  └──────────────────────────┘
```

模块边界建议：

```text
server/flows/
  domain.mjs              # 定义和事件的纯校验、投影规则
  topology-registry.mjs   # 插件拓扑注册和版本快照
  recorder.mjs            # 生成 trace/event，处理幂等键
  store.mjs               # SQLite 读写
  query-service.mjs       # 面向 UI 的只读查询
  reference-resolver.mjs  # 内部与外部引用链接
  adapters/
    task.mjs
    wave.mjs
    recipe.mjs

web/src/flows/
  api.ts
  types.ts
  FlowCatalog.tsx
  FlowMap.tsx
  FlowTraceInspector.tsx
  layout.ts
```

`server/flows` 可以依赖稳定的 Task/Wave 公共返回对象，但 Task 和 Wave 领域层不依赖
Flow。接入通过服务组装时注入的 Recorder 或外层 Adapter 完成，避免形成循环依赖。

## 6. 插件拓扑协议

### 6.1 注册接口

插件在服务启动时注册静态贡献：

```ts
interface FlowContribution {
  pluginId: string;
  flowId: string;
  flowVersion: number;
  title: string;
  description?: string;
  nodes: FlowNodeDefinition[];
  edges: FlowEdgeDefinition[];
}
```

`flowId` 在插件生命周期内稳定；`flowVersion` 是正整数。节点、连线或语义发生变化
时增加版本。纯展示文案变化不要求升版本。

注册表拒绝：

- 重复的 `(flowId, flowVersion)`；
- 重复节点 ID；
- 指向不存在节点的边；
- 没有入口节点的拓扑；
- 非法角色或触发类型；
- 同一插件对同一版本给出不同内容。

### 6.2 节点模型

```ts
type FlowNodeRole = "source" | "process" | "gate" | "task" | "output";

interface FlowNodeDefinition {
  id: string;
  role: FlowNodeRole;
  title: string;
  description?: string;
  owner: {
    pluginId: string;
    component: string;
  };
  trigger: {
    type: "event" | "schedule" | "manual" | "upstream";
    description: string;
  };
  inputTypes: string[];
  outputTypes: string[];
}
```

节点 ID 只在一个 Flow 内唯一。节点不保存坐标；第一版布局由前端根据有向图自动
计算，避免插件与某个画布实现耦合。

### 6.3 连线模型

```ts
type FlowEdgeCondition =
  | "always"
  | "success"
  | "failure"
  | "approved"
  | "rejected"
  | "no_change";

interface FlowEdgeDefinition {
  id: string;
  from: string;
  to: string;
  condition: FlowEdgeCondition;
  label?: string;
}
```

连线表达业务上的可能流向，不代表 Flow 核心拥有触发权。真实触发仍发生在插件、
Wave Scheduler、人工动作或外部系统中。

### 6.4 历史版本快照

运行时首次见到某个 `(flowId, flowVersion)` 时，将规范化后的完整定义及内容哈希
写入数据库。之后 Trace 引用该版本快照，而不是读取最新插件代码。

这样插件删除、升级或节点改名后，历史 Trace 仍能使用原拓扑展示。当前插件没有
注册旧版本时，旧快照只读，不可产生新 Trace。

## 7. 运行时留痕模型

### 7.1 Trace

Trace 表示同一份业务对象的一次端到端生命周期。它不是 Task，也不是 Wave Run。
一个 Trace 可以关联多个 Task、多个 Wave 和多个外部对象。

```ts
interface FlowTrace {
  id: string;
  flowId: string;
  flowVersion: number;
  rootType: string;
  rootKey: string;
  title: string;
  status: "active" | "waiting" | "succeeded" | "failed" | "canceled";
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
}
```

`rootType + rootKey` 是业务根对象的稳定幂等键，例如
`coffee-material:<materialId>`。同一业务对象需要重新开始一个独立生命周期时，
由 Adapter 在 rootKey 中加入稳定的业务轮次，而不是使用随机重试次数。

### 7.2 Event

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
  traceId: string;
  flowId: string;
  flowVersion: number;
  nodeId: string;
  eventType: FlowEventType;
  eventKey: string;
  trigger: {
    type: "event" | "schedule" | "manual" | "upstream";
    ref?: string;
  };
  summary?: string;
  inputRefs: FlowReference[];
  outputRefs: FlowReference[];
  error?: {
    code?: string;
    message: string;
  };
  occurredAt: string;
}
```

`eventKey` 由 Adapter 提供，用于保证同一业务事实最多记录一次。例如
`wave-run:<runId>:finished`。FlowStore 对 `(traceId, eventKey)` 建唯一索引。

Event 不允许更新或删除。第一版不提供用户校正 UI；写入前的定义和载荷校验负责
阻止无效事件进入事实账本。

### 7.3 Reference

```ts
interface FlowReference {
  type: "task" | "wave" | "run" | "artifact" | "external" | "file";
  id: string;
  label: string;
  pluginId?: string;
  url?: string;
  contentType?: string;
  contentHash?: string;
  metadata?: Record<string, string | number | boolean | null>;
  snapshot?: Record<string, unknown>;
}
```

Reference 同时承担定位和有限证据快照：

- Task、Wave、Run、Artifact 保存本地 ID；
- 外部对象保存插件 ID、稳定业务 ID和允许展示的 URL；
- 文件保存规范化路径或受控下载引用，不复制文件内容；
- `snapshot` 保存历史阅读所需的有限业务字段，即使原对象以后删除仍能理解该步骤；
- 敏感令牌、完整请求头和插件凭证禁止写入 Reference；
- 大文本继续保存在 Artifact 或插件领域库，Flow 只保存摘要和哈希。

### 7.4 证据留存契约

“留存每一步”不等于无差别复制插件数据库。每类节点必须满足以下最低证据要求：

| 节点角色 | 必须留存 | 允许只保存引用 |
| --- | --- | --- |
| source | 来源类型、稳定 ID、观察时间、标题、URL、正文摘要、内容哈希 | 完整网页、文件或大文本 |
| process | 实际处理器、配置版本、开始/结束时间、输入引用、输出引用、结果摘要 | Prompt 全文、模型原始事件流 |
| gate | 待审提案摘要、决定、操作者、理由、决定时间 | 大型候选 Artifact |
| task | 当时的 Task 标识、标题、前后状态和版本 | Task 完整描述、评论和附件 |
| output | 目标系统、目标对象 ID、版本或内容哈希、写入结果 | 外部完整对象或文件正文 |

规则如下：

1. 每个 Event 必须包含足以说明“收到什么、做了什么、产生什么”的摘要和引用；
2. `snapshot` 经过插件白名单和敏感字段清理，单个 Reference 上限 64 KiB；
3. 超过上限的数据必须进入现有 Artifact、受控文件或插件不可变对象，再保存引用、
   内容哈希和可读摘要；
4. 插件若不能保证引用对象长期存在，必须在 `snapshot` 中保存最低证据字段；
5. 同一内容通过哈希识别，Flow 不为每个 Event 重复嵌入相同大对象；
6. 历史 Trace 的快照不可随当前业务对象变化而更新。

因此，删除 Task、Wave 或插件对象后，Trace 至少仍保留源头、处理配置、结果摘要、
人工决定和最终目标；仍存在的 Artifact 或外部对象则可提供完整细节。

## 8. SQLite 数据设计

第一版本地增加四张表：

### 8.1 `flow_definitions`

```sql
CREATE TABLE flow_definitions (
  flow_id TEXT NOT NULL,
  flow_version INTEGER NOT NULL,
  plugin_id TEXT NOT NULL,
  title TEXT NOT NULL,
  definition_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (flow_id, flow_version)
);
```

### 8.2 `flow_traces`

```sql
CREATE TABLE flow_traces (
  id TEXT PRIMARY KEY,
  flow_id TEXT NOT NULL,
  flow_version INTEGER NOT NULL,
  root_type TEXT NOT NULL,
  root_key TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (flow_id, flow_version)
    REFERENCES flow_definitions(flow_id, flow_version),
  UNIQUE (flow_id, root_type, root_key)
);
```

### 8.3 `flow_events`

```sql
CREATE TABLE flow_events (
  id TEXT PRIMARY KEY,
  trace_id TEXT NOT NULL REFERENCES flow_traces(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_key TEXT NOT NULL,
  trigger_json TEXT NOT NULL,
  summary TEXT,
  input_refs_json TEXT NOT NULL,
  output_refs_json TEXT NOT NULL,
  error_json TEXT,
  occurred_at TEXT NOT NULL,
  UNIQUE (trace_id, event_key)
);
```

### 8.4 `flow_trace_links`

```sql
CREATE TABLE flow_trace_links (
  trace_id TEXT NOT NULL REFERENCES flow_traces(id) ON DELETE CASCADE,
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL DEFAULT '',
  first_seen_at TEXT NOT NULL,
  PRIMARY KEY (trace_id, ref_type, ref_id, plugin_id)
);
```

`flow_trace_links` 是由 Event 引用派生的查询索引，用于从 Task/Wave/外部对象快速
反查 Trace。Reference 完整快照仍保存在 Event 中。

索引：

```sql
CREATE INDEX flow_traces_status_updated
  ON flow_traces(status, updated_at DESC);
CREATE INDEX flow_traces_flow_updated
  ON flow_traces(flow_id, updated_at DESC);
CREATE INDEX flow_events_trace_time
  ON flow_events(trace_id, occurred_at, id);
CREATE INDEX flow_trace_links_reference
  ON flow_trace_links(ref_type, ref_id, plugin_id);
```

### 8.5 事务边界

本地 Taskboard 内部操作按以下顺序写入：

1. 原业务事务提交 Task/Wave/Artifact；
2. 同进程 Adapter 使用确定性 `eventKey` 写入 Flow Event；
3. Event、Trace 状态和 Trace Link 在一个 FlowStore 事务中提交；
4. 提交后发布 SSE。

不把外部 HTTP 调用与本地 SQLite 包装成伪分布式事务。外部成功、本地留痕失败时，
Adapter 使用外部业务 ID 和确定性 eventKey 重试；后台 reconciliation 仅补录能从
本地 Task/Wave 数据确定的事实，不猜测外部状态。

## 9. Trace 状态投影

Trace 状态不由插件任意写入，而由事件和拓扑共同投影：

| 最新相关事实 | Trace 状态 |
| --- | --- |
| 存在未解决 `failed` | `failed` |
| 存在 `waiting`，之后无对应批准、拒绝或继续事件 | `waiting` |
| 到达流程终止节点且成功 | `succeeded` |
| 明确取消 | `canceled` |
| 其他 | `active` |

节点运行状态同样由本 Trace 的最后事件决定。全局节点计数按 Trace 去重，避免同一
Trace 多次重试被计算成多个业务实例。

第一版不自动判断“失败已解决”的复杂因果关系。Adapter 必须让后续成功事件引用
相同业务对象，并使用拓扑上的后继节点或同节点重试；投影以时间顺序选择最新有效
状态。

## 10. Adapter 设计

### 10.1 Recorder 接口

```ts
interface FlowRecorder {
  ensureTrace(input: EnsureTraceInput): FlowTrace;
  append(input: AppendFlowEventInput): FlowEvent;
  findTraceByReference(ref: FlowReference): FlowTrace | null;
}
```

业务模块只能通过 Recorder 记录标准事实，不能直接写 Flow 表。Recorder 负责定义
版本快照、幂等、引用索引、Trace 投影和 SSE。

### 10.2 Wave Adapter

第一条接入路径映射如下：

| 现有动作 | Flow 节点事件 |
| --- | --- |
| `WaveService.ingest()` | source `received` |
| `WaveService.run()` 成功认领 Run | process `started` |
| `finishRun()` | process `succeeded`，附 Run/Artifact 引用 |
| Run 失败 | process `failed` |
| 决策需要审批 | gate `waiting` |
| `approve()` | gate `approved` |
| `reject()` | gate `rejected` |
| Task 状态随审批改变 | task `succeeded`，附 Task 引用 |

若一次手动输入没有外部稳定根对象，Wave Adapter 使用
`wave:<waveId>:ingress:<ingressId>` 作为根键。已有 `materialId` 等业务 ID 时优先由
扩展 Adapter 建立根 Trace，再让 Wave 通过 Reference 找到同一 Trace。

### 10.3 Recipe Adapter

Recipe 注册时可额外贡献 Flow 拓扑。每个 recipe step 映射为 process 节点，步骤
顺序映射为 success 边。`RecipeExecutor` 在每一步开始和结束时记录事件，Artifact
仍由 Wave 保存。

第一版不修改 recipe 的命令结构，不引入嵌套分支、循环和并行语法。现有线性步骤
足以展示 money-radar 和 local-demo 的真实执行链。

### 10.4 外部 Extension Adapter

外部插件贡献：

- 拓扑节点与连接；
- 如何从外部对象建立稳定 Reference；
- 可选的安全跳转 URL；
- 外部调用成功后的 Flow 事件。

外部插件不获得 FlowStore。它只接收被注入的 Recorder。以 Coffee Catalog 为例，
`materialId`、`entityId` 和 `decisionId` 是稳定引用；API 密钥和完整响应正文不进入
Flow 数据。

## 11. API 设计

第一版 API 全部只读：

```text
GET /api/flows
GET /api/flows/:flowId/map
GET /api/flows/:flowId/traces
GET /api/flow-traces/:traceId
GET /api/flow-references/:type/:id/traces
```

### 11.1 流程目录

`GET /api/flows` 返回每个当前已注册 Flow：

- id、版本、标题、插件；
- 节点和连线数量；
- active/waiting/failed/succeeded 计数；
- 最近一次事件时间；
- 插件当前是否可用。

### 11.2 Flow Map

`GET /api/flows/:flowId/map?version=&window=24h` 返回：

- 指定版本定义；
- 时间窗内节点状态计数；
- 连线流量与最近触发时间；
- 最近 waiting/failed Trace 摘要。

不返回所有 Event，避免全局图加载量随历史无限增长。

### 11.3 Trace Inspector

`GET /api/flow-traces/:traceId` 返回：

- Trace；
- 对应版本的完整拓扑；
- 按时间排序的 Event；
- 已解析的内部跳转链接；
- 插件不可用时仍返回保存的引用快照。

### 11.4 实时事件

沿用现有 SSE 增加：

```text
flow.definition.updated
flow.trace.created
flow.trace.updated
flow.event.created
```

事件载荷只包含 `flowId`、`flowVersion`、`traceId`、`nodeId` 等刷新定位字段，不携带
完整业务数据。

## 12. Flow Map 交互设计

### 12.1 导航层级

Flow 作为与看板、列表、甘特图、Dashboard 并列的只读视图：

```text
Flow Catalog
  → 某个 Flow Map
  → 某个 Trace Inspector
  → 原 Task/Wave/Artifact/外部对象
```

默认先进入 Flow Catalog，而不是把所有插件拓扑挤进一张无限画布。Catalog 是全局
入口；Map 是单一业务逻辑；Trace 是单次运行。

### 12.2 Flow Catalog

每张流程卡显示：

- 标题、插件、版本；
- 简化的 source → process → gate → output 路径；
- 正在运行、等待人工、失败、24 小时完成数；
- 最近活动时间；
- 插件缺失或历史版本标记。

支持按项目、插件和状态筛选。第一版不支持用户排序或自定义分组。

### 12.3 Flow Map

布局规则：

- 主方向固定从左到右；
- source 位于左侧，output 位于右侧；
- gate 使用菱形或明确人工标识；
- failure/rejected 边向下分支；
- 循环回边绘制在主路径下方；
- 节点坐标由确定性布局算法生成，相同版本每次打开位置稳定。

运行覆盖：

| 样式 | 含义 |
| --- | --- |
| 灰色 | 时间窗内无运行 |
| 蓝色 | active/running |
| 黄色 | waiting，需要人工或外部条件 |
| 红色 | failed |
| 绿色 | 最近成功 |

节点显示当前数量；连线显示时间窗内流过的 Trace 数和最近触发时间。颜色不是唯一
表达方式，同时使用图标、标签和数字满足可访问性。

### 12.4 Trace Inspector

Trace 模式保留完整拓扑，但未经过的节点降为浅灰，只高亮该 Trace 的实际路径。
右侧时间线逐条显示：

- 时间；
- 节点和事件类型；
- 触发方式；
- 输入/输出引用；
- 摘要或有限错误信息；
- 跳转到原业务对象的入口。

第一版不在 Flow 页面提供批准、拒绝、重试或改状态按钮。用户通过引用进入原业务
界面操作，避免出现第二套写入口。

## 13. 首批流程定义

### 13.1 通用 Research → Execution

```text
[手动/RSS/Tavily]
  → [Research Wave]
  → [立项 Gate]
      ├─ rejected → [Research Wave]
      └─ approved → [Task: todo]
  → [Execution Wave]
  → [验收 Gate]
      ├─ rejected → [Execution Wave]
      └─ approved → [Task: in_review]
```

这个 Flow 主要证明 Task、Wave、Run、Artifact 和人工 Gate 的关联。

### 13.2 Coffee Material → Published Catalog

```text
[手动链接/历史素材]
  → [Coffee material ingress]
  → [Coffee review Wave]
  → [Candidate Artifact]
  → [Human decision]
      ├─ supplement → [Coffee review Wave]
      ├─ reject → [Rejected record]
      └─ approve/merge → [Verified catalog]
  → [Public API]
  → [Mini Program]
```

这个 Flow 证明跨工作区外部对象、人工决策和最终消费的端到端追踪。

### 13.3 Money Radar

```text
[Schedule]
  → [Tavily search]
  → [Generate report]
  → [Top2 opportunities]
  → [Daily event JSONL]
  → [Deduplicated master JSONL]
```

这个 Flow 证明 recipe step、文件引用和周期运行的留痕。

## 14. 插件生命周期与兼容性

### 14.1 插件新增

插件注册一个贡献后，服务校验并保存定义快照。新 Flow 立即出现在 Catalog；在首个
Event 前显示“尚未运行”。

### 14.2 插件升级

- 拓扑语义变化：增加 `flowVersion`；
- 新 Trace 使用新版本；
- 旧 Trace 继续使用旧快照；
- Catalog 默认显示最新版本，并允许查看历史版本统计。

### 14.3 插件停用或缺失

定义快照和事件保留；Catalog 标记“插件当前不可用”。历史 Trace 仍可读，无法解析
的外部跳转显示保存的标签和 ID，不尝试访问插件。

### 14.4 节点删除和改名

节点语义变化必须新建节点 ID 并升级 Flow 版本。仅标题变化可保持 ID。禁止在同一
版本中让同一个节点 ID 表示不同业务含义。

## 15. 安全、隐私和数据保留

- Flow API 继承当前 Taskboard 本地访问边界；第一版不开放云端能力；
- Reference URL 必须由受信插件生成，前端仅允许 `http/https` 和内部路由；
- 文件引用不提供任意路径读取 API；下载仍经过现有受控边界；
- Event 错误信息最多保存有限长度，写入前移除常见密钥、Authorization 和 Cookie；
- 插件声明允许进入 `metadata` 的字段白名单；
- Flow 不保存模型完整 Prompt、外部响应全文或用户凭证，但保存第 7.4 节要求的
  可读证据快照；
- 删除 Task/Wave 时不级联删除 Flow 历史，只让对应 Reference 变成历史快照；
- 第一版与现有本地数据库共同备份，不单独设计归档服务。

Event 历史默认保留。只有实际数据规模证明需要时，再增加按时间归档；不能在没有
容量证据时先设计冷热分层。

## 16. 失败处理与可观测性

### 16.1 拓扑注册失败

单个插件贡献非法时：

- 该 Flow 不进入当前 Registry；
- Taskboard 服务记录明确错误；
- 其他 Flow 和现有 Task/Wave 功能继续可用；
- 若数据库有旧快照，历史 Trace 仍可读。

### 16.2 Recorder 写入失败

- 业务成功不伪装成失败；
- 记录结构化诊断日志，包含 eventKey 和业务引用；
- 本地可重放事实使用相同 eventKey 补写；
- 外部事实不能确认时标为留痕缺口，不猜测成功或失败。

### 16.3 投影失败

查询服务按 Event 重建单个 Trace 投影。若某 Event 不符合保存的定义版本，Trace
显示“数据不一致”，但仍返回原始时间线供诊断，不影响其他 Trace。

### 16.4 服务重启

Flow 没有自己的运行租约，不承担任务恢复。Wave 重启恢复仍由 `WaveService` 和
`WaveScheduler` 处理；恢复结果作为新的 Flow Event 记录。

## 17. 性能边界

第一版面向本地 SQLite：

- Catalog 查询只扫描按状态/时间索引的 Trace；
- Map 统计必须指定时间窗，默认 24 小时；
- Trace Inspector 单次最多返回一个 Trace 的事件；
- Event 列表分页，默认 100，最大 500；
- SSE 只通知定位字段，客户端收到后重新查询；
- 图布局只处理单个 Flow 定义，不把全部 Flow 合并为一张图。

不预先引入物化视图表。若真实数据证明 Map 聚合成为瓶颈，再增加可重建的统计缓存，
而不是把缓存作为事实源。

## 18. 交付阶段

### 阶段一：Flow 基础与 Wave 真实链路

- `FlowTopologyRegistry`、定义快照、Trace/Event/Link 表；
- Recorder、查询服务和只读 API；
- Wave Adapter；
- Research → Execution Flow；
- Flow Catalog、Flow Map、Trace Inspector；
- SSE 实时刷新。

完成标准：一条真实 Research Wave 从输入、Run、Artifact、人工批准到 Task `todo`
能够在同一 Trace 中完整显示。

### 阶段二：跨插件和配方

- Coffee Catalog Adapter 与完整咖啡发布链；
- Recipe step 事件；
- Money Radar Flow；
- 外部对象与文件引用解析。

完成标准：咖啡材料能追踪到正式档案和小程序消费入口；Money Radar 能显示每一步
命令链及输出文件。

### 阶段三：使用反馈后的针对性扩展

只根据实际问题选择：

- 聚合缓存；
- 历史归档；
- 更多筛选和跨 Flow 搜索；
- Flow 页面内的受控动作入口；
- 云端共享只读投影。

阶段三不是当前承诺，不能在阶段一顺手实现。

## 19. 验收场景

1. 无任何 Trace 时，注册 Flow 仍以“尚未运行”显示完整拓扑；
2. 手动输入 Research Wave 后，源节点出现 `received`；
3. Run 开始、完成和 Artifact 生成按顺序出现在同一 Trace；
4. `promote_task` 等待审批时，Flow Map 的 Gate 显示 waiting；
5. 批准后 Task 到 `todo`，Trace 显示 Gate 和 Task 节点成功；
6. 拒绝后 Trace 展示 rejected 回边，Wave 继续留在原业务闭环；
7. Run 失败时 Map 显示失败节点，Trace 显示有限错误和 Run 引用；
8. 重复写入同一 eventKey 不产生重复 Event；
9. 插件升级后，新旧 Trace 分别使用正确的定义版本；
10. 插件未加载时历史 Trace 仍可展示；
11. Task/Wave 原有看板、详情、调度和审批行为不变；
12. Coffee 与 Money Radar 接入时不需要前端读取其私有数据库；
13. Flow 页面不提供绕过原业务边界的状态修改入口；
14. 当前 Taskboard 服务关闭并重启后，所有 Trace 和历史引用仍可读。

## 20. 设计决策总结

| 决策 | 选择 | 原因 |
| --- | --- | --- |
| 流程来源 | 插件代码声明 | 无用户编辑需求，稳定、可版本化 |
| 执行所有权 | 保留在现有模块 | 避免第二套调度和通用工作流引擎 |
| 历史记录 | 不可变 Event | 可审计、可重建投影 |
| 数据保存 | 有限证据快照 + 引用 + 哈希 | 删除原对象后仍可读，又不复制完整领域库 |
| 拓扑版本 | 首次运行时保存快照 | 插件升级后历史仍可读 |
| UI 结构 | Catalog → Map → Trace | 避免无限全局画布 |
| 操作入口 | 原 Task/Wave/插件界面 | 保持唯一写入边界 |
| 首期部署 | 本地 SQLite | 与现有 Wave V1 边界一致 |
| 性能策略 | 索引查询，必要时再缓存 | 避免没有证据的基础设施 |

最终形成的系统不是一个新的通用工作流产品，而是 Taskboard 上方的一层业务运行
可观测能力：插件清楚声明业务如何连接，所有真实处理保留输入、输出和触发事实，
用户通过一张稳定、可追溯的图理解并管理整个业务闭环。
