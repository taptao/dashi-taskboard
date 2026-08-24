import { registerRecipe } from "./registry.mjs";

// Money Radar 每日生成（本地执行版）：Tavily 检索 → 报告 + 机会卡 + 结构化事件库。
// 脚本与配置均在本地 ~/.openclaw/workspace/（run.py / opportunities.py / config/mcporter.json，
// tavily MCP key 见 ~/.mcporter/mcporter.json）。产物落在 ~/.openclaw/workspace/reports/。
registerRecipe({
  id: "money-radar",
  title: "Money Radar 每日生成（本地）",
  description: "AI 个人品牌主题：雷达报告 + Top2 机会卡 + JSONL 事件库（本地执行，events_YYYY-MM-DD + events_master 追加）",
  timeoutSeconds: 420,
  cwd: "/Users/tmw/.openclaw/workspace/money-radar",
  steps: [
    {
      name: "生成雷达报告",
      run: "python3 run.py --set ai_personal_brand --max 8 --depth advanced --time week",
    },
    {
      name: "机会提炼 Top2",
      run: "python3 opportunities.py --in /Users/tmw/.openclaw/workspace/reports/money-radar/$(date +%F)__ai_personal_brand.md --top 2",
    },
    {
      name: "结构化事件库",
      run: "python3 - <<PYEOF\n"
        + "import json, pathlib, re, datetime\n"
        + "today = datetime.date.today()\n"
        + "base = pathlib.Path(\"/Users/tmw/.openclaw/workspace/reports/opportunities\")\n"
        + "md = base / f\"{today}__ai_personal_brand__opportunities.md\"\n"
        + "if not md.exists():\n"
        + "    raise SystemExit(1)\n"
        + "text = md.read_text()\n"
        + "events = []\n"
        + "for m in re.finditer(r\"##\\s*(.+?)\\n(.*?)(?=\\n##\\s*|\\Z)\", text, re.S):\n"
        + "    title, body = m.group(1).strip(), m.group(2).strip()\n"
        + "    if not title:\n"
        + "        continue\n"
        + "    events.append({\"id\": f\"{today}_{len(events)+1}\", \"date\": str(today), \"theme\": \"ai_personal_brand\", \"title\": title, \"source_url\": \"\", \"summary\": body[:200], \"buyer\": \"\", \"offer\": \"\", \"monetization\": \"\", \"next_validation\": \"\"})\n"
        + "if not events:\n"
        + "    raise SystemExit(2)\n"
        + "daily = base / f\"events_{today}.jsonl\"\n"
        + "master = base / \"events_master.jsonl\"\n"
        + "with daily.open(\"w\") as f:\n"
        + "    for e in events:\n"
        + "        f.write(json.dumps(e, ensure_ascii=False) + \"\\n\")\n"
        + "with master.open(\"a\") as f:\n"
        + "    for e in events:\n"
        + "        f.write(json.dumps(e, ensure_ascii=False) + \"\\n\")\n"
        + "print(f\"daily={daily} events={len(events)}\")\n"
        + "PYEOF",
    },
  ],
});

// 本地验证配方：写一个演示文件，证明命令链执行机制。
registerRecipe({
  id: "local-demo",
  title: "本地演示（写文件）",
  description: "在 /tmp 写一条带时间戳的记录，用于验证 recipe 执行链路",
  timeoutSeconds: 60,
  steps: [
    {
      name: "写入演示文件",
      run: "echo \"wave recipe run at $(date +%F\\ %T)\" >> /tmp/wave-recipe-demo.txt && tail -1 /tmp/wave-recipe-demo.txt",
    },
  ],
});
