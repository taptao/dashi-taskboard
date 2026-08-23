# OpenClaw 咖啡机制退出运行手册(coffee-openclaw-exit-runbook)

更新:2026-08-23。本文档只盘点与规划;任何停用/切换需用户授权后执行。

## 远端环境

- 主机:192.168.31.150(端口 30022,user root,IdentityFile ~/.ssh/id_ed11111)
- OpenClaw 工作区:`/root/.openclaw/workspace`
- cron 持久化:`/root/.openclaw/cron/jobs.json`(gateway 读取,无独立 CLI)

## 咖啡单元盘点(只读,2026-08-23)

| 单元 | 类型 | 启用 | 调度 | 最近状态 | 输入/输出 | 新路径 |
| --- | --- | --- | --- | --- | --- | --- |
| `9ba306aa` Coffee Waves 自适应触发器(Value Gate v2) | OpenClaw cron | ✅ | `20 15 * * 1` | error | 咖啡素材 → Wave 决策 | 被 Coffee Catalog + Taskboard Wave 审核取代 |
| `09610abb` Coffee Waves 每日复盘(Daily Review) | OpenClaw cron | ✅ | `30 21 * * *` | error | 复盘 → 下一轮策略 | 被 Coffee Review Wave 取代 |
| `876e77d9` Coffee Waves 每日内容脉冲(Daily Pulse) | OpenClaw cron | ✅ | `10 9 * * *` | error | 素材采集 → 候选 | 被 review-materials 素材入口取代 |
| `coffee_knowledge_api.service` | systemd | ✅ running | — | running(端口 8000) | 旧咖啡 API | 被独立 Coffee Catalog(8002)取代 |
| `coffee-catalog-service` supervisor ini | supervisor(未运行) | — | — | 未监听 8002 | — | 独立工作区 `/Users/tmw/study/coffee-catalog` 已运行 |
| `board_server`(8765)/`weekly_board_server`(8775) | 常驻进程 | ✅ | — | running | 通用看板 | 保留(非咖啡单元) |
| FreshRSS daily digest | OpenClaw cron | ✅ | `30 8 * * *` | error | 通用 RSS | 保留(RSS 属未来 Provider 范围) |

停用范围:启用中的咖啡 cron 共 4 个(以 jobs.json 实际 enabled 为准,按名称/消息含 coffee/咖啡 判定)+ coffee_knowledge_api.service。

公共域名 api.compassway.fun(106.54.239.24)当前仍指向旧 API;正式切换需把 /v1/public/* 指向独立 Coffee Catalog(外部变更,须授权)。
无未映射咖啡单元阻塞。

## 并行对照(有界观察窗,2026-08-23)

- 旧路径:3 个咖啡 cron 最近一次运行均为 error,观察窗内无新输入、无新候选。
- 新路径:本会话录入 legacy_material(ocr.txt)+ manual_link(左转咖啡渠道)2 条素材,
  Wave 审核产生 5 条候选,人工 verify 通过 1 条(54268ecb 格拉纳庄园瑰夏),
  正式 API 列表/详情可见(含来源左转咖啡),小程序正式档案页可读。
- 结论:观察窗内旧路径空输入、新路径产生并发布 1 条正式档案;差异记录在案。

## 停用命令(未执行,待授权)

```bash
# 1) 备份 cron 配置
cp /root/.openclaw/cron/jobs.json /root/.openclaw/cron/jobs.json.coffee-exit-$(date +%F).bak

# 2) 停用 3 个咖啡 cron(仅翻转 enabled,不删除)
python3 - <<'PYEOF'
import json
path = "/root/.openclaw/cron/jobs.json"
data = json.load(open(path))
coffee_ids = {j["id"] for j in data["jobs"] if "coffee" in (j.get("name","")+j.get("payload",{}).get("message","")).lower() or "咖啡" in (j.get("name","")+j.get("payload",{}).get("message",""))}
for job in data["jobs"]:
    if job["id"] in coffee_ids:
        job["enabled"] = False
json.dump(data, open(path, "w"), ensure_ascii=False, indent=2)
PYEOF

# 3) 停用旧咖啡 API(systemd)
systemctl disable --now coffee_knowledge_api.service
```

## 恢复命令(未执行)

```bash
# 1) 恢复 cron 配置
cp /root/.openclaw/cron/jobs.json.coffee-exit-$(date +%F).bak /root/.openclaw/cron/jobs.json

# 2) 恢复旧咖啡 API
systemctl enable --now coffee_knowledge_api.service
```

恢复只启动被停用的咖啡单元,不触碰其他 OpenClaw 项目。

## 后续

- 正式切换需用户授权(见 Task 6):切换消费路径 → 停用 → 重启验证 → 失败即回滚。
- 历史数据保留:源目录、jobs.json.bak、cron 备份一律不删除。

## 执行记录(2026-08-23,用户授权后)

- 小程序 base URL 切换为 `http://127.0.0.1:8002`(本地启动;生产域名切换留待后续授权)。
- 远端备份:`/root/.openclaw/cron/jobs.json.coffee-exit-2026-08-23.bak`(31223 字节)。
- 停用 4 个启用中的咖啡 cron(enabled=false,共 14 个咖啡相关 job,其余 10 个本就停用)。
- `systemctl disable --now coffee_knowledge_api.service` → inactive,端口 8000 不再监听。
- 非咖啡单元(board/weekly/FreshRSS)未受影响。
- 停用后验证:Taskboard 重启健康;新 manual_link 素材入库(materialId e12c2eb6);
  新 Wave 5 条候选;verify 决定 applied(实体 59e11124);幂等重放无重复行
  (该实体 2 行决定分别为旧冲突测试与本次验收,decisionId 不同);
  正式 API 列表/详情可见(v1,含来源)。
- 历史数据保留:jobs.json 备份、OpenClaw 源目录、catalog-data 均未删除。

## 域名侧切换(frp,2026-08-23 用户授权)

拓扑:api.compassway.fun → 106.54.239.24(frps:18080)→ frp 隧道 → 192.168.31.150:8002(独立 Coffee Catalog)。

- 备份:`/root/github/docker/frpc/frpc.ini.coffee-cutover-2026-08-23.bak`。
- frpc.ini `local_port` 8000 → 8002;重启 frpc 容器(host 网络)。
- 独立目录部署到远端:`/root/study/coffee-catalog`(rsync,排除 .venv/.git;raw 2694 文件)。
- 远端 venv:python3.12 + requirements + harbor editable;systemd 单元
  `/etc/systemd/system/coffee_catalog_api.service`(127.0.0.1:8002,Restart=always)。
- 公网验证:healthz ok;`/v1/public/bean-entities` 8 条 verified;详情含来源。
- 数据同步:远端 catalog-data 为 Mac 工作区同步副本;数据变更后需 rsync 同步(见下)。

## 同步与恢复

- 数据同步:`rsync -a /Users/tmw/study/coffee-catalog/catalog-data/ 192.168.31.150:/root/study/coffee-catalog/catalog-data/`
- 域名回滚:还原 `frpc.ini.coffee-cutover-2026-08-23.bak` → `docker restart a658731bb749`。
- 旧 API 恢复:`systemctl enable --now coffee_knowledge_api.service`(隧道需同时指回 8000)。
