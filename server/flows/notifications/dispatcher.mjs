// 领取并投递 ready Delivery。单实例顺序投递，飞书失败只更新 Delivery，
// 永远不改变 Task/Wave/Pulse/Event 事实。重试节奏：30s → 2m → 10m → 1h 后每小时。

import { renderKeyEventCard, renderPulseDigestCard } from "./renderer.mjs";

const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 3_600_000];

export class FeishuDispatcher {
  constructor({ store, channel, externalUrl = null, now = () => new Date(), tickMs = 10_000, batchSize = 10 }) {
    this.store = store;
    this.channel = channel;
    this.externalUrl = externalUrl;
    this.now = now;
    this.tickMs = tickMs;
    this.batchSize = batchSize;
    this.timer = null;
    this.running = false;
  }

  start() {
    if (this.timer) return;
    this.running = true;
    this.timer = setInterval(() => {
      void this.tick().catch((error) => {
        console.error("Feishu dispatch tick failed:", error);
      });
    }, this.tickMs);
    this.timer.unref();
    void this.tick().catch((error) => {
      console.error("Feishu dispatch tick failed:", error);
    });
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick() {
    if (!this.running) return;
    const deliveries = this.store.listReadyDeliveries(this.now().toISOString(), this.batchSize);
    for (const delivery of deliveries) {
      await this.deliver(delivery);
    }
  }

  async deliver(delivery) {
    const rendered = this.render(delivery);
    if (!rendered) {
      // 缺少渲染所需数据（如 Event 已删除）时标记失败并停止重试。
      this.store.updateDelivery({
        deliveryId: delivery.id,
        status: "failed",
        lastError: "delivery data missing",
      });
      return;
    }
    this.store.updateDelivery({ deliveryId: delivery.id, status: "sending" });
    const result = await this.channel.send(rendered);
    const timestamp = this.now().toISOString();
    if (result.ok) {
      this.store.updateDelivery({
        deliveryId: delivery.id,
        status: "sent",
        sentAt: timestamp,
        lastError: null,
      });
      return;
    }
    const attemptCount = delivery.attemptCount + 1;
    const delayMs = RETRY_DELAYS_MS[Math.min(attemptCount - 1, RETRY_DELAYS_MS.length - 1)];
    const nextAttemptAt = new Date(Date.now() + delayMs).toISOString();
    this.store.updateDelivery({
      deliveryId: delivery.id,
      status: "failed",
      attemptCount,
      nextAttemptAt,
      lastError: result.error,
    });
  }

  render(delivery) {
    if (delivery.kind === "pulse_digest") {
      const pulse = this.store.getPulse(delivery.pulseId);
      if (!pulse) return null;
      const events = this.store.listEvents({ pulseId: pulse.id, limit: 100 });
      const definition = this.store.getDefinition(pulse.flowId, pulse.flowVersion);
      return renderPulseDigestCard({
        pulse,
        events,
        flowTitle: definition?.title ?? pulse.flowId,
        externalUrl: this.externalUrl,
      });
    }
    if (delivery.kind === "key_event") {
      const event = this.store.getEventByDelivery(delivery.id);
      if (!event) return null;
      const definition = this.store.getDefinition(event.flowId, event.flowVersion);
      return renderKeyEventCard({
        event,
        flowTitle: definition?.title ?? event.flowId,
        externalUrl: this.externalUrl,
      });
    }
    return null;
  }
}
