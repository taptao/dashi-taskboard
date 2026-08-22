# Coffee Catalog × Wave 三阶段闭环设计

**状态：** 待用户确认

**日期：** 2026-08-22

**关联设计：** `docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md`

**关联计划：** `docs/superpowers/plans/2026-08-22-wave-core-v1-implementation.md`

## 1. 摘要

本设计以咖啡豆资料库作为 Taskboard Wave 的第一个真实业务扩展，完成以下闭环：

```text
已有咖啡素材
  → Coffee Catalog 候选档案
  → Wave 分批分析与补充
  → Taskboard 人工审核
  → Coffee Catalog 正式档案
  → 微信小程序读取
  → 旧 OpenClaw 咖啡任务退出
```

整体按三个产品阶段交付：

1. 通用 Wave Core：Taskboard 获得任务级持续推进、产物记录和人工 Gate。
2. Coffee Catalog 纵向闭环：迁出 OpenClaw，接入真实咖啡档案并完成审核回写。
3. 小程序接入与旧机制退出：正式数据被业务消费，旧任务停止且不影响系统运行。

设计坚持两个边界：Taskboard 不保存咖啡领域主数据；Coffee Catalog 不承担通用任务编排。两者通过小型 Adapter 和稳定 HTTP API 协作，不在第一版建设插件市场、消息队列、工作流 DSL 或通用 Connector SDK。

## 2. 已核对的现状

本机当前咖啡资产位于 `/Users/tmw/.openclaw/workspace/coffee_knowledge`。设计核对时观察到：

- `data/raw/` 下约有 2694 个原始采集文件，可作为可追溯证据；
- SQLite 主库 `api/coffee_knowledge.db` 包含 192 条旧 `beans` 商品记录；
- 已有 125 条 `bean_entities` 标准档案和 163 条 `bean_listings` 商品记录；
- 已有淘宝/CDP/Chrome 插件、OCR、LLM 抽取、字段字典、质量检查与合并脚本；
- `bean_entities` 已区分标准档案与商品记录，无需重新发明 `BeanProfile + BeanOffering` 表；
- 125 条标准档案当前均未人工确认；
- 98 条候选满足国家、处理法以及至少一个地点字段的最低结构条件；
- `transparency_score` 反映字段完整程度，但高分样本仍可能混入店铺名、完整商品标题、多 SKU 文案或错误归并，不能替代人工审核。

这些数字是设计时的本机快照，实施时必须重新读取，不作为固定业务常量。

## 3. 目标与非目标

### 3.1 目标

- 保留已有原始素材、SQLite 数据、采集和抽取成果；
- 将 Coffee Catalog 从 `.openclaw/workspace` 迁到独立业务边界；
- 用轻量扩展接口证明 Taskboard 可以承载不同业务工作流；
- 让 Wave 每轮产生少量、可判断、可追溯的咖啡审核材料；
- 让审核决定可靠回写 Coffee Catalog；
- 只有人工确认的档案才能被微信小程序读取；
- 完成新链路验证后安全停止旧 OpenClaw 咖啡任务。

### 3.2 非目标

- 不把 Coffee Catalog 数据表搬进 Taskboard；
- 不重写全部咖啡采集脚本或重新抓取已有素材；
- 不用 `transparency_score` 自动批准档案；
- 不在首版建设动态插件安装、插件市场、脚本沙箱或权限 DSL；
- 不在首批闭环恢复全部淘宝、公众号、小红书等自动采集；
- 不让 Codex 自动跨越人工发布 Gate；
- 不把微信小程序运行状态耦合到 Wave 或 Taskboard。

## 4. 系统边界

### 4.1 Taskboard Core

Taskboard 继续负责：

- Task 及积压、待办、进行中、审核中、完成状态；
- Wave、Run、Ingress、Artifact 和人工审核记录；
- 调度、失败可见性、暂停和恢复；
- 通用 Codex 执行器；
- 通过扩展注册表发现业务 Adapter 与审核动作。

Taskboard 不理解产区、庄园、品种、处理法、商品 SKU 等咖啡字段。

### 4.2 Coffee Catalog

Coffee Catalog 负责：

- 原始素材及来源证据；
- `bean_entities` 标准档案；
- `bean_listings` 商品和销售记录；
- 字段标准化、完整度计算、候选筛选和归并操作；
- 审核状态、版本和审核历史；
- 小程序和其他业务端的正式查询 API。

### 4.3 Coffee Taskboard Extension

Coffee 扩展是两者之间的薄适配层，负责：

- 从 Coffee Catalog 拉取候选档案并转换为 Wave Ingress；
- 把档案、证据、冲突和建议渲染为 Taskboard 审核材料；
- 把批准、修改、合并、补充和拒绝映射为 Coffee Catalog API 调用；
- 把回写结果映射为 Wave Run 与 Task 状态变化；
- 暴露依赖健康状态。

它不直接打开 Coffee Catalog SQLite，也不复制咖啡领域规则。

### 4.4 微信小程序

微信小程序只调用 Coffee Catalog 正式查询 API，不访问 Taskboard。Wave 或 Taskboard 暂停时，已发布档案仍应正常查询。

## 5. 轻量扩展模型

Taskboard 第一版只保留四个稳定扩展点：

```text
TaskboardExtension
├── sourceAdapter       信息从哪里进入 Wave
├── executors[]         如何分析或执行
├── reviewActions[]     人可以做哪些领域决定
└── detailRenderer      领域审核材料如何展示
```

Coffee 扩展注册为：

```text
coffee-catalog
├── sourceAdapter: coffee-catalog
├── executor: coffee-review
├── reviewActions:
│   ├── verify
│   ├── update-and-verify
│   ├── merge
│   ├── enrich
│   └── reject
└── detailRenderer: coffee-bean-review
```

首版可用静态模块注册，不要求动态发现或第三方安装。等第二个真实业务接入后，再从重复实现中提取更通用的注册协议。

## 6. 咖啡档案状态与 Task 状态

咖啡档案状态和 Taskboard 任务状态含义不同，不能复用同一字段：

| Coffee Catalog 状态 | 含义 | 对应 Taskboard 状态 |
| --- | --- | --- |
| `candidate` | 尚未处理的候选档案 | `backlog` |
| `enriching` | 正在补充证据或字段 | `in_progress` |
| `ready_review` | 已生成可审核材料 | `in_review` |
| `verified` | 已人工审核，可正式发布 | `done` |
| `rejected` | 已审核但不发布 | `done` |
| `superseded` | 已合并进其他档案 | `done` |

`done` 只表示本次审核任务结束。小程序发布资格只由 Coffee Catalog 的 `verified` 决定。

旧审核任务保持不可变审计记录。已发布档案以后发现新冲突时创建新审核任务，不重新打开旧任务。

## 7. 正式数据硬规则

微信小程序正式接口必须同时满足：

- `is_verified = true`；
- 档案未被拒绝或合并替代；
- 国家已知；
- 产区、庄园或处理站至少一项已知；
- 处理法已知；
- 至少有一个可追溯来源；
- 已处理已知冲突，或明确标记仍有争议；
- 当前审核版本与档案版本一致。

品种、等级、风味允许未知，但 API 必须返回未知而不是编造默认值。

Coffee Catalog 应保存：

- `verification_status`；
- `verified_at`；
- `verified_by`；
- `verification_note`；
- `verification_version`；
- 最近一次审核决定 ID。

现有 `is_verified` 可继续作为小程序查询的直接开关，以上信息用于审计与并发控制。

## 8. 候选筛选和归并规则

### 8.1 预检查

Wave 创建审核任务前检查：

1. 名称污染：店铺名、网页后缀、规格、价格、营销文案是否混入标准名称；
2. 身份冲突：国家、产区、庄园、品种、处理法、产季或批次是否矛盾；
3. 疑似重复：是否存在核心字段高度相似的档案；
4. 来源证据：是否能从商品记录或原始采集文件回溯；
5. 最低结构：是否满足进入人工审核的最小字段条件。

`transparency_score` 只用于排序和提示，不用于自动发布。

### 8.2 归并等级

**确定匹配：** 国家、地点、品种、处理法以及产季或批次核心字段一致，可自动关联同一档案，但不自动执行不可逆合并。

**疑似匹配：** 国家、品种、处理法一致，但地点、商业名称或别名有差异，由 Wave 生成合并建议并等待人工选择。

**禁止自动合并：** 处理法、庄园、处理站、批次或产季明显不同。风味和营销名称不能作为身份主键。

### 8.3 首批策略

每个审核批次固定为 5 条：

- 2 条结构完整档案；
- 2 条疑似重复档案；
- 1 条明显异常档案。

第一批用来证明正常批准、合并和修正三条路径，而不是追求吞吐量。批次大小后续可配置，但首版不做复杂优先级引擎。

## 9. Wave 运行路径

一轮 Coffee Review Wave 的真实路径是：

```text
Coffee Catalog 候选 API
  → CoffeeSourceAdapter 生成 Ingress
  → coffee-review Executor 生成结构化建议
  → Wave 保存 Run 与 Artifact
  → Taskboard 创建或更新审核 Task
  → 用户提交审核动作
  → Wave 调用 Coffee Catalog 决策 API
  → Coffee Catalog 原子更新档案与审核记录
  → Taskboard 在回写成功后结束任务
  → 小程序正式 API 可见结果
```

Coffee Review Executor 的输出必须是结构化数据，至少包含：

- 候选档案 ID 和版本；
- 建议动作；
- 当前字段及证据引用；
- 缺失字段；
- 冲突字段；
- 疑似重复档案；
- 建议原因；
- 不确定项。

Codex 不能直接写 Coffee Catalog，也不能把建议标记为人工决定。

## 10. 审核界面

Taskboard 审核卡显示：

- 标准名称和档案完整度；
- 国家、地点、品种、处理法、等级、产季和风味；
- 每个关键字段的来源证据；
- 名称污染、冲突、缺失和疑似重复提示；
- Wave 的建议与不确定性；
- 当前 Coffee Catalog 版本。

用户可以：

1. 批准；
2. 修改后批准；
3. 与指定档案合并；
4. 请求继续补充；
5. 拒绝发布。

点击决定后，界面显示“回写中”。只有 Coffee Catalog 返回成功，任务才进入 `done`。有实质新增审核 UI，因此最终合并前需要用户在真实 Codex Taskboard 界面确认。

## 11. Coffee Catalog API

第一版只增加闭环必需接口：

```text
GET  /api/review-candidates?limit=5
GET  /api/bean-entities/{id}/evidence
POST /api/bean-entities/{id}/verify
POST /api/bean-entities/{id}/update-and-verify
POST /api/bean-entities/{id}/request-enrichment
POST /api/bean-entities/merge
POST /api/bean-entities/{id}/reject
GET  /api/public/bean-entities
GET  /api/public/bean-entities/{id}
```

所有决定请求都携带：

```json
{
  "decisionId": "taskboard-wave-review-id",
  "expectedVersion": 7,
  "reviewedBy": "user-id",
  "reviewNote": "审核说明"
}
```

`update-and-verify` 额外携带允许修改的字段；`merge` 携带来源档案、目标档案及两者版本。

Coffee Catalog 必须在单个数据库事务中完成领域修改、审核记录和决定 ID 落库。相同 `decisionId` 重试返回第一次结果，不重复执行。

## 12. 一致性与失败恢复

本设计不引入分布式事务或消息队列，采用可重试的同步 API 和幂等决定：

1. Taskboard 先持久化人的审核决定；
2. Wave 调用 Coffee Catalog；
3. Coffee Catalog 以 `decisionId` 幂等处理；
4. 成功后 Wave 保存回写结果并结束 Task；
5. 网络错误时 Task 保持“回写中/需要重试”，不会假装完成；
6. `expectedVersion` 不一致时停止写入并生成新的冲突 Artifact；
7. 重启后 Scheduler 只恢复未确认完成的回写；
8. Codex 分析失败只结束本次 Run，不改变档案发布状态；
9. Coffee Catalog 不可用时，Taskboard 其他项目和无 Coffee Wave 的任务保持正常；
10. Wave/Taskboard 不可用时，小程序仍读取已有正式档案。

## 13. 三阶段交付

### 阶段一：通用 Wave Core

沿用 `2026-08-22-wave-core-v1-implementation.md`，交付：

- Wave、Run、Ingress、Artifact；
- 手动和定时触发；
- 本地与 Codex Research Executor；
- 暂停、恢复、失败可见性和重启恢复；
- 人工审核 Gate；
- capability-gated UI；
- 与现有 Taskboard 自动执行链的最小兼容路径。

验收：普通研究任务能够产生可审阅结果，经人工批准后进入现有任务执行链，无 Wave 任务不受影响。

### 阶段二：Coffee Catalog 纵向闭环

交付：

- Coffee Catalog 从 OpenClaw 目录独立迁出；
- 保留 SQLite、原始素材、字典与必要脚本；
- Coffee Catalog 审核 API 和公开正式数据 API；
- Coffee Taskboard Extension；
- 咖啡审核材料与五种审核动作；
- 首批“2 完整 + 2 重复 + 1 异常”真实审核；
- 审核决定幂等回写。

验收：五条真实档案在 Taskboard 中完成不同审核路径，Coffee Catalog 数据正确更新，重复回写不重复修改，未经审核的档案不出现在正式 API。

### 阶段三：小程序接入与 OpenClaw 退出

交付：

- 小程序搜索、筛选和详情只读取正式 API；
- 必要采集任务改由 Codex/Wave 调度；
- 新旧链路在有限窗口内对照验证；
- 停止并移除对应 OpenClaw 咖啡调度；
- 更新运行、恢复、备份和接入文档；
- 依据 Coffee 扩展实践决定哪些接口值得正式抽象。

验收：停止 OpenClaw 对应任务后，新素材仍能进入、审核和发布；小程序稳定读取已审核数据；重启 Taskboard 和 Coffee Catalog 后未完成任务可继续；旧目录不再是运行时依赖。

## 14. OpenClaw 退出策略

不能先删除 OpenClaw 再迁移。退出按以下顺序：

1. 只读盘点旧任务、定时规则、环境变量、数据目录和运行入口；
2. 复制到独立 Coffee Catalog 工作区，并记录文件清单、数据库哈希和原始素材数量；
3. 新服务只读启动，验证查询结果与旧服务一致；
4. 切换审核写入到新服务，旧服务进入只读；
5. 跑通至少一个完整五条审核批次；
6. 小程序切换到新正式 API；
7. 停止旧咖啡调度并观察；
8. 确认无调用和数据差异后，移除 OpenClaw 运行依赖；
9. 旧目录先归档，不在同一变更中删除原始素材。

本设计只授权迁移和停用明确属于咖啡闭环的 OpenClaw 机制，不授权删除 OpenClaw 的其他项目或历史数据。

## 15. 可观测性

第一版只需要能回答四个问题：

- 本轮从哪个来源取得哪些候选？
- Codex 给出了什么建议和证据？
- 用户做了什么决定？
- Coffee Catalog 是否成功执行并返回哪个版本？

每个 Coffee Wave Run 记录候选 ID、来源游标、Artifact、Task ID、decisionId、Coffee Catalog 结果版本和错误摘要。敏感鉴权信息、完整 Cookie 和大体积原始图片不复制进 Taskboard。

## 16. 验收闭环

整体工作完成必须同时满足：

1. 通用 Wave Core 在本地 Taskboard 真实界面可创建、推进、暂停、恢复和审核；
2. Coffee Catalog 已脱离 `.openclaw/workspace` 作为运行时路径；
3. 现有 125 条候选、163 条商品及原始素材迁移前后有清单核对；
4. 首批五条覆盖批准、修改、合并、补充或拒绝中的至少三条路径；
5. 决定回写成功前 Task 不会显示完成；
6. 未审核档案不会从正式 API 返回；
7. 微信小程序只使用正式 API，并能展示至少一条新审核档案；
8. 停止旧 OpenClaw 咖啡任务后，新链路仍可产生并完成审核；
9. Taskboard、Coffee Catalog 任一服务短暂失败不会损坏审核决定；
10. 重启后未完成 Wave 能继续，已完成决定不重复执行；
11. 用户在真实 Codex Taskboard 界面确认新增审核体验；
12. 运行、恢复、备份、扩展接入和 OpenClaw 退出文档齐全。

## 17. 关键决策

- 采用三阶段产品路线；原通用设计的更细技术阶段作为阶段内部实施拆分；
- Taskboard 可扩展，但咖啡主数据留在独立 Coffee Catalog；
- Coffee Catalog 是第一个纵向扩展，不是 Taskboard 内置特例；
- 首版使用静态扩展注册，不建设插件平台；
- 复用现有 `bean_entities` 和 `bean_listings`，不重复建模；
- `transparency_score` 不能替代人工验证；
- `is_verified = true` 是小程序正式数据硬门槛；
- 每批五条，先证明真实审核路径，再提高吞吐；
- Coffee Catalog 的决定接口负责事务和幂等；
- OpenClaw 先只读迁移、对照验证和停用，历史素材不随运行时一起删除。
