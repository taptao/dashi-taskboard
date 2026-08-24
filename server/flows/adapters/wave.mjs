// Wave 事实映射：在 WaveStore 已有事务内把真实业务结果映射为 Flow facts。
// 只做映射与窄写入，不自行开启事务；未接入该 Flow 的 Wave 类型不产生事实。

import { randomUUID } from "node:crypto";

const TRIGGER_MAP = {
  manual: "manual",
  schedule: "schedule",
  event: "event",
  task_transition: "upstream",
};

const FEISHU_CHANNEL_ID = "feishu:default";

export class WaveFlowRecorder {
  constructor({ store, flowId, flowVersion, notificationsConfigured = false, emit = null, now = () => new Date().toISOString() }) {
    this.store = store;
    this.flowId = flowId;
    this.flowVersion = flowVersion;
    this.notificationsConfigured = notificationsConfigured;
    this.emit = emit;
    this.now = now;
    this.pendingEvents = [];
  }

  /** 事务提交成功后由调用方调用，把定位事件发布到 SSE。 */
  flushEmit() {
    if (!this.emit || this.pendingEvents.length === 0) return;
    const events = this.pendingEvents;
    this.pendingEvents = [];
    for (const event of events) this.emit(event.type, event.payload);
  }

  /** 事务回滚时丢弃未提交的定位事件。 */
  clearPending() {
    this.pendingEvents = [];
  }

  queueEmit(type, payload) {
    this.pendingEvents.push({ type, payload });
  }

  /** 仅研究波记录 Flow 事实；执行波等留待第二阶段接入。 */
  enabledFor(wave) {
    return wave.kind === "research";
  }

  deliveryStatusFor(keyEvent) {
    return this.notificationsConfigured ? (keyEvent ? "pending" : "collecting") : "unconfigured";
  }

  ensurePulseDigest(pulseId, createdAt) {
    return this.store.ensureDelivery({
      channelId: FEISHU_CHANNEL_ID,
      kind: "pulse_digest",
      dedupeKey: `feishu:pulse:${pulseId}:digest`,
      pulseId,
      status: this.deliveryStatusFor(false),
      createdAt,
    });
  }

  ensureKeyEventDelivery(eventId, createdAt) {
    return this.store.ensureDelivery({
      channelId: FEISHU_CHANNEL_ID,
      kind: "key_event",
      dedupeKey: `feishu:event:${eventId}`,
      status: this.deliveryStatusFor(true),
      readyAt: this.notificationsConfigured ? createdAt : null,
      createdAt,
    });
  }

  recordIngest({ wave, items, timestamp }) {
    if (!this.enabledFor(wave) || items.length === 0) return null;
    const pulseId = `pulse-ingest-${wave.id}-${items[0].id}`;
    this.store.ensurePulse({
      pulseId,
      pulseKey: pulseId,
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      triggerType: "manual",
      triggerRef: `wave:${wave.id}`,
      summary: `${items.length} 条线索进入 Research Wave`,
      startedAt: timestamp,
    });
    const digest = this.ensurePulseDigest(pulseId, timestamp);
    const eventIds = [];
    for (const item of items) {
      const event = this.store.appendEvent({
        eventId: randomUUID(),
        pulseId,
        flowId: this.flowId,
        flowVersion: this.flowVersion,
        nodeId: "source",
        name: "wave.ingress.received",
        type: "received",
        eventKey: `wave-ingress:${item.id}:received`,
        triggerType: "manual",
        triggerRef: `wave:${wave.id}`,
        actor: item.actor ?? null,
        summary: `收到线索「${truncate(item.title, 60)}」`,
        notificationDeliveryId: digest.id,
        occurredAt: timestamp,
      });
      this.store.appendReference({
        eventId: event.id,
        role: "input",
        type: "external",
        refId: item.id,
        label: truncate(item.title, 80),
        url: item.sourceUrl ?? null,
        contentType: null,
        contentHash: item.contentHash ?? null,
        metadata: {
          provider: item.provider,
          observedAt: item.observedAt ?? null,
        },
        snapshot: {
          title: truncate(item.title, 120),
          summary: truncate(item.body ?? "", 500),
        },
      });
      this.store.appendReference({
        eventId: event.id,
        role: "affected",
        type: "wave",
        refId: wave.id,
        label: truncate(wave.objective, 80),
      });
      eventIds.push(event.id);
    }
    // 手动输入 Pulse 提交后立即关闭；digest 转 pending。
    this.store.closePulse({ pulseId, finishedAt: timestamp, outcome: "succeeded" });
    this.store.closePulseDeliveries(pulseId);
    this.queueEmit("flow.event.created", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
      eventIds,
      nodeId: "source",
    });
    this.queueEmit("flow.pulse.updated", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
    });
    return { pulseId, eventIds };
  }

  recordClaimRun({ wave, run, timestamp }) {
    if (!this.enabledFor(wave)) return null;
    const pulseId = `pulse-run-${run.id}`;
    const triggerType = TRIGGER_MAP[run.trigger] ?? "event";
    this.store.ensurePulse({
      pulseId,
      pulseKey: pulseId,
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      triggerType,
      triggerRef: `run:${run.id}`,
      summary: `${truncate(wave.objective, 60)} 运行中`,
      startedAt: timestamp,
    });
    const digest = this.ensurePulseDigest(pulseId, timestamp);
    const event = this.store.appendEvent({
      eventId: randomUUID(),
      pulseId,
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      nodeId: "research",
      name: "wave.run.started",
      type: "started",
      eventKey: `wave-run:${run.id}:started`,
      triggerType,
      triggerRef: `run:${run.id}`,
      summary: `Research Wave 运行开始（${run.trigger}）`,
      notificationDeliveryId: digest.id,
      occurredAt: timestamp,
    });
    this.store.appendReference({
      eventId: event.id,
      role: "affected",
      type: "run",
      refId: run.id,
      label: `Run ${run.id.slice(0, 8)}`,
    });
    this.store.appendReference({
      eventId: event.id,
      role: "affected",
      type: "wave",
      refId: wave.id,
      label: truncate(wave.objective, 80),
    });
    this.queueEmit("flow.event.created", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
      eventIds: [event.id],
      nodeId: "research",
    });
    return { pulseId, eventId: event.id };
  }

  recordFinishRun({ wave, run, artifacts, timestamp }) {
    if (!this.enabledFor(wave)) return null;
    const pulseId = `pulse-run-${run.id}`;
    const pulse = this.store.getPulse(pulseId);
    if (!pulse) return null;
    const digest = this.ensurePulseDigest(pulseId, timestamp);
    const waiting = run.reviewStatus === "pending";
    const eventId = randomUUID();
    const deliveryId = waiting
      ? this.ensureKeyEventDelivery(eventId, timestamp).id
      : digest.id;
    const event = this.store.appendEvent({
      eventId,
      pulseId,
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      nodeId: "research",
      name: "wave.run.finished",
      type: waiting ? "waiting" : "succeeded",
      eventKey: `wave-run:${run.id}:finished`,
      triggerType: pulse.trigger.type,
      triggerRef: `run:${run.id}`,
      summary: waiting
        ? `提案已生成，等待人工审批`
        : `运行完成：${truncate(run.summary ?? "无摘要", 80)}`,
      notificationDeliveryId: deliveryId,
      occurredAt: timestamp,
    });
    for (const artifact of artifacts ?? []) {
      this.store.appendReference({
        eventId: event.id,
        role: "output",
        type: "artifact",
        refId: artifact.id,
        label: artifact.kind,
        contentType: "application/json",
        contentHash: artifact.contentHash ?? null,
        snapshot: {
          kind: artifact.kind,
          summary: truncate(artifactSummary(artifact), 300),
        },
      });
    }
    if (!waiting) {
      this.store.closePulse({ pulseId, finishedAt: timestamp, outcome: "succeeded" });
      this.store.closePulseDeliveries(pulseId);
    }
    this.queueEmit("flow.event.created", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
      eventIds: [event.id],
      nodeId: "research",
    });
    this.queueEmit(waiting ? "flow.pulse.updated" : "flow.pulse.updated", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
    });
    return { pulseId, eventId: event.id };
  }

  recordReview({ wave, run, task, taskVersion, approved, actor, proposalArtifacts, timestamp }) {
    if (!this.enabledFor(wave)) return null;
    const pulseId = `pulse-run-${run.id}`;
    const pulse = this.store.getPulse(pulseId);
    if (!pulse) return null;
    const eventId = randomUUID();
    const event = this.store.appendEvent({
      eventId,
      pulseId,
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      nodeId: "gate",
      name: approved ? "wave.review.approved" : "wave.review.rejected",
      type: approved ? "approved" : "rejected",
      eventKey: `wave-review:${run.id}:${approved ? "approved" : "rejected"}`,
      triggerType: "event",
      triggerRef: `run:${run.id}`,
      actor: actor?.name ?? null,
      summary: approved
        ? `提案已批准${task ? "，任务推进到 " + task.status : ""}`
        : "提案被拒绝，等待重试",
      notificationDeliveryId: this.ensureKeyEventDelivery(eventId, timestamp).id,
      occurredAt: timestamp,
    });
    if (task) {
      this.store.appendReference({
        eventId: event.id,
        role: "affected",
        type: "task",
        refId: task.id,
        label: truncate(task.title ?? "Task", 80),
      });
    }
    const eventIds = [event.id];
    if (approved && task) {
      const promotedId = randomUUID();
      const promoted = this.store.appendEvent({
        eventId: promotedId,
        pulseId,
        flowId: this.flowId,
        flowVersion: this.flowVersion,
        nodeId: "task",
        name: "task.promoted",
        type: "approved",
        eventKey: `task:${task.id}:version:${taskVersion}:promoted`,
        triggerType: "upstream",
        triggerRef: `run:${run.id}`,
        actor: actor?.name ?? null,
        summary: `任务推进到 ${task.status}`,
        notificationDeliveryId: this.ensureKeyEventDelivery(promotedId, timestamp).id,
        occurredAt: timestamp,
      });
      eventIds.push(promoted.id);
      this.store.appendReference({
        eventId: promoted.id,
        role: "affected",
        type: "task",
        refId: task.id,
        label: truncate(task.title ?? "Task", 80),
      });
      for (const artifact of proposalArtifacts ?? []) {
        this.store.appendLineage({
          pulseId,
          eventId: promoted.id,
          from: { type: "artifact", id: artifact.id, pluginId: "" },
          to: { type: "task", id: task.id, pluginId: "" },
          relation: "promoted_to",
          summary: "提案经人工批准成为任务",
          createdAt: timestamp,
        });
      }
    }
    this.store.closePulse({ pulseId, finishedAt: timestamp, outcome: approved ? "succeeded" : "failed" });
    this.store.closePulseDeliveries(pulseId);
    this.queueEmit("flow.event.created", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
      eventIds,
      nodeId: "gate",
    });
    this.queueEmit("flow.pulse.updated", {
      flowId: this.flowId,
      flowVersion: this.flowVersion,
      pulseId,
    });
    return { pulseId, eventIds };
  }
}

function truncate(value, max) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function artifactSummary(artifact) {
  const content = artifact.content ?? artifact.content_json ?? null;
  if (!content) return "";
  if (typeof content === "string") return content;
  if (typeof content === "object") {
    const summary = content.summary ?? content.title ?? content.conclusion ?? content.content ?? null;
    if (summary !== null && summary !== undefined) return String(summary);
    return JSON.stringify(content).slice(0, 500);
  }
  return String(content).slice(0, 500);
}
