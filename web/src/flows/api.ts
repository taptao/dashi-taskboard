import { requestTaskboard } from "../api";
import type { FlowJourney, FlowViewData, NotificationDelivery, FlowPulse } from "./types";

export async function getFlowView(
  flowId: string,
  options: { version?: number; windowHours?: number; pulseId?: string; signal?: AbortSignal } = {},
): Promise<FlowViewData> {
  const params = new URLSearchParams();
  if (options.version !== undefined) params.set("version", String(options.version));
  if (options.windowHours !== undefined) params.set("window", String(options.windowHours));
  if (options.pulseId) params.set("pulseId", options.pulseId);
  const query = params.toString();
  return requestTaskboard<FlowViewData>(
    `/api/flows/${encodeURIComponent(flowId)}/view${query ? `?${query}` : ""}`,
    { signal: options.signal },
  );
}

export async function getFlowJourney(
  type: string,
  id: string,
  options: { depth?: number; signal?: AbortSignal } = {},
): Promise<FlowJourney> {
  const params = new URLSearchParams();
  if (options.depth !== undefined) params.set("depth", String(options.depth));
  const query = params.toString();
  return requestTaskboard<FlowJourney>(
    `/api/flow-references/${encodeURIComponent(type)}/${encodeURIComponent(id)}/journey${query ? `?${query}` : ""}`,
    { signal: options.signal },
  );
}

export async function listFlowPulses(
  flowId: string,
  options: { cursor?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<FlowPulse[]> {
  const params = new URLSearchParams();
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  const data = await requestTaskboard<{ pulses: FlowPulse[] }>(
    `/api/flows/${encodeURIComponent(flowId)}/pulses${query ? `?${query}` : ""}`,
    { signal: options.signal },
  );
  return data.pulses;
}

export async function listNotificationDeliveries(
  options: { status?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<NotificationDelivery[]> {
  const params = new URLSearchParams();
  if (options.status) params.set("status", options.status);
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  const query = params.toString();
  const data = await requestTaskboard<{ deliveries: NotificationDelivery[] }>(
    `/api/notification-deliveries${query ? `?${query}` : ""}`,
    { signal: options.signal },
  );
  return data.deliveries;
}
