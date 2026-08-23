# Wave 执行闭环使用与运维手册(wave-execution-loop)

更新时间:2026-08-23。本手册覆盖 Wave 阶段二(执行闭环)的完整真实路径、
模型替换、状态回退与运维配置。

## 目标与真实路径

让一个已批准立项的任务由 Wave 驱动完成实现并停在 `in_review`:

```text
研究 Wave 运行(promote_task)
  → 人工批准 → 任务 backlog → todo,研究 Wave completed
  → 创建执行 Wave(kind=execution,executor=codex-task)
  → 运行:原子认领(任务 todo → in_progress)+ Codex 工作区可写回合
  → 完成:run decision = review_task,Wave waiting_review
  → 人工批准 → 任务 in_review + Wave completed
  → 失败/拒绝/no_change → 任务回 todo,Wave ready,可重试
```

人工门保持不变:`backlog → todo`(promote_task 批准)与 `in_progress → in_review`
(review_task 批准)都只能由用户完成;执行器从不直接移动任务状态。

## 使用步骤

1. **研究立项**:任务 backlog 上创建研究 Wave(codex-research),运行,人工批准
   `promote_task` → 任务到 todo。
2. **创建执行 Wave**:任务详情 Wave 区域 → 创建表单 → Wave 类型选"执行",
   执行器选"Codex 执行" → 创建。若任务已有 completed/canceled 历史 Wave,
   先点"创建下一条 Wave";历史 Run 与 Artifact 仍保留。
3. **推进**:点"立即推进"(或等定时节奏)。任务被认领为 in_progress,
   Codex 在任务绑定的 worktree/工作区以 workspace-write 执行。
4. **验收**:Codex 完成出 `review_task`,Wave 进入待决策;人工批准后任务
   到 in_review、Wave completed;拒绝则任务回 todo,可修改后重跑。

## 模型可替换

### 全局默认(服务启动时)

- `CODEX_TASKBOARD_DEFAULT_MODEL` / `CODEX_TASKBOARD_DEFAULT_REASONING_EFFORT`
  (或 server options `defaultModel`/`defaultReasoningEffort`)
- 执行器模型解析顺序:Wave policy 指定 → 全局默认 → null
- 每次 Run 的模型在**认领时快照**进 `wave_runs.resolved_config_json`;
  之后修改默认或热替换只影响新 Run,历史 Run 不变。

### 运行中热替换(Wave ready 状态)

- 界面:ready 的执行/研究波(Codex 类执行器)显示"模型"与"推理强度"下拉,
  改动即时 PATCH 生效。
- API:`PATCH /api/waves/:id` body `{version, policy:{executor:{model, reasoningEffort}}}`。
- 约束:ready 态只允许改 `executor.model`/`reasoningEffort`;
  其他字段(objective/cadence/policy 其余部分)仍返回 400 `WAVE_NOT_EDITABLE`;
  执行器类型与沙箱始终保留(模型补丁不会把 codex-task 改成 local)。

## 状态与回退语义

| 场景 | 任务 | Wave | 说明 |
| --- | --- | --- | --- |
| 运行成功(review_task) | in_progress | waiting_review | 等待人工批准 |
| 人工批准 | in_review | completed | 执行闭环结束 |
| 人工拒绝 | 回 todo | ready | 可修改后重跑 |
| 执行失败(非零退出/超时/契约不符) | 回 todo | ready + 退避 | 重试 |
| 无输入等非待审结果(no_change/continue) | 回 todo | ready | 不会卡死 |
| 服务重启中断运行 | 回 todo | ready | 只补跑一次 |
| 任务非 todo 时运行 | 不变 | ready | `TASK_NOT_CLAIMABLE`(400) |

## 并发与兼容

- 执行波拥有任务期间(ready/running/waiting_review/blocked/paused),
  旧自动化提示词按 `activeWave.ownsTask === true` 跳过该 todo 任务。
- 认领与任务状态迁移在同一个 `BEGIN IMMEDIATE` 事务内,无竞态窗口。
- 无 Wave 的任务继续走旧自动化,行为不变。

## 实现边界(阶段二范围)

- 复用 `spawnCodexTurn` 等现有 Codex 进程基础设施,不复制 spawn 逻辑。
- 执行回合为 ephemeral、workspace-write、approval never;不写 `ai_chat_*` 表。
- 执行目录按任务已绑定的 worktree → 任务线程 workspace → 项目 workspace 顺序解析;
  `codex-task` 是服务端拥有的独立 ephemeral Run,不会创建、恢复或改写可见的
  Codex 任务会话。阶段二不做候选自动物化、不做外部发布、不做
  `in_review → done` 自动推进。
- 阶段二完成后,旧自动化 Prompt 的"扫描全部 todo"迁移到 Wave API 属后续发布周期,
  当前兼容入口保留。
