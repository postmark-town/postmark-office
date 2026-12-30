// town-save-exec.mjs — one household's save, in a process of its own (POS-2091; town-saves.mjs starts it, one at a time).
//
// stdin: the save, serialized by node:v8 (`serialize`), so a key's Set of handles and an argument sent as undefined arrive as they were.
//   { clone, door, args, key }   a page: one of edit.mjs § SAVE_DOORS, run exactly as the office ran it itself
//   { clone, print, env }        the registry's printout (tools/registry-drain.mjs), whole or not at all
// stdout: a JSON line { began } (what the copy was, write.mjs § penState), then one of { answer } or { threw: { message, fields } }.
// A refusal is an answer, so both exit 0. With `began` alone, the save was stopped.
//
// argv[2], instead of stdin: { clone, recorded, before }, the `began` of a save that was stopped. The pen's undo is run from it. Exit 0
// when the copy is as it was; exit 1, with the reason on stderr, when it is not.
//
// Env: TOWN_PUSH=1, BOT_NAME/BOT_EMAIL (penCommit's), TOWN_TZ, and the record's WORLD2_PG / WORLD2_PG_URL.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { deserialize } from "node:v8";
import { cloneDirt } from "./clone-fresh.mjs";
import { penState, penTransaction, penUndo } from "./write.mjs";

const say = (obj) => console.log(JSON.stringify(obj));

async function run({ clone, door, args, key, print, env }) {
  const began = penState(clone);
  if (began) say({ began });
  if (print) {
    const { drainRegistry } = await import("../tools/registry-drain.mjs");
    return penTransaction(clone, () => drainRegistry({ clone, env, note: print.note }));
  }
  const { SAVE_DOORS } = await import("./edit.mjs");
  return SAVE_DOORS[door](args, key, null, clone);
}

// What the door threw, whole: its message, its stderr when a git call failed, and every field it carries (code, defect, hint, pen, field…),
// so the door's own catch reads the error it always read. A failed call's raw output is left behind.
function thrown(e) {
  const { output: _output, stdout: _stdout, stack: _stack, message: _message, ...fields } = Object(e);
  return { message: String(Object(e).message ?? e), fields };
}

/**
 * The undo of a save that was stopped. A save makes ONE commit. More than one that GitHub does not hold is somebody else's work beside
 * it, and that is left for a person rather than unmade.
 */
function undoStopped({ clone, recorded, before }) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (cloneDirt(clone).some((p) => p.startsWith(".git/rebase-"))) git("rebase", "--abort");
  if (process.env.TOWN_PUSH === "1") {
    const unlanded = Number(git("rev-list", "--count", "HEAD", "^origin/main", `^${recorded}`));
    if (unlanded > 1) throw new Error(`${unlanded} commits GitHub does not hold stand on the copy, and a save makes one: a person tends this`);
  }
  penUndo(clone, { recorded, before });
  const left = cloneDirt(clone).filter((p) => !before.includes(p));
  if (left.length) throw new Error(`still changed after the undo: ${left.join(", ")}`);
}

if (process.argv[2]) {
  try { undoStopped(JSON.parse(process.argv[2])); }
  catch (e) { console.error(String(e?.stack ?? e)); process.exit(1); }
  process.exit(0);
}
let out;
try { out = { answer: await run(deserialize(readFileSync(0))) }; }
catch (e) { out = { threw: thrown(e) }; }
say(out);
process.exit(0);
