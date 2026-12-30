// held-town.mjs — a town whose GitHub can be made to HOLD a push for as long as a test needs (POS-2091).
//
// "GitHub" is a bare origin beside the clone. After `hold()`, its pre-receive hook writes `held` when a push reaches it and answers
// only when the test calls `letGo()`. So a test says "while GitHub is slow" without a clock: it is slow until told otherwise.
//
// THE WAITING LOOP IS A PROGRAM OF ITS OWN, AND IT OUTLIVES A TEST THAT IS CUT OFF. So it gives up by itself: after HOLD_SEC, or when the
// town's folder is gone. It looks twice a second. And every test that makes a town ends it with `end()`, which lets go, waits for the
// loop to say it is over, and throws if it never does.

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stageEngine } from "./drain-pen.mjs";
import { tempDir } from "./temp-dir.mjs";

export const sh = (cwd, ...args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

export const HOLD_SEC = 60;

/** Wait for `look()` to be true, for `sec` at most. */
export async function until(look, what, sec = HOLD_SEC) {
  for (let i = 0; i < sec * 4; i++) { if (look()) return; await new Promise((r) => setTimeout(r, 250)); }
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
  const held = join(dir, "held"), go = join(dir, "go"), over = join(dir, "over");
  const letGo = () => { if (existsSync(dir)) writeFileSync(go, ""); };
  return {
    dir, origin, clone, held, go,
    /** Hold a save at one of its steps: `pull`, `commit`, `push` (the default), or `fetch` (the one after a push that landed). */
    hold(step = "push") {
      const posix = (p) => p.replace(/\\/g, "/");
      const script = (path, body) => { writeFileSync(path, `#!/bin/sh\n${body}\n`); chmodSync(path, 0o755); return posix(path); };
      const wait = [`: > "${posix(held)}"`, "i=0",
        `while [ ! -f "${posix(go)}" ] && [ -d "${posix(dir)}" ] && [ $i -lt ${HOLD_SEC * 2} ]; do sleep 0.5; i=$((i+1)); done`,
        `[ -d "${posix(dir)}" ] && : > "${posix(over)}"`].join("\n");
      const pushed = posix(join(dir, "pushed"));
      if (step === "push") script(join(origin, "hooks", "pre-receive"), wait);
      if (step === "commit") script(join(clone, ".git", "hooks", "pre-commit"), wait);
      if (step === "fetch") script(join(origin, "hooks", "post-receive"), `: > "${pushed}"`);
      if (step === "pull" || step === "fetch")
        sh(clone, "config", "remote.origin.uploadpack", script(join(dir, "upload-pack.sh"),
          `${step === "fetch" ? `if [ -f "${pushed}" ]; then\n${wait}\nfi` : wait}\nexec git-upload-pack "$@"`));
    },
    reached: () => until(() => existsSync(held), "a push reaching GitHub"),
    letGo,
    /** Let go, wait for a loop that began to be over, and take the folder away. For the test's own cleanup. */
    async end() {
      letGo();
      if (existsSync(held)) await until(() => existsSync(over), `the held step's loop ending (${dir})`, 10);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
    /** The commits GitHub holds after the fixture's own, oldest first, by their subject lines. */
    landed: () => sh(origin, "log", "--reverse", "--format=%s", "main").split("\n").slice(1),
  };
}
