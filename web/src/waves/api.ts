import { requestTaskboard } from "../api";
import type { Task } from "../types";
import type {
  CoffeeDecisionInput,
  Wave,
  WaveArtifact,
  WaveCreateInput,
  WaveIngressItem,
  WaveRecipe,
  WaveRun,
  WaveSource,
} from "./types";

export async function listTaskWaves(taskId: string, signal?: AbortSignal): Promise<Wave[]> {
  const data = await requestTaskboard<{ waves: Wave[] }>(
    `/api/tasks/${encodeURIComponent(taskId)}/waves`,
    { signal },
  );
  return data.waves;
}

export async function createTaskWave(
  taskId: string,
  input: WaveCreateInput,
): Promise<{ wave: Wave; task: Task }> {
  return requestTaskboard<{ wave: Wave; task: Task }>(
    `/api/tasks/${encodeURIComponent(taskId)}/waves`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function updateWave(
  waveId: string,
  input: { version: number; policy: { executor?: { model?: string | null; reasoningEffort?: string | null } } },
): Promise<{ wave: Wave; task: Task }> {
  return requestTaskboard<{ wave: Wave; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export async function getWave(waveId: string, signal?: AbortSignal): Promise<Wave> {
  const data = await requestTaskboard<{ wave: Wave }>(
    `/api/waves/${encodeURIComponent(waveId)}`,
    { signal },
  );
  return data.wave;
}

export async function runWave(
  waveId: string,
  version: number,
): Promise<{ wave: Wave; run: WaveRun; task: Task }> {
  return requestTaskboard<{ wave: Wave; run: WaveRun; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/run`,
    {
      method: "POST",
      body: JSON.stringify({ version, trigger: "manual" }),
    },
  );
}

export async function pauseWave(
  waveId: string,
  version: number,
): Promise<{ wave: Wave; task: Task }> {
  return requestTaskboard<{ wave: Wave; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/pause`,
    {
      method: "POST",
      body: JSON.stringify({ version }),
    },
  );
}

export async function resumeWave(
  waveId: string,
  version: number,
): Promise<{ wave: Wave; task: Task }> {
  return requestTaskboard<{ wave: Wave; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/resume`,
    {
      method: "POST",
      body: JSON.stringify({ version }),
    },
  );
}

export async function approveWave(
  waveId: string,
  input: { runId: string; version: number; taskVersion?: number },
): Promise<{ wave: Wave; run: WaveRun; task: Task }> {
  return requestTaskboard<{ wave: Wave; run: WaveRun; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/approve`,
    {
      method: "POST",
      body: JSON.stringify({
        runId: input.runId,
        version: input.version,
        ...(input.taskVersion === undefined ? {} : { taskVersion: input.taskVersion }),
      }),
    },
  );
}

export async function rejectWave(
  waveId: string,
  input: { runId: string; version: number; reason: string },
): Promise<{ wave: Wave; run: WaveRun; task: Task }> {
  return requestTaskboard<{ wave: Wave; run: WaveRun; task: Task }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/reject`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export async function listWaveRuns(waveId: string, signal?: AbortSignal): Promise<WaveRun[]> {
  const data = await requestTaskboard<{ runs: WaveRun[] }>(
    `/api/waves/${encodeURIComponent(waveId)}/runs`,
    { signal },
  );
  return data.runs;
}

export async function listWaveSources(signal?: AbortSignal): Promise<WaveSource[]> {
  const data = await requestTaskboard<{ sources: WaveSource[] }>(
    "/api/wave-sources",
    { signal },
  );
  return data.sources;
}

export async function createWaveSource(
  input: { name: string; type: "rss" | "tavily"; config: Record<string, unknown> },
): Promise<WaveSource> {
  const data = await requestTaskboard<{ source: WaveSource }>("/api/wave-sources", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return data.source;
}

export async function removeWaveSource(sourceId: string): Promise<void> {
  await requestTaskboard(`/api/wave-sources/${encodeURIComponent(sourceId)}`, {
    method: "DELETE",
  });
}

export async function listRecipes(signal?: AbortSignal): Promise<WaveRecipe[]> {
  const data = await requestTaskboard<{ recipes: WaveRecipe[] }>(
    "/api/recipes",
    { signal },
  );
  return data.recipes;
}

export async function listWaveInputs(waveId: string, signal?: AbortSignal): Promise<WaveIngressItem[]> {
  const data = await requestTaskboard<{ items: WaveIngressItem[] }>(
    `/api/waves/${encodeURIComponent(waveId)}/inputs`,
    { signal },
  );
  return data.items;
}

export async function listWaveArtifacts(
  waveId: string,
  signal?: AbortSignal,
): Promise<WaveArtifact[]> {
  const data = await requestTaskboard<{ artifacts: WaveArtifact[] }>(
    `/api/waves/${encodeURIComponent(waveId)}/artifacts`,
    { signal },
  );
  return data.artifacts;
}

export async function ingestWaveInput(
  waveId: string,
  input: { title: string; body?: string | null; sourceUrl?: string | null; tags?: string[] },
): Promise<{ inserted: number }> {
  const data = await requestTaskboard<{ inserted: number }>(
    `/api/waves/${encodeURIComponent(waveId)}/inputs`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data;
}

export async function submitCoffeeDecision(
  waveId: string,
  input: CoffeeDecisionInput,
): Promise<{
  ok: boolean;
  conflict?: boolean;
  completed?: boolean;
  artifactId?: string;
  wave: Wave;
}> {
  return requestTaskboard<{
    ok: boolean;
    conflict?: boolean;
    completed?: boolean;
    artifactId?: string;
    wave: Wave;
  }>(
    `/api/waves/${encodeURIComponent(waveId)}/actions/coffee-decision`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}
