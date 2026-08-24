import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

function jsonlLines(wave, run, artifacts) {
  return artifacts.map((artifact) => JSON.stringify({
    waveId: wave.id,
    taskId: wave.taskId,
    kind: wave.kind,
    objective: wave.objective,
    runId: run.id,
    decision: run.decision,
    artifactId: artifact.id,
    artifactKind: artifact.kind,
    content: artifact.content,
    createdAt: artifact.createdAt,
  }));
}

export async function writeWaveOutput({ output, wave, run, artifacts }) {
  if (output.type !== "file") {
    throw new Error(`Wave output type '${output.type}' is not supported`);
  }
  if (output.format === "jsonl") {
    const lines = jsonlLines(wave, run, artifacts);
    if (lines.length === 0) return;
    await mkdir(path.dirname(output.path), { recursive: true });
    await appendFile(output.path, `${lines.join("\n")}\n`, "utf8");
    return;
  }
  throw new Error(`Wave output format '${output.format}' is not supported`);
}
