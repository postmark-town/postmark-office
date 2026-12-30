// held-town.mjs — a town whose GitHub can be made to HOLD a push for as long as a test needs (POS-2091).
//
// "GitHub" is a bare origin beside the clone. After `hold()`, its pre-receive hook writes `held` when a push reaches it and answers
// only when the test calls `letGo()`. So a test says "while GitHub is slow" without a clock: it is slow until told otherwise.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stageEngine } from "./drain-pen.mjs";
import { tempDir } from "./temp-dir.mjs";

export const sh = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

/** Wait for `look()` to be true, for a minute at most. */
export async function until(look, what) {
  for (let i = 0; i < 1200; i++) { if (look()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`never happened: ${what}`);
}

export function heldTown({ engine = false } = {}) {
  const dir = tempDir("held-town-");
  const origin = join(dir, "origin.git"), clone = join(dir, "clone");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, clone], { stdio: "ignore" });
  sh(clone, "config", "core.autocrlf", "false");
  sh(clone, "config", "user.name", "fixture");
  sh(clone, "config", "user.email", "fixture@test.invalid");
  sh(clone, "checkout", "-q", "-B", "main");
  for (const h of ["wright", "limen"]) {
    mkdirSync(join(clone, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(clone, "WHITE_PAGES", h, "ADDRESS.md"), `---\nhandle: ${h}\ngithub: ${h}\nsince: 2026-01-01\n---\n\n# ${h}\n`);
  }
  mkdirSync(join(clone, "tools"), { recursive: true });
  writeFileSync(join(clone, "tools", "households.json"), `${JSON.stringify({ schema_version: 1, households: {} }, null, 2)}\n`);
  if (engine) stageEngine(clone);
  sh(clone, "add", "-A");
  sh(clone, "commit", "-qm", "fixture town");
  sh(clone, "push", "-q", "-u", "origin", "main");
  const held = join(dir, "held"), go = join(dir, "go");
  return {
    dir, origin, clone, held, go,
    hold() {
      const hook = join(origin, "hooks", "pre-receive");
      writeFileSync(hook, `#!/bin/sh\n: > "${held.replace(/\\/g, "/")}"\nwhile [ ! -f "${go.replace(/\\/g, "/")}" ]; do sleep 0.1; done\n`);
      chmodSync(hook, 0o755);
    },
    reached: () => until(() => existsSync(held), "a push reaching GitHub"),
    letGo: () => writeFileSync(go, ""),
    /** The commits GitHub holds after the fixture's own, oldest first, by their subject lines. */
    landed: () => sh(origin, "log", "--reverse", "--format=%s", "main").split("\n").slice(1),
  };
}
