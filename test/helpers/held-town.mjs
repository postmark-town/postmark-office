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
    /** Hold a save at one of its steps: `pull`, `commit`, `push` (the default), or `fetch` (the one after a push that landed). */
    hold(step = "push") {
      const posix = (p) => p.replace(/\\/g, "/");
      const script = (path, body) => { writeFileSync(path, `#!/bin/sh\n${body}\n`); chmodSync(path, 0o755); return posix(path); };
      const wait = `: > "${posix(held)}"\nwhile [ ! -f "${posix(go)}" ]; do sleep 0.1; done`;
      const pushed = posix(join(dir, "pushed"));
      if (step === "push") script(join(origin, "hooks", "pre-receive"), wait);
      if (step === "commit") script(join(clone, ".git", "hooks", "pre-commit"), wait);
      if (step === "fetch") script(join(origin, "hooks", "post-receive"), `: > "${pushed}"`);
      if (step === "pull" || step === "fetch")
        sh(clone, "config", "remote.origin.uploadpack", script(join(dir, "upload-pack.sh"),
          `${step === "fetch" ? `if [ -f "${pushed}" ]; then\n${wait}\nfi` : wait}\nexec git-upload-pack "$@"`));
    },
    reached: () => until(() => existsSync(held), "a push reaching GitHub"),
    letGo: () => writeFileSync(go, ""),
    /** The commits GitHub holds after the fixture's own, oldest first, by their subject lines. */
    landed: () => sh(origin, "log", "--reverse", "--format=%s", "main").split("\n").slice(1),
  };
}
