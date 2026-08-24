// 飞书群自定义机器人 Webhook 渠道。凭证只存在进程内存，不写数据库、日志或前端。

import { createHmac } from "node:crypto";

const DEFAULT_TIMEOUT_MS = 10_000;

export class FeishuWebhookChannel {
  constructor({ webhookUrl, secret = "", timeoutMs = DEFAULT_TIMEOUT_MS }) {
    this.webhookUrl = webhookUrl;
    this.secret = secret;
    this.timeoutMs = timeoutMs;
  }

  get id() {
    return "feishu:default";
  }

  async send(rendered) {
    const body = { ...rendered };
    if (this.secret) {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const stringToSign = `${timestamp}\n${this.secret}`;
      const sign = createHmac("sha256", stringToSign).digest("base64");
      body.timestamp = timestamp;
      body.sign = sign;
    }
    let response;
    try {
      response = await fetch(this.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      return { ok: false, error: error.message };
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || payload?.code !== 0) {
      const message = payload?.msg ?? `HTTP ${response.status}`;
      return { ok: false, error: message };
    }
    return { ok: true, error: null };
  }
}
