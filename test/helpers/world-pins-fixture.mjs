// world-pins-fixture.mjs — A FIXTURE WORLD THE OFFICE HAS "REVIEWED" (POS-1078).
//
//   import { pinFixtureWorld } from "./helpers/world-pins-fixture.mjs";
//   pinFixtureWorld(repo);          // after the fixture's commit, before the office runs over it
//
// The office runs only the World code it pinned (src/world-tool.mjs): marks-fold.mjs and consent.mjs with their closure,
// under the at rule. A test that runs the office over a fixture World of its own (a stub engine, an engine at another
// commit, or no engine at all) stands for a World the office HAS reviewed, so it pins that World, as a real pin PR would.
// The pins' World commit becomes <ref>'s (default HEAD), so the fixture's commits up to it run their own code (the at rule's
// first branch). The modules the fixture HOLDS are pinned from its own bytes at <ref>; the modules it lacks keep the entries
// of the pins already in force (the suite's, from world-pins-env.mjs, or the office's own), so a World that carries the
// real engine still matches them where a test runs one beside the fixture. A folder that is not a git repository is pinned
// from its files, as a folder. WORLD_PINS_DIR names the result for this process and every child that inherits its env.
//
// Nothing here loosens the rule: a fixture that changes its engine after pinning stops by name, as a real World would.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./temp-dir.mjs";
import { WORLD_MODULES, WORLD_PIN_ROOT } from "../../src/world-tool.mjs";
import { collectWorld, worldManifest } from "../../tools/world-pins.mjs";

// THE PINS BEFORE ANY FIXTURE PINNED ITSELF (the suite's, from world-pins-env.mjs, or the office's own): a stand-in World is
// NOT one of theirs, so a test that runs the office over it under them meets the named stop (§ withWorldUnpinned).
let before = undefined;

/** Pins the World in `repo` at <ref> (or its files, when it is no git repository); sets env.WORLD_PINS_DIR; returns the folder. */
export function pinFixtureWorld(repo, { ref = "HEAD", env = process.env } = {}) {
  if (before === undefined) before = env.WORLD_PINS_DIR ?? null;
  let sha = null;
  try { sha = execFileSync("git", ["-C", repo, "rev-parse", "--verify", "-q", `${ref}^{commit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null; }
  catch { sha = null; }
  const held = (p) => (sha
    ? (() => { try { execFileSync("git", ["-C", repo, "cat-file", "-e", `${sha}:${p}`], { stdio: "ignore" }); return true; } catch { return false; } })()
    : existsSync(join(repo, p)));
  const read = sha ? (p) => execFileSync("git", ["-C", repo, "show", `${sha}:${p}`], { maxBuffer: 1 << 26 }) : (p) => readFileSync(join(repo, p));
  const own = WORLD_MODULES.filter((m) => held(`tools/${m}`));
  const files = collectWorld(read, own);
  // the modules the fixture lacks: the pins in force, with their closures, where the fixture's own files do not stand
  const base = env.WORLD_PINS_DIR || WORLD_PIN_ROOT;
  const lacking = WORLD_MODULES.filter((m) => !own.includes(m));
  if (lacking.length && existsSync(join(base, "PINS.json"))) {
    const basePins = JSON.parse(readFileSync(join(base, "PINS.json"), "utf8"));
    const fromBase = collectWorld((p) => readFileSync(join(base, p)), lacking.filter((m) => basePins.files[`tools/${m}`]));
    for (const [p, v] of fromBase) if (!files.has(p)) files.set(p, v);
  }
  const dir = tempDir("fixture-world-pins-");
  for (const [p, { bytes }] of files) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), bytes); }
  writeFileSync(join(dir, "PINS.json"), JSON.stringify(worldManifest(files, { worldCommit: sha ?? "0".repeat(40), readAt: new Date(0).toISOString() }), null, 2));
  env.WORLD_PINS_DIR = dir;
  return dir;
}

/**
 * `fn()` run with the pins in force BEFORE any fixture pinned itself (the suite's, or the office's own), so the stand-in
 * World is one the office has NOT pinned and its doors meet the named stop; the fixture's pins come back after.
 * Every door family keeps one such case (Jetto, POS-1078, 2026-11-30: "so the stop stays tested at the doors").
 */
export async function withWorldUnpinned(fn, { env = process.env } = {}) {
  const now = env.WORLD_PINS_DIR;
  if (before === undefined || before === null) delete env.WORLD_PINS_DIR; else env.WORLD_PINS_DIR = before;
  try { return await fn(); }
  finally { if (now === undefined) delete env.WORLD_PINS_DIR; else env.WORLD_PINS_DIR = now; }
}

// THE LEAK TEST (Jetto, POS-1078, 2026-11-30): "no answer anywhere carries a box path or the raw sentence".
export const WORLD_PIN_ANSWER = Object.freeze({
  defect: "world-pin-mismatch",
  hint: "the office runs only World code it has reviewed, and the World's copy of the code this act needs is not the copy the office reviewed, so nothing was written. What differs is in the office's log; the office's next release carries the review.",
});
/** An answer (any shape) that met the World pin stop: it carries the office's words under `503 world-pin-mismatch` and nothing of the stop's own sentence, folder or blobs. Returns the problems as sentences (empty is right). */
export function worldPinStopAnswerProblems(answer, { folders = [] } = {}) {
  const text = JSON.stringify(answer ?? null);
  const problems = [];
  if (!text.includes(`"${WORLD_PIN_ANSWER.defect}"`)) problems.push(`no "${WORLD_PIN_ANSWER.defect}" defect in ${text.slice(0, 300)}`);
  if (!text.includes(WORLD_PIN_ANSWER.hint)) problems.push("not the office's own words");
  if (!/\b503\b/.test(text)) problems.push("no 503");
  for (const raw of ["is not the copy the office pinned", "WORLD_PIN_MISMATCH", "WORLD_TOOL_UNPINNED", "tools/marks-fold.mjs", "tools/consent.mjs", "tools/world-pins.mjs"])
    if (text.includes(raw)) problems.push(`the raw stop leaks: ${raw}`);
  for (const f of folders.filter(Boolean)) for (const form of [f, f.replace(/\\/g, "/"), JSON.stringify(f).slice(1, -1)])
    if (text.includes(form)) problems.push(`a box path leaks: ${form}`);
  return problems;
}
