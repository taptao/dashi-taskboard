# Coffee Catalog × Wave 本地运行手册

## 独立路径与环境变量

两个服务完全独立,不共享代码目录与数据库:

| 服务 | 路径 | 端口 | 数据 |
| --- | --- | --- | --- |
| Coffee Catalog | `/Users/tmw/study/coffee-catalog` | 127.0.0.1:8002 | `catalog-data/coffee_knowledge.db` |
| Taskboard | 任意 dashi-taskboard 工作树 | 任意空闲端口 | 由 `CODEX_TASKBOARD_DATA_DIR` 指定 |

Coffee Catalog 环境变量(默认已指向独立工作区,无需设置):
`COFFEE_CATALOG_DB_PATH`、`COFFEE_CATALOG_DICTS_DIR`、`COFFEE_CATALOG_KNOWLEDGE_DIR`、`COFFEE_CATALOG_RAW_DIR`。

Taskboard 需要 `COFFEE_CATALOG_BASE_URL=http://127.0.0.1:8002` 才会注册 Coffee 扩展;
未设置时 Taskboard 其余功能完全不受影响。

## 启动

```bash
# 1. Coffee Catalog(独立仓库)
cd /Users/tmw/study/coffee-catalog/service
./.venv/bin/python -m uvicorn api.main:app --host 127.0.0.1 --port 8002

# 2. Taskboard(带 Coffee 扩展;示例端口 59487)
cd <dashi-taskboard 工作树>
CODEX_TASKBOARD_DATA_DIR=/tmp/tb-local \
CODEX_TASKBOARD_PORT=59487 CODEX_TASKBOARD_HOST=127.0.0.1 \
COFFEE_CATALOG_BASE_URL=http://127.0.0.1:8002 \
CODEX_EXECUTABLE=<codex 可执行文件> \
node server/index.mjs
```

## 健康检查

- Coffee: `curl http://127.0.0.1:8002/healthz` → `{"ok":true,...}`
- Taskboard: `curl http://127.0.0.1:59487/health`
- 正式档案(硬门): `curl http://127.0.0.1:8002/v1/public/verified-entities`
- 审核候选: `curl "http://127.0.0.1:8002/v1/review-candidates?limit=5"`

## 创建一个 Coffee Review Wave

1. 在 Taskboard 创建任务(建议状态 `in_review`),绑定工作区:
   `PATCH /api/tasks/:id` body `{"version":N,"developmentContext":{"type":"worktree","path":"/tmp/coffee-demo","branch":null}}`
2. 创建 Wave:
   `POST /api/tasks/:id/waves` body
   `{"kind":"coffee-review","objective":"...","cadence":{"type":"manual"},"policy":{"executor":{"type":"coffee-review","model":"<model>","reasoningEffort":"<effort>"}}}`
3. 推进:`POST /api/waves/:waveId/actions/run` body `{"version":N,"trigger":"manual"}`
4. 等待 Run 完成:Wave 进入 `waiting_review`,产生 5 条 `coffee-review-candidate` Artifact(2 完整 + 2 疑似重复 + 1 异常,按实际数据构成记录)。
5. 在任务详情 Wave 区域逐条做人工决定(批准 / 修改后批准 / 合并 / 继续补充 / 拒绝发布)。
6. 全部 5 条决定生效后:Wave `completed`,Task `done`,Coffee 正式档案更新。

## 决定接口与幂等

`POST /api/waves/:waveId/actions/coffee-decision`
body `{"runId","artifactId","action","expectedVersion","taskVersion","targetEntityId?","targetExpectedVersion?","patch?","reviewNote?"}`

- 相同 `decisionId`(由 runId+artifactId 派生)重试返回第一次结果,不重复执行。
- `expectedVersion` 陈旧 → Coffee 返回 409 → Taskboard 生成 `version_conflict` 决定 Artifact,界面显示冲突,需重新推进获取新批次。
- 网络失败 → 决定先落库为 `pending_remote`,Task 保持 `in_review`;重启 Taskboard 后自动重试。

## 恢复

- 服务重启:Taskboard 启动时把遗留 `running` Run 标记 `interrupted`,Wave 回 `ready`;
  对 `pending_remote` 的 Coffee 决定自动重放一次(幂等,不会重复写)。
- 备份:复制 `catalog-data/coffee_knowledge.db` 即可(含全部决定审计)。
- 迁移可重复执行:`service/scripts/migrate_review_schema.py --database <副本>` 二次运行为空操作。

## 已知边界

- 只监听 127.0.0.1;无鉴权、无多租户。
- 首次批次若某类别无法凑满,如实记录短缺口,不静默替换。
- `transparency_score` 仅用于排序与提示,不代表正确性。
