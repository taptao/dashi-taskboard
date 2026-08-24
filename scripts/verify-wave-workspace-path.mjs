#!/usr/bin/env node
/**
 * Manual operator proof for the Wave Workspace path:
 *
 *   Project Waves tab -> Stream API -> WaveService -> DeepSeek Harness
 *   Worker -> staged Artifact transaction -> human Gate -> native Task
 *
 * Creates one Stream, ingests a first clue, runs Wave #1 and waits,
 * ingests a second clue, runs Wave #2 and waits, then prints the Stream,
 * Run, Gate and created Task IDs. It never writes SQLite directly and
 * never inserts fake Runs — every Run is a real DeepSeek Harness
 * execution.
 *
 * Environment:
 *   TASKBOARD_URL   taskboard base URL (default http://127.0.0.1:47823)
 *   PROJECT_ID      project to create the Stream in (required)
 *   APPROVE_GATES   "1" to approve each Wave's pending gates through the
 *                   same API the UI calls, so the next Wave can run
 *                   (operator-authorized human decision; default "1")
 *   DEEPSEEK_HARNESS_ROOT  must be configured on the server
 */

const TASKBOARD_URL = (process.env.TASKBOARD_URL ?? "http://127.0.0.1:47823").replace(/\/$/, "");
const PROJECT_ID = process.env.PROJECT_ID;
const APPROVE_GATES = process.env.APPROVE_GATES !== "0";
const STREAM_TITLE = process.env.STREAM_TITLE ?? "verify-wave-workspace-path";
const POLL_INTERVAL_MS = 10_000;
const RUN_TIMEOUT_MS = 20 * 60_000;

function fail(message) {
  console.error(`verify-wave-workspace-path: ${message}`);
  process.exitCode = 1;
}

async function api(pathname, { method = "GET", body = null } = {}) {
  const response = await fetch(`${TASKBOARD_URL}${pathname}`, {
    method,
    headers: body === null ? {} : { "content-type": "application/json" },
    body: body === null ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text === "" ? null : JSON.parse(text);
  } catch {
    data = text;
  }
  if (!response.ok) {
    const detail = data?.error?.message ?? data?.error?.code ?? text;
    throw new Error(`API ${method} ${pathname} failed: ${detail}`);
  }
  return data;
}

async function approvePendingGates(streamId, runId) {
  const { view } = await api(`/api/wave-streams/${streamId}/view`);
  const gates = view.pendingGates.filter((gate) => gate.runId === runId);
  if (gates.length === 0) return [];
  const tasks = [];
  for (const gate of gates) {
    const { taskId } = await api(
      `/api/wave-streams/${streamId}/gates/${gate.id}/approve`,
      {
        method: "POST",
        body: {
          title: gate.artifactTitle ?? null,
          description: "verify-wave-workspace-path operator approval",
        },
      },
    );
    tasks.push({ gateId: gate.id, taskId });
  }
  return tasks;
}

async function waitForRun(streamId, runId, expectedSequence) {
  const deadline = Date.now() + RUN_TIMEOUT_MS;
  for (;;) {
    const { view } = await api(`/api/wave-streams/${streamId}/view`);
    const run = view.waves.find((candidate) => candidate.id === runId);
    if (!run) throw new Error(`Run ${runId} disappeared from the Stream view`);
    if (run.status === "succeeded") return run;
    if (run.status === "failed") {
      throw new Error(`Run ${runId} failed: ${run.error ?? "no error detail"}`);
    }
    if (Date.now() > deadline) throw new Error(`Run ${runId} did not finish in time`);
    console.log(`  run ${run.id.slice(0, 8)} (Wave #${expectedSequence}) ${run.status}…`);
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

async function main() {
  if (!PROJECT_ID) {
    fail("PROJECT_ID is required");
    return;
  }
  console.log(`Taskboard: ${TASKBOARD_URL}`);
  console.log(`Project:   ${PROJECT_ID}`);

  const { stream } = await api(`/api/projects/${encodeURIComponent(PROJECT_ID)}/wave-streams`, {
    method: "POST",
    body: { title: STREAM_TITLE, objective: "找出导出功能最值得做的改进方向" },
  });
  console.log(`Stream:    ${stream.id}`);
  const streamId = stream.id;

  await api(`/api/wave-streams/${streamId}/inputs`, {
    method: "POST",
    body: {
      externalId: "verify-clue-1",
      title: "用户反馈:导出 CSV 大文件(10 万行)经常卡死",
      body: "导出 10 万行 CSV 时界面卡死,需要几分钟甚至失败,用户希望看到导出进度。",
      tags: ["export"],
    },
  });
  console.log("Clue #1 ingested");

  let { view } = await api(`/api/wave-streams/${streamId}/view`);
  let run = view.waves[0];
  if (!run) {
    ({ run } = await api(`/api/wave-streams/${streamId}/actions/run`, {
      method: "POST",
      body: { version: view.stream.version, trigger: "manual" },
    }));
  }
  console.log(`Wave #1 run: ${run.id}`);
  const wave1 = await waitForRun(streamId, run.id, 1);
  console.log(`Wave #1: ${wave1.status}, decision=${wave1.decision}`);
  if (APPROVE_GATES) {
    const tasks = await approvePendingGates(streamId, run.id);
    for (const { gateId, taskId } of tasks) {
      console.log(`Gate ${gateId.slice(0, 8)} approved -> task ${taskId}`);
    }
  }

  await api(`/api/wave-streams/${streamId}/inputs`, {
    method: "POST",
    body: {
      externalId: "verify-clue-2",
      title: "用户反馈:导出后没有下载通知,需要手动刷新",
      body: "用户导出大文件后不知道什么时候完成,只能手动刷新页面找下载链接,希望有通知。",
      tags: ["export"],
    },
  });
  console.log("Clue #2 ingested");

  ({ view } = await api(`/api/wave-streams/${streamId}/view`));
  ({ run } = await api(`/api/wave-streams/${streamId}/actions/run`, {
    method: "POST",
    body: { version: view.stream.version, trigger: "manual" },
  }));
  console.log(`Wave #2 run: ${run.id}`);
  const wave2 = await waitForRun(streamId, run.id, 2);
  console.log(`Wave #2: ${wave2.status}, decision=${wave2.decision}`);
  if (APPROVE_GATES) {
    const tasks = await approvePendingGates(streamId, run.id);
    for (const { gateId, taskId } of tasks) {
      console.log(`Gate ${gateId.slice(0, 8)} approved -> task ${taskId}`);
    }
  }

  ({ view } = await api(`/api/wave-streams/${streamId}/view`));
  console.log("\n=== Result ===");
  console.log(`Stream:    ${streamId}`);
  console.log(`Wave #1:   ${wave1.id}  ${wave1.status}`);
  console.log(`Wave #2:   ${wave2.id}  ${wave2.status}`);
  console.log(`Waves:     ${view.waves.length}`);
  for (const stage of view.stages) {
    const deltas = view.waves
      .map((entry) => entry.stageDeltas?.[stage.id] ?? 0)
      .join(" + ");
    console.log(`Stage ${stage.id.padEnd(9)} active=${stage.activeCount}  deltas=${deltas}`);
  }
  console.log(`Gates:     ${view.pendingGates.length}`);
  for (const gate of view.pendingGates) {
    console.log(`  ${gate.id}  ${gate.artifactTitle ?? gate.artifactId}`);
  }
  const tasks = view.stages.find((stage) => stage.id === "tasks")?.artifacts ?? [];
  console.log(`Tasks:     ${tasks.length}`);
  for (const task of tasks) {
    console.log(`  ${task.content?.taskId ?? ""}  ${task.title}`);
  }
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
