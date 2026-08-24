import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import "./FlowView.css";
import { useTaskboardI18n } from "../i18n";
import type { Task } from "../types";
import { getFlowView } from "./api";
import type {
  FlowDefinition,
  FlowEvent,
  FlowNodeDefinition,
  FlowPulse,
  FlowPulseView,
  FlowReference,
  FlowViewData,
} from "./types";

const FLOW_ID = "research-execution";
const WINDOW_HOURS = 24;

interface FlowViewProps {
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void;
  onError: (error: string) => void;
}

type DetailSelection =
  | { kind: "node"; nodeId: string }
  | { kind: "pulse"; pulseId: string }
  | { kind: "event"; eventId: string }
  | { kind: "reference"; reference: FlowReference }
  | null;

function roleLabel(language: "zh" | "en", role: string): string {
  switch (role) {
    case "source": return language === "zh" ? "来源" : "Source";
    case "process": return language === "zh" ? "处理" : "Process";
    case "gate": return language === "zh" ? "人工门" : "Gate";
    case "task": return language === "zh" ? "任务" : "Task";
    case "output": return language === "zh" ? "输出" : "Output";
    default: return role;
  }
}

function eventTypeLabel(language: "zh" | "en", type: string): string {
  switch (type) {
    case "received": return language === "zh" ? "收到" : "Received";
    case "started": return language === "zh" ? "开始" : "Started";
    case "succeeded": return language === "zh" ? "成功" : "Succeeded";
    case "failed": return language === "zh" ? "失败" : "Failed";
    case "waiting": return language === "zh" ? "等待" : "Waiting";
    case "approved": return language === "zh" ? "批准" : "Approved";
    case "rejected": return language === "zh" ? "拒绝" : "Rejected";
    case "canceled": return language === "zh" ? "取消" : "Canceled";
    default: return type;
  }
}

function formatTime(language: "zh" | "en", iso: string): string {
  const date = new Date(iso);
  const options: Intl.DateTimeFormatOptions = {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  };
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", options).format(date);
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export function FlowView({ onOpenTask, onError }: FlowViewProps) {
  const { language, text } = useTaskboardI18n();
  const [data, setData] = useState<FlowViewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selection, setSelection] = useState<DetailSelection>(null);
  const [selectedPulseId, setSelectedPulseId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const view = await getFlowView(FLOW_ID, { windowHours: WINDOW_HOURS });
      setData(view);
      if (view.selectedPulse) setSelectedPulseId((current) => current ?? view.selectedPulse!.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Flow load failed";
      onError(message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void refresh();
  }, [refresh, revision]);

  // SSE 定位刷新：flow.* 事件到达后重新查询。
  useEffect(() => {
    const source = new EventSource(new URL("/api/events", document.baseURI).href);
    const handle = (event: Event) => {
      const message = event as MessageEvent<string>;
      let type = "";
      try {
        type = (JSON.parse(message.data) as { type?: string }).type ?? "";
      } catch {
        // ignore malformed payloads
      }
      if (type.startsWith("flow.")) setRevision((current) => current + 1);
    };
    ["flow.event.created", "flow.pulse.updated", "flow.definition.updated", "flow.notification.updated"]
      .forEach((name) => source.addEventListener(name, handle));
    return () => {
      ["flow.event.created", "flow.pulse.updated", "flow.definition.updated", "flow.notification.updated"]
        .forEach((name) => source.removeEventListener(name, handle));
      source.close();
    };
  }, []);

  const selectPulse = useCallback((pulseId: string) => {
    setSelectedPulseId(pulseId);
    setSelection({ kind: "pulse", pulseId });
  }, []);

  const selectedPulse = useMemo(() => {
    if (!data || !selectedPulseId) return null;
    return data.recentPulses.find((pulse) => pulse.id === selectedPulseId)
      ?? (data.selectedPulse?.id === selectedPulseId ? data.selectedPulse : null);
  }, [data, selectedPulseId]);

  const activeNodeIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedPulse) {
      for (const event of selectedPulse.events) set.add(event.nodeId);
    }
    return set;
  }, [selectedPulse]);

  const activeEdgeIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedPulse && data) {
      const path = selectedPulse.events.map((event) => event.nodeId);
      for (let i = 0; i < path.length - 1; i += 1) {
        for (const edge of data.definition.edges) {
          if (edge.from === path[i] && edge.to === path[i + 1]) set.add(edge.id);
        }
      }
    }
    return set;
  }, [selectedPulse, data]);

  if (loading && !data) {
    return <div className="board-view-loading">{text("正在打开 Flow…", "Opening Flow…")}</div>;
  }

  if (!data) {
    return (
      <div className="page-empty">
        <h2>{text("Flow 不可用", "Flow is unavailable")}</h2>
        <p>{text("当前服务未注册任何业务运行图。", "No flow definition is registered.")}</p>
      </div>
    );
  }

  return (
    <div className="flow-view">
      <header className="flow-view-header">
        <div className="flow-view-title">
          <h2>{data.definition.title}</h2>
          <span className="flow-view-subtitle">
            {text(
              `最近 ${WINDOW_HOURS} 小时 · ${data.recentPulses.length} 个波次`,
              `Last ${WINDOW_HOURS}h · ${data.recentPulses.length} pulses`,
            )}
          </span>
        </div>
        <div className="flow-view-notifications">
          {data.notifications.backlog > 0 && (
            <span className="flow-notification-badge pending" title={text("待发送", "Pending")}>
              {text("飞书待发", "Feishu pending")}: {data.notifications.backlog}
            </span>
          )}
          {data.notifications.failed > 0 && (
            <span className="flow-notification-badge failed" title={text("发送失败", "Failed")}>
              {text("飞书失败", "Feishu failed")}: {data.notifications.failed}
            </span>
          )}
        </div>
      </header>

      <div className="flow-view-body">
        <FlowCanvas
          definition={data.definition}
          activeNodeIds={activeNodeIds}
          activeEdgeIds={activeEdgeIds}
          selection={selection}
          onSelectNode={(nodeId) => setSelection({ kind: "node", nodeId })}
        />
        <FlowDetailPanel
          data={data}
          selection={selection}
          onSelectPulse={selectPulse}
          onSelectEvent={(eventId) => setSelection({ kind: "event", eventId })}
          onOpenTask={onOpenTask}
          onClear={() => setSelection(null)}
        />
      </div>

      <FlowPulseStrip
        pulses={data.recentPulses}
        selectedPulseId={selectedPulseId}
        onSelectPulse={selectPulse}
      />
    </div>
  );
}

function nodeClasses(
  node: FlowNodeDefinition,
  active: boolean,
  selected: boolean,
): string {
  const classes = ["flow-node", `flow-node-${node.role}`];
  if (active) classes.push("active");
  if (selected) classes.push("selected");
  return classes.join(" ");
}

function FlowCanvas({
  definition,
  activeNodeIds,
  activeEdgeIds,
  selection,
  onSelectNode,
}: {
  definition: FlowDefinition;
  activeNodeIds: Set<string>;
  activeEdgeIds: Set<string>;
  selection: DetailSelection;
  onSelectNode: (nodeId: string) => void;
}) {
  const { language, text } = useTaskboardI18n();
  const columns = useMemo(() => {
    const result: Array<{ role: string; nodes: FlowNodeDefinition[] }> = [];
    const order = ["source", "process", "gate", "task", "output"];
    for (const role of order) {
      const nodes = definition.nodes.filter((node) => node.role === role);
      if (nodes.length > 0) result.push({ role, nodes });
    }
    return result;
  }, [definition]);

  // 确定性网格坐标：列宽固定，节点按列内顺序垂直分布，用于 SVG 连线。
  const COLUMN_WIDTH = 180;
  const NODE_HEIGHT = 64;
  const NODE_GAP = 24;
  const TOP_PADDING = 28;
  const positions = useMemo(() => {
    const map = new Map<string, { x: number; y: number }>();
    columns.forEach((column, columnIndex) => {
      const x = columnIndex * COLUMN_WIDTH + COLUMN_WIDTH / 2;
      column.nodes.forEach((node, nodeIndex) => {
        map.set(node.id, {
          x,
          y: TOP_PADDING + nodeIndex * (NODE_HEIGHT + NODE_GAP) + NODE_HEIGHT / 2,
        });
      });
    });
    return map;
  }, [columns]);

  const svgWidth = columns.length * COLUMN_WIDTH;
  const svgHeight = TOP_PADDING + Math.max(...columns.map((c) => c.nodes.length)) * (NODE_HEIGHT + NODE_GAP);

  return (
    <div className="flow-canvas" role="img" aria-label={text("业务运行图", "Flow map")}>
      <div className="flow-canvas-columns" style={{ width: svgWidth }}>
        {columns.map((column) => (
          <div key={column.role} className="flow-column" style={{ width: COLUMN_WIDTH }}>
            <div className="flow-column-label">{roleLabel(language, column.role)}</div>
            {column.nodes.map((node) => {
              const selected = selection?.kind === "node" && selection.nodeId === node.id;
              return (
                <button
                  key={node.id}
                  type="button"
                  className={nodeClasses(node, activeNodeIds.has(node.id), selected)}
                  onClick={() => onSelectNode(node.id)}
                  title={node.description ?? node.title}
                  style={{ height: NODE_HEIGHT }}
                >
                  <span className="flow-node-title">{node.title}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <svg
        className="flow-canvas-edges"
        aria-hidden="true"
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
      >
        {definition.edges.map((edge) => {
          const from = positions.get(edge.from);
          const to = positions.get(edge.to);
          if (!from || !to) return null;
          const active = activeEdgeIds.has(edge.id);
          const fromX = from.x + (from.x < to.x ? NODE_HALF_WIDTH : -NODE_HALF_WIDTH);
          const toX = to.x + (to.x < from.x ? -NODE_HALF_WIDTH : NODE_HALF_WIDTH);
          const bendY = Math.min(from.y, to.y) - 40;
          return (
            <g key={edge.id} className={`flow-edge-group${active ? " active" : ""}`}>
              <path
                d={`M ${fromX} ${from.y} C ${fromX} ${bendY}, ${toX} ${bendY}, ${toX} ${to.y}`}
                className="flow-edge-path"
                fill="none"
              />
              <path
                d={`M ${toX} ${to.y} l -7 -4 m 7 4 l -7 4`}
                className="flow-edge-arrow"
                fill="none"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const NODE_HALF_WIDTH = 80;

function FlowDetailPanel({
  data,
  selection,
  onSelectPulse,
  onSelectEvent,
  onOpenTask,
  onClear,
}: {
  data: FlowViewData;
  selection: DetailSelection;
  onSelectPulse: (pulseId: string) => void;
  onSelectEvent: (eventId: string) => void;
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void;
  onClear: () => void;
}) {
  const { language, text } = useTaskboardI18n();
  const content = renderDetail(data, selection, language, text, onSelectPulse, onSelectEvent, onOpenTask);
  return (
    <aside className="flow-detail-panel">
      <div className="flow-detail-header">
        <span>{text("详情", "Details")}</span>
        <button type="button" className="flow-detail-close" onClick={onClear} aria-label={text("关闭", "Close")}>
          ✕
        </button>
      </div>
      <div className="flow-detail-content">{content}</div>
    </aside>
  );
}

function renderDetail(
  data: FlowViewData,
  selection: DetailSelection,
  language: "zh" | "en",
  text: (zh: string, en: string) => string,
  onSelectPulse: (pulseId: string) => void,
  onSelectEvent: (eventId: string) => void,
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void,
) {
  if (selection?.kind === "node") {
    const node = data.definition.nodes.find((item) => item.id === selection.nodeId);
    if (!node) return null;
    const stat = data.nodes.find((item) => item.nodeId === node.id);
    return (
      <div className="flow-detail-section">
        <h3>{node.title}</h3>
        <p className="flow-detail-description">{node.description ?? ""}</p>
        <dl className="flow-detail-list">
          <dt>{text("角色", "Role")}</dt>
          <dd>{roleLabel(language, node.role)}</dd>
          <dt>{text("触发", "Trigger")}</dt>
          <dd>{node.trigger.description}</dd>
          <dt>{text("事件数", "Events")}</dt>
          <dd>{stat?.eventCount ?? 0}</dd>
          <dt>{text("最近活动", "Last activity")}</dt>
          <dd>{stat?.lastActivityAt ? formatTime(language, stat.lastActivityAt) : "—"}</dd>
        </dl>
      </div>
    );
  }

  if (selection?.kind === "event") {
    const event = findEvent(data, selection.eventId);
    if (!event) return null;
    return <EventDetail event={event} language={language} text={text} onOpenTask={onOpenTask} />;
  }

  if (selection?.kind === "reference") {
    return <ReferenceDetail reference={selection.reference} language={language} text={text} onOpenTask={onOpenTask} />;
  }

  if (selection?.kind === "pulse") {
    const pulse = data.recentPulses.find((item) => item.id === selection.pulseId);
    if (!pulse) return null;
    return (
      <PulseDetail
        pulse={pulse}
        language={language}
        text={text}
        onOpenTask={onOpenTask}
        onSelectPulse={onSelectPulse}
        onSelectEvent={onSelectEvent}
      />
    );
  }

  // 默认：Flow 概览
  return (
    <div className="flow-detail-section">
      <h3>{data.definition.title}</h3>
      <p className="flow-detail-description">{data.definition.description ?? ""}</p>
      <dl className="flow-detail-list">
        <dt>{text("节点", "Nodes")}</dt>
        <dd>{data.definition.nodes.length}</dd>
        <dt>{text("连线", "Edges")}</dt>
        <dd>{data.definition.edges.length}</dd>
        <dt>{text("波次", "Pulses")}</dt>
        <dd>{data.recentPulses.length}</dd>
        <dt>{text("飞书待发", "Feishu pending")}</dt>
        <dd>{data.notifications.backlog}</dd>
      </dl>
    </div>
  );
}

function findEvent(data: FlowViewData, eventId: string): FlowEvent | null {
  for (const pulse of data.recentPulses) {
    const event = pulse.events.find((item) => item.id === eventId);
    if (event) return event;
  }
  if (data.selectedPulse) {
    const event = data.selectedPulse.events.find((item) => item.id === eventId);
    if (event) return event;
  }
  return null;
}

function PulseDetail({
  pulse,
  language,
  text,
  onOpenTask,
  onSelectPulse,
  onSelectEvent,
}: {
  pulse: FlowPulseView;
  language: "zh" | "en";
  text: (zh: string, en: string) => string;
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void;
  onSelectPulse: (pulseId: string) => void;
  onSelectEvent: (eventId: string) => void;
}) {
  return (
    <div className="flow-detail-section">
      <h3>{text("波次", "Pulse")} · {truncate(pulse.id, 12)}</h3>
      <dl className="flow-detail-list">
        <dt>{text("触发", "Trigger")}</dt>
        <dd>{pulse.trigger.type}</dd>
        <dt>{text("开始", "Started")}</dt>
        <dd>{formatTime(language, pulse.startedAt)}</dd>
        <dt>{text("结束", "Finished")}</dt>
        <dd>{pulse.finishedAt ? formatTime(language, pulse.finishedAt) : "—"}</dd>
        <dt>{text("结果", "Outcome")}</dt>
        <dd>{pulse.outcome ?? "—"}</dd>
        <dt>{text("路径", "Path")}</dt>
        <dd>{pulse.path.length > 0 ? pulse.path.join(" → ") : "—"}</dd>
      </dl>
      <div className="flow-event-list">
        <h4>{text("事件", "Events")}</h4>
        {pulse.events.map((event) => (
          <button
            key={event.id}
            type="button"
            className="flow-event-item"
            onClick={() => onSelectEvent(event.id)}
            title={text("查看事件详情", "View event details")}
          >
            <span className={`flow-event-dot ${event.type}`} />
            <span className="flow-event-text">
              <span className="flow-event-name">{event.summary}</span>
              <span className="flow-event-meta">
                {eventTypeLabel(language, event.type)} · {formatTime(language, event.occurredAt)}
              </span>
            </span>
          </button>
        ))}
        {pulse.events.length === 0 && (
          <p className="flow-detail-empty">{text("该波次暂无事件", "No events in this pulse")}</p>
        )}
      </div>
    </div>
  );
}

function EventDetail({
  event,
  language,
  text,
  onOpenTask,
}: {
  event: FlowEvent;
  language: "zh" | "en";
  text: (zh: string, en: string) => string;
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void;
}) {
  return (
    <div className="flow-detail-section">
      <h3>{eventTypeLabel(language, event.type)}</h3>
      <p className="flow-detail-description">{event.summary}</p>
      <dl className="flow-detail-list">
        <dt>{text("时间", "Time")}</dt>
        <dd>{formatTime(language, event.occurredAt)}</dd>
        <dt>{text("节点", "Node")}</dt>
        <dd>{event.nodeId}</dd>
        <dt>{text("操作者", "Actor")}</dt>
        <dd>{event.actor ?? "—"}</dd>
        <dt>{text("通知", "Notification")}</dt>
        <dd>{event.deliveryStatus ?? "—"}</dd>
      </dl>
      {event.references.length > 0 && (
        <div className="flow-reference-list">
          <h4>{text("引用", "References")}</h4>
          {event.references.map((reference) => (
            <div key={reference.id} className="flow-reference-item">
              <span className={`flow-reference-role ${reference.role}`}>{reference.role}</span>
              <span className="flow-reference-label">{reference.label}</span>
              {reference.resolved?.identifier && (
                <button
                  type="button"
                  className="flow-reference-open"
                  onClick={() => onOpenTask({
                    identifier: reference.resolved!.identifier!,
                    projectId: reference.resolved!.projectId ?? "",
                  })}
                >
                  {text("打开", "Open")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReferenceDetail({
  reference,
  language,
  text,
  onOpenTask,
}: {
  reference: FlowReference;
  language: "zh" | "en";
  text: (zh: string, en: string) => string;
  onOpenTask: (task: Pick<Task, "identifier" | "projectId">) => void;
}) {
  return (
    <div className="flow-detail-section">
      <h3>{text("引用", "Reference")}</h3>
      <dl className="flow-detail-list">
        <dt>{text("类型", "Type")}</dt>
        <dd>{reference.type}</dd>
        <dt>{text("标签", "Label")}</dt>
        <dd>{reference.label}</dd>
        <dt>{text("角色", "Role")}</dt>
        <dd>{reference.role}</dd>
      </dl>
      {reference.snapshot && (
        <div className="flow-snapshot">
          <h4>{text("快照", "Snapshot")}</h4>
          <pre>{JSON.stringify(reference.snapshot, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function FlowPulseStrip({
  pulses,
  selectedPulseId,
  onSelectPulse,
}: {
  pulses: FlowPulseView[];
  selectedPulseId: string | null;
  onSelectPulse: (pulseId: string) => void;
}) {
  const { language, text } = useTaskboardI18n();
  return (
    <div className="flow-pulse-strip" role="tablist" aria-label={text("波次列表", "Pulses")}>
      {pulses.length === 0 && (
        <span className="flow-pulse-empty">{text("还没有波次", "No pulses yet")}</span>
      )}
      {pulses.map((pulse) => (
        <button
          key={pulse.id}
          type="button"
          role="tab"
          aria-selected={pulse.id === selectedPulseId}
          className={`flow-pulse-chip${pulse.id === selectedPulseId ? " selected" : ""}${
            pulse.outcome ? ` outcome-${pulse.outcome}` : " outcome-open"
          }`}
          onClick={() => onSelectPulse(pulse.id)}
          title={`${pulse.summary ?? pulse.id} · ${formatTime(language, pulse.startedAt)}`}
        >
          <span className="flow-pulse-dot" />
          <span className="flow-pulse-text">
            <span className="flow-pulse-id">{truncate(pulse.id.replace("pulse-", ""), 14)}</span>
            <span className="flow-pulse-outcome">{pulse.outcome ?? text("进行中", "open")}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
