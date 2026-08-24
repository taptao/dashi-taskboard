import { requestTaskboard } from "../api";
import type { WaveStream, StreamView } from "./types";

export async function listProjectStreams(
  projectId: string,
  signal?: AbortSignal,
): Promise<WaveStream[]> {
  const data = await requestTaskboard<{ streams: WaveStream[] }>(
    `/api/projects/${encodeURIComponent(projectId)}/wave-streams`,
    { signal },
  );
  return data.streams;
}

export async function createProjectStream(
  projectId: string,
  input: { title: string; objective: string },
): Promise<WaveStream> {
  const data = await requestTaskboard<{ stream: WaveStream }>(
    `/api/projects/${encodeURIComponent(projectId)}/wave-streams`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.stream;
}

export async function getStreamView(
  streamId: string,
  options: { waveRunId?: string | null; compareRunId?: string | null } = {},
  signal?: AbortSignal,
): Promise<StreamView> {
  const query = new URLSearchParams();
  if (options.waveRunId) query.set("waveRunId", options.waveRunId);
  if (options.compareRunId) query.set("compareRunId", options.compareRunId);
  const suffix = query.size === 0 ? "" : `?${query.toString()}`;
  const data = await requestTaskboard<{ view: StreamView }>(
    `/api/wave-streams/${encodeURIComponent(streamId)}/view${suffix}`,
    { signal },
  );
  return data.view;
}

export async function ingestStreamInput(
  streamId: string,
  input: {
    externalId?: string | null;
    title: string;
    body?: string | null;
    sourceUrl?: string | null;
    tags?: string[];
  },
): Promise<void> {
  await requestTaskboard(
    `/api/wave-streams/${encodeURIComponent(streamId)}/inputs`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function runStreamWave(
  streamId: string,
  version: number,
): Promise<void> {
  await requestTaskboard(
    `/api/wave-streams/${encodeURIComponent(streamId)}/actions/run`,
    {
      method: "POST",
      body: JSON.stringify({ version, trigger: "manual" }),
    },
  );
}

export async function approveStreamGate(
  streamId: string,
  gateId: string,
  input: { title?: string | null; description?: string | null },
): Promise<{ taskId: string }> {
  const data = await requestTaskboard<{ taskId: string }>(
    `/api/wave-streams/${encodeURIComponent(streamId)}/gates/${encodeURIComponent(gateId)}/approve`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data;
}

export async function rejectStreamGate(
  streamId: string,
  gateId: string,
  note: string | null,
): Promise<void> {
  await requestTaskboard(
    `/api/wave-streams/${encodeURIComponent(streamId)}/gates/${encodeURIComponent(gateId)}/reject`,
    {
      method: "POST",
      body: JSON.stringify({ note }),
    },
  );
}
