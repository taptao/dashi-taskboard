import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Task } from "../types";
import { WavePanel } from "./WavePanel";
import type { Wave } from "./types";

const api = vi.hoisted(() => ({
  listTaskWaves: vi.fn(),
  getWave: vi.fn(),
  listWaveRuns: vi.fn(),
  listWaveArtifacts: vi.fn(),
}));

vi.mock("./api", () => ({
  ...api,
  approveWave: vi.fn(),
  createTaskWave: vi.fn(),
  updateWave: vi.fn(),
  pauseWave: vi.fn(),
  rejectWave: vi.fn(),
  resumeWave: vi.fn(),
  runWave: vi.fn(),
  submitCoffeeDecision: vi.fn(),
}));

const completedResearchWave: Wave = {
  id: "wave-research",
  taskId: "task-1",
  kind: "research",
  objective: "Approve the implementation direction",
  status: "completed",
  cadence: { type: "manual" },
  policy: {
    version: 1,
    provider: [{ type: "manual" }],
    executor: {
      type: "codex-research",
      model: "gpt-5.6-terra",
      reasoningEffort: "medium",
      sandbox: "read-only",
    },
    limits: { maxInputs: 20, maxRunsPerDay: 12, timeoutSeconds: 900 },
  },
  cursor: null,
  nextRunAt: null,
  failureCount: 0,
  version: 4,
  createdAt: "2026-08-23T00:00:00.000Z",
  updatedAt: "2026-08-23T00:10:00.000Z",
};

const task: Task = {
  id: "task-1",
  identifier: "DASHI-1",
  projectId: "project-1",
  title: "Implement approved feature",
  description: "",
  status: "todo",
  priority: "none",
  labels: [],
  sortOrder: 1000,
  threadId: null,
  threadBinding: null,
  legacyLocalThreadId: null,
  conversationRefs: [],
  participants: [],
  previewImage: null,
  activityKey: "task-1:1",
  activityUpdatedAt: "2026-08-23T00:10:00.000Z",
  creatorType: "user",
  creatorId: "local-user",
  creatorName: "Local user",
  creatorAvatarUrl: null,
  assignee: {
    type: "user",
    id: "local-user",
    name: "Local user",
    avatarUrl: null,
  },
  developmentContext: null,
  startDate: null,
  dueDate: null,
  recurrence: null,
  source: "local",
  externalUrl: null,
  archivedAt: null,
  relations: { parent: null, subIssues: [], blockedBy: [], blocks: [], related: [] },
  activeWave: null,
  version: 8,
  createdAt: "2026-08-23T00:00:00.000Z",
  updatedAt: "2026-08-23T00:10:00.000Z",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("lets a task with completed Wave history create its next Wave", async () => {
  api.listTaskWaves.mockResolvedValue([completedResearchWave]);
  api.getWave.mockResolvedValue(completedResearchWave);
  api.listWaveRuns.mockResolvedValue([]);
  api.listWaveArtifacts.mockResolvedValue([]);

  render(
    <WavePanel
      task={task}
      waveDefaults={{ model: "gpt-5.6-terra", reasoningEffort: "medium" }}
      onRefreshTask={vi.fn().mockResolvedValue(undefined)}
      onError={vi.fn()}
    />,
  );

  const createNext = await screen.findByRole("button", { name: "Create next Wave" });
  fireEvent.click(createNext);

  expect(screen.getByRole("button", { name: "Create Wave" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Execution" })).toBeTruthy();
});

it("labels a codex-task execution Wave as execution rather than research", async () => {
  const completedExecutionWave: Wave = {
    ...completedResearchWave,
    id: "wave-execution",
    kind: "execution",
    objective: "Implement the approved task",
    policy: {
      ...completedResearchWave.policy,
      executor: {
        type: "codex-task",
        model: "gpt-5.6-sol",
        reasoningEffort: "high",
        sandbox: "workspace-write",
      },
    },
  };
  api.listTaskWaves.mockResolvedValue([completedExecutionWave]);
  api.getWave.mockResolvedValue(completedExecutionWave);
  api.listWaveRuns.mockResolvedValue([]);
  api.listWaveArtifacts.mockResolvedValue([]);

  render(
    <WavePanel
      task={task}
      waveDefaults={{ model: "gpt-5.6-terra", reasoningEffort: "medium" }}
      onRefreshTask={vi.fn().mockResolvedValue(undefined)}
      onError={vi.fn()}
    />,
  );

  expect(await screen.findByText("Codex task · gpt-5.6-sol")).toBeTruthy();
});
