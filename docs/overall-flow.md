# 咖啡 × Wave 整体流程总览

更新时间:2026-08-25。本文把 Wave 核心、波次工作台(长期主题流)、咖啡素材闭环、
小程序消费、执行闭环与旧机制退出串成一条完整的业务主线,说明各部件如何配合。

## 0. Wave 插件体系(2026-08-24 扩展)

Wave 按"能力接缝 + 插件注册"分层,policy 为声明式配置,各维度独立可插拔:

| 维度 | 配置(policy) | 插件 | 说明 |
| --- | --- | --- | --- |
| 调度 | `cadence` | `server/waves/cadence.mjs` | manual / interval(5-60 分) / cron 表达式(本地时区) |
| 数据源 | `provider[]`(可多源) | `input-providers/*` | manual / rss / tavily / ref(引用注册源) |
| 命名源 | `provider:{type:"ref",id}` | `sources/`(JSON 注册表) | 多波共享同一源配置;API `GET/POST/DELETE /api/wave-sources` |
| 执行器 | `executor` | `executors/*` | local / codex-research / codex-task / coffee-review / deepseek(直连 API) / recipe(命令链) |
| 配方 | `executor:{type:"recipe",recipeId}` | `recipes/`(注册表) | 命令链模板:money-radar(远端 OpenClaw 固化版)、local-demo;API `GET /api/recipes` |
| 落盘 | `output` | `outputs/*` | file + jsonl:每次 run 的 artifact 追加写;写失败 = run 失败(可重试,幂等) |
| 外部系统 | — | `extensions/` | coffee-catalog(素材/候选/决定回写) |

UI(任务详情 Wave 区域):创建表单可选全部执行器、数据源列表(动态增删)、
cron/interval/手动节奏、落盘路径;详情展示数据源标签、输入材料列表、
Run/Artifact 历史;控制含推进/暂停/恢复/批准/拒绝;任务卡片显示 Wave 状态徽标。

模型侧:DeepSeek 直连(`executor.type=deepseek`)复用 zcode 配置
(`~/.zcode/v2/config.json` 的 openai-compatible provider),支持 research 与
coffee-review 两类波;输出经 JSON 提取容错 + `reasoning_effort`(默认 low)。

## 0.5 波次工作台(长期主题流,2026-08-25 验证)

波次工作台把"线索 → 五阶段产物 → 人工批准 → 原生任务"收敛为一条流:

```text
Project Waves tab → Stream API → WaveService
  → DeepSeek Harness Worker(受限 6 工具,每 Run 一个子进程)
  → wave_finish → staged Artifact 事务(原子晋升)
  → 人工 Gate(approve/reject)→ 原生 Task(事务内创建)
```

操作路径(已用真实两波验证,含跨波链接):

1. 项目 "波次" 标签 → 创建长期主题流(title + objective)或选择已有流。
2. "添加材料" 持续收录线索(manual provider)。
3. "运行一波" → `POST /api/wave-streams/:id/actions/run` → WaveService 认领
   controller wave(kind=stream,executor=deepseek-harness)。
4. WaveService 签发短时 Run Token,spawn `dsh-jsonrpc-agent` 子进程
   (DSH_CORDIS_CONFIG = `integrations/deepseek-harness/worker.cordis.yml`),
   经 JSON-RPC 下发目标与阶段契约;Worker 只有六个 `wave_*` 工具,全部回写
   本机 internal Wave Run API(Bearer Token)。
5. Worker 按 sources → signals → insights → ideas → tasks 五阶段收敛,
   产出候选产物与链接,最后 `wave_finish`(request_gate / continue /
   no_change / complete_wave)。
6. `finishStreamRun` 单事务:候选原子晋升为 wave_artifacts(client_key 持久化,
   content_hash 去重)、链接按 key 解析(支持跨波引用先前波产物)、
   requiresGate 候选生成 pending wave_gates;Run 成功 + wave 状态更新。
7. 界面/API 批准 Gate → 事务内创建原生 Task(todo),idea 产物 promoted,
   tasks 阶段生成 task_reference 产物 + creates_task 链接;全部 Gate 处理完
   controller 回 ready,可跑下一波。

本地 Harness 环境(未打包发布支持):

| 项 | 值 |
| --- | --- |
| 服务器环境 | `DEEPSEEK_HARNESS_ROOT`(deepseek-harness 仓库路径) |
| Harness 运行时 | `$DEEPSEEK_HARNESS_ROOT/packages/examples/jsonrpc-demo/lib/bin.js` |
| Worker 插件 | `integrations/deepseek-harness/worker.js`(6 个 wave_* 工具) |
| Worker 组合 | `integrations/deepseek-harness/worker.cordis.yml`(禁用 workspace 上下文/skills/bash/jobs) |
| 会话目录 | `WAVE_HARNESS_SESSION_ROOT`(默认数据目录下 `wave-harness-sessions`) |
| 回调用地址 | 本机 `http://127.0.0.1:<port>`(internal API) |
| 模型 | `DSH_MODEL`(默认 deepseek-v4-flash),密钥同 `DEEPSEEK_API_KEY`/zcode 配置 |
| 未配置时 | Run 以 `HARNESS_UNAVAILABLE` 失败,绝不静默回退直连 API |

UI:波次标签下五阶段板(来源 → 信号 → 洞察 → Idea → Task,显示活跃数与
所选波增量)、波次时间轴(当前状态 + 各 Wave,可选中、可对比上一波)、
检查器(Run 详情/阶段变化/产物/Gate 批准与拒绝 → 打开任务)。
手工复验:`TASKBOARD_URL=... PROJECT_ID=... node scripts/verify-wave-workspace-path.mjs`。


## 1. 系统组成

```text
┌─────────────────────────────────────────────────────────────┐
│ 微信小程序(coffee-brew-log,独立工作区)                        │
│   豆子图谱/档案列表/详情 ← 只读正式档案 API                   │
└──────────────┬──────────────────────────────────────────────┘
               │ https://api.compassway.fun(公网) 或 本地 127.0.0.1:8002
               ▼
┌─────────────────────────────────────────────────────────────┐
│ Coffee Catalog(独立 FastAPI/SQLite,/Users/tmw/study/coffee-catalog)│
│   正式档案(verified-only 公开 API)                            │
│   审核候选/证据/决定(幂等 decisionId)                         │
│   素材入口 review-materials(手动链接/历史素材)                │
│   部署:Mac 本地 8002 + 远端 192.168.31.150:8002(systemd)     │
└──────────────┬──────────────────────────────────────────────┘
               │ COFFEE_CATALOG_BASE_URL
               ▼
┌─────────────────────────────────────────────────────────────┐
│ Taskboard(Wave 引擎,本地 SQLite)                              │
│   研究波 codex-research → 立项门 → todo                       │
│   执行波 codex-task → 认领(in_progress)→ 验收门 → in_review  │
│   咖啡审核波 coffee-review → 五类人工决定 → 正式档案          │
│   定时调度/重启恢复/旧自动化所有权规则                        │
└─────────────────────────────────────────────────────────────┘
```

旧 OpenClaw 咖啡机制(远端 cron + 旧 API)已于 2026-08-23 停用归档,
历史数据与备份保留,可回滚。

## 2. 三条主线

### A. 研究 → 执行闭环(通用 Wave 主线)

```text
backlog 任务
  → 创建研究 Wave(本地或 Codex 研究执行器)
  → 运行:整理素材/调研 → wait_user / promote_task
  → 人工批准 promote_task → 任务到 todo,研究波完成
  → 创建执行 Wave(codex-task;完成后界面提供"创建下一条 Wave")
  → 运行:原子认领(任务 in_progress)+ Codex 工作区可写执行
  → 完成出 review_task → 人工批准 → 任务 in_review,执行波完成
  → 失败/拒绝/无输入 → 任务回 todo,可重试
```

人工门:只有用户能批准 `backlog → todo` 与 `in_progress → in_review`;
`in_review → done` 始终由用户完成。执行波拥有任务期间,
旧自动化按 `activeWave.ownsTask` 跳过,不会双头认领。

### B. 咖啡素材 → 正式档案 → 小程序消费(咖啡主线)

```text
素材(手动链接 / 历史 raw 素材)
  → POST /v1/review-materials(幂等,materialId + 候选匹配)
  → Wave Ingress(metadata.materialId)
  → 咖啡审核波运行:2 完整 + 2 疑似重复 + 1 异常 候选 + Codex 分析
  → 界面五类人工决定:批准 / 修改后批准 / 合并 / 继续补充 / 拒绝发布
  → 决定幂等回写 Coffee(decisionId;版本冲突 409 → 冲突 Artifact)
  → 全部裁决:批准者进入正式档案(is_verified=1)
  → 小程序豆子图谱/详情读取 verified-only 公开 API
```

正式数据硬门:公开列表/详情只返回已人工验证、未被拒绝或合并替代、
具备国家/产区/处理法与可追溯来源的档案。

### C. 旧机制退出(已完成)

```text
盘点远端咖啡 cron(4 个启用,均 error)+ 旧 API(8000)
  → 备份 jobs.json / 停用 cron(enabled=false)
  → systemctl disable 旧 API → 隧道 frp local_port 8000→8002
  → 独立目录部署远端 8002(systemd)+ 公网域名验证
  → 恢复命令就绪:还原备份 + enable 旧服务
```

## 3. 模型可替换

- 全局默认:`CODEX_TASKBOARD_DEFAULT_MODEL` / `..._REASONING_EFFORT`
  (每次 Run 认领时快照,历史 Run 不受影响)。
- 运行中热替换:ready 波界面模型/推理下拉即时生效;
  API 只允许改 executor.model/reasoningEffort,执行器类型与沙箱保留。
- 执行器沙箱固定:research/coffee-review = read-only,codex-task = workspace-write。

## 4. 状态回退语义(执行波)

| 场景 | 任务 | Wave |
| --- | --- | --- |
| 运行成功(review_task) | in_progress | waiting_review |
| 人工批准 | in_review | completed |
| 人工拒绝 | 回 todo | ready |
| 失败/超时/契约不符/落盘失败 | 回 todo | ready + 退避 |
| 无输入等非待审结果 | 回 todo | ready |
| 重启中断 | 回 todo | ready(只补跑一次) |
| 任务非 todo 时运行 | 不变 | TASK_NOT_CLAIMABLE(400) |

## 5. 配置与启动汇总

| 服务 | 路径 | 端口 | 启动 |
| --- | --- | --- | --- |
| Coffee Catalog(Mac) | /Users/tmw/study/coffee-catalog | 8002 | uvicorn api.main:app |
| Coffee Catalog(远端) | /root/study/coffee-catalog | 8002 | systemd coffee_catalog_api |
| Taskboard | 任意工作树 | 自由 | `npm run codex:shared`(共享 Codex 窗口 + 注入 + server) |
| 小程序 | /Users/tmw/study/coffee-brew-log | — | 微信开发者工具(本地 127.0.0.1:8002) |

Taskboard 实例配置持久化在 `~/.codex-taskboard.env`(0600,由
`scripts/start-shared-codex-cdp.sh` 自动加载):
`CODEX_TASKBOARD_INSTANCE_TOKEN/SECRET`、`COFFEE_CATALOG_BASE_URL`、
`TAVILY_API_KEY`(tavily 数据源必需);`DEEPSEEK_API_KEY` 可选覆盖 zcode 配置。

数据同步:Mac 与远端 catalog-data 变更后 rsync;域名切换经 frp 配置,
详见 `docs/coffee-openclaw-exit-runbook.md`。

## 6. 文档索引

- Wave 设计/计划:`docs/superpowers/specs/2026-08-22-wave-taskboard-integration-design.md`
- 波次工作台纵向切片计划:`docs/superpowers/plans/2026-08-25-wave-workspace-harness-vertical-slice.md`
- 执行闭环手册:`docs/wave-execution-loop.md`
- 咖啡目录运行手册:`docs/coffee-catalog-local-runbook.md`
- 素材入口:`docs/coffee-material-ingress.md`
- API 切换:`docs/catalog-api-cutover.md`
- OpenClaw 退出:`docs/coffee-openclaw-exit-runbook.md`
