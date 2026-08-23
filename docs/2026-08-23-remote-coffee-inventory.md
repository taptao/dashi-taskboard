# 远端咖啡机制盘点报告(2026-08-23,只读)

主机:192.168.31.150(root, ssh 别名)。所有命令只读,未做任何状态变更。

## 发现

- systemd:`coffee_knowledge_api.service` active running(端口 8000)= 旧咖啡知识 API。
- OpenClaw cron(`/root/.openclaw/cron/jobs.json`):3 个启用的咖啡任务全部最近 error:
  - 9ba306aa Coffee Waves 自适应触发器(Value Gate v2) `20 15 * * 1`
  - 09610abb Coffee Waves 每日复盘(Daily Review) `30 21 * * *`
  - 876e77d9 Coffee Waves 每日内容脉冲(Daily Pulse) `10 9 * * *`
- 另有 10 个停用的一次性咖啡任务(历史触发,enabled=false)。
- 8002 无监听(远端 coffee-catalog-service 未运行);独立工作区已运行该服务。
- 非咖啡单元:board_server(8765)、weekly_board_server(8775)、FreshRSS digest —— 保留。

## 对照观察窗

旧路径空输入(咖啡 cron 均 error);新路径 2 条素材录入 + 1 条正式档案发布。
详见 docs/coffee-openclaw-exit-runbook.md。
