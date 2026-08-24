import { spawn } from "node:child_process";
import { signalProcessTree } from "../../../shared/process-tree.mjs";

const OUTPUT_SNIPPET_LENGTH = 4_000;
const DEFAULT_STEP_TIMEOUT_MS = 300_000;

function runStep(step, { timeoutMs, signal, cwd = null }) {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", step.run], {
      cwd: step.cwd ?? cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signalProcessTree(child, "SIGKILL");
      if (error) reject(error);
      else resolve(result);
    };
    child.stdout.on("data", (chunk) => {
      stdout = `${stdout}${chunk}`.slice(-OUTPUT_SNIPPET_LENGTH * 2);
    });
    child.stderr.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-OUTPUT_SNIPPET_LENGTH * 2);
    });
    const timer = setTimeout(() => {
      finish(new Error(`Recipe step '${step.name}' timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    signal.addEventListener("abort", () => {
      finish(new Error("Recipe run interrupted"));
    }, { once: true });
    child.once("error", (error) => finish(error));
    child.once("exit", (code, signalCode) => {
      if (signalCode) {
        finish(new Error(`Recipe step '${step.name}' terminated by signal ${signalCode}`));
        return;
      }
      const output = stdout.trim() || stderr.trim();
      if (code !== 0) {
        const detail = output ? `: ${output.slice(-300)}` : "";
        finish(new Error(`Recipe step '${step.name}' exited with code ${code}${detail}`));
        return;
      }
      finish(null, {
        step: step.name,
        command: step.run,
        exitCode: 0,
        output: output.slice(0, OUTPUT_SNIPPET_LENGTH) || null,
      });
    });
  });
}

export class RecipeExecutor {
  constructor({ getRecipe }) {
    this.getRecipe = getRecipe;
    this.active = new Map();
    this.completions = new Map();
    this.closed = false;
  }

  async execute(input) {
    if (this.closed) throw new Error("Recipe executor is closed");
    if (this.active.has(input.runId)) throw new Error("Recipe Run is already active");
    const recipe = this.getRecipe(input.resolvedConfig.executor.recipeId);
    if (!recipe) throw new Error(`Recipe '${input.resolvedConfig.executor.recipeId}' is not registered`);
    const controller = new AbortController();
    this.active.set(input.runId, controller);
    const tracked = (async () => {
      const timeoutMs = (recipe.timeoutSeconds ?? 300) * 1_000;
      const stepTimeoutMs = Math.max(
        Math.floor(timeoutMs / Math.max(recipe.steps.length, 1)),
        DEFAULT_STEP_TIMEOUT_MS,
      );
      const results = [];
      for (const step of recipe.steps) {
        results.push(await runStep(step, {
          timeoutMs: stepTimeoutMs,
          signal: controller.signal,
          cwd: recipe.cwd ?? null,
        }));
      }
      return {
        decision: "complete_wave",
        summary: `配方 ${recipe.id} 执行完成：${recipe.steps.length} 步全部成功。`,
        artifacts: results.map((result) => ({
          kind: "evidence",
          content: result,
          externalUrl: null,
        })),
      };
    })();
    this.completions.set(input.runId, tracked);
    try {
      return await tracked;
    } finally {
      if (this.active.get(input.runId) === controller) this.active.delete(input.runId);
      if (this.completions.get(input.runId) === tracked) this.completions.delete(input.runId);
    }
  }

  async interrupt(runId) {
    const controller = this.active.get(runId);
    if (!controller) return;
    controller.abort();
    await this.completions.get(runId)?.catch(() => {});
  }

  async close() {
    this.closed = true;
    const runIds = [...this.active.keys()];
    await Promise.allSettled(runIds.map((runId) => this.interrupt(runId)));
    await Promise.allSettled([...this.completions.values()]);
  }
}
