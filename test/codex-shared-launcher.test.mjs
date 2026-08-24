import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("..", import.meta.url);

test("shared Codex launcher documents the single TCP CDP workflow", async () => {
  const packageJson = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
  assert.equal(packageJson.scripts["codex:shared"], "bash scripts/start-shared-codex-cdp.sh");

  const output = execFileSync(
    "bash",
    [new URL("scripts/start-shared-codex-cdp.sh", root).pathname, "--help"],
    { encoding: "utf8" },
  );

  assert.match(output, /single TCP CDP endpoint/i);
  assert.match(output, /9333/);
  assert.match(output, /does not open the Taskboard page automatically/i);
});

test("shared Codex launcher starts an independent app process instead of reusing LaunchServices", async () => {
  const launcher = await readFile(new URL("scripts/start-shared-codex-cdp.sh", root), "utf8");
  assert.match(launcher, /nohup "\$APP_BIN"/);
  assert.doesNotMatch(launcher, /\/usr\/bin\/open/);
});
