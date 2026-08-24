// 安全摘要 → 飞书卡片。只读取已提交的 Event/Delivery 和受信 DTO，
// 不直接序列化 snapshot，卡片不包含 webhook、密钥、Prompt、绝对路径或完整正文。

function escapeText(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function renderKeyEventCard({ event, flowTitle, externalUrl = null }) {
  const title = {
    waiting: "等待审批",
    approved: "已批准",
    rejected: "已拒绝",
    failed: "失败",
    succeeded: "完成",
    received: "收到输入",
    started: "开始运行",
    canceled: "已取消",
  }[event.type] ?? event.type;

  const lines = [
    `**变化**：${escapeText(event.summary)}`,
    event.actor ? `**操作者**：${escapeText(event.actor)}` : null,
    `**时间**：${escapeText(event.occurredAt)}`,
    `**eventId**：${escapeText(event.id.slice(0, 12))}`,
  ].filter(Boolean);

  return {
    msg_type: "interactive",
    card: {
      header: {
        title: { tag: "plain_text", content: `[${title}] ${flowTitle}` },
        template: templateFor(event.type),
      },
      elements: [
        { tag: "markdown", content: lines.join("\n") },
        ...(externalUrl
          ? [{
              tag: "action",
              actions: [
                { tag: "button", text: { tag: "plain_text", content: "打开 Flow" }, url: externalUrl, type: "primary" },
              ],
            }]
          : []),
      ],
    },
  };
}

export function renderPulseDigestCard({ pulse, events, flowTitle, externalUrl = null }) {
  const outcome = {
    succeeded: "成功",
    failed: "失败",
    partial: "部分完成",
  }[pulse.outcome ?? ""] ?? "进行中";
  const nodeLabels = events.map((event) => event.nodeId);
  const uniqueNodes = [...new Set(nodeLabels)];
  const failed = events.filter((event) => event.type === "failed").length;
  const waiting = events.filter((event) => event.type === "waiting").length;

  return {
    msg_type: "interactive",
    card: {
      header: {
        title: { tag: "plain_text", content: `[波次 ${outcome}] ${flowTitle}` },
        template: pulse.outcome === "failed" ? "red" : "blue",
      },
      elements: [
        {
          tag: "markdown",
          content: [
            `**触发**：${escapeText(pulse.trigger.type)}`,
            `**经过**：${uniqueNodes.join(" → ")}`,
            `**事件数**：${events.length}`,
            waiting > 0 ? `**等待**：${waiting}` : null,
            failed > 0 ? `**失败**：${failed}` : null,
            `**pulseId**：${escapeText(pulse.id.slice(0, 12))}`,
          ].filter(Boolean).join("\n"),
        },
        ...(externalUrl
          ? [{
              tag: "action",
              actions: [
                { tag: "button", text: { tag: "plain_text", content: "打开 Flow" }, url: externalUrl, type: "primary" },
              ],
            }]
          : []),
      ],
    },
  };
}

function templateFor(type) {
  if (type === "failed" || type === "rejected") return "red";
  if (type === "waiting") return "orange";
  if (type === "approved" || type === "succeeded") return "green";
  return "blue";
}
