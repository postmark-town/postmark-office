// town-save-exec.mjs — one household's save, in a process of its own (POS-2091; town-saves.mjs starts it, one at a time).
//
// stdin: the save, serialized by node:v8 (`serialize`), so a key's Set of handles and an argument sent as undefined arrive as they were.
//   { clone, door, args, key }   a page: one of edit.mjs § SAVE_DOORS, run exactly as the office ran it itself
//   { clone, print, env }        the registry's printout (tools/registry-drain.mjs), whole or not at all
// stdout: a JSON line { began } (what the copy was, write.mjs § penState), one { committing } with the message of each commit just before it is
// made, then one of { answer } or { threw: { message, fields } }. A refusal is an answer, so both exit 0. With neither, the save was stopped.
//
// argv[2], instead of stdin: { clone, recorded, before, committed }, the `began` of a save that was stopped and its commits' messages. The pen's undo
// is run from it. Exit 0 when the copy is SEEN to be as it was; exit 1, with the reason on stderr, when it is not.
//
// Env: TOWN_PUSH=1, BOT_NAME/BOT_EMAIL (penCommit's), TOWN_TZ, and the record's WORLD2_PG / WORLD2_PG_URL.

import { execFileSync } from "node:child_process";
import { readFileSync, writeSync } from "node:fs";
import { deserialize } from "node:v8";
import { cloneDirt, SAVE_OWED } from "./clone-fresh.mjs";
import { onPenCommit, penState, penTransaction, penUndo } from "./write.mjs";

const say = (obj) => writeSync(1, `${JSON.stringify(obj)}\n`); // written before the next git call, which holds this process, may begin

async function run({ clone, door, args, key, print, env }) {
  const began = penState(clone);
  if (began) say({ began });
  onPenCommit((message) => say({ committing: message }));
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
 * The undo of a save that was stopped. Only its own commits are unmade, known by the messages it gave them. Any other that GitHub does not hold is
 * somebody else's work, a single one too, and is left for a person: clean files don't say that a copy is as it was.
 */
function undoStopped({ clone, recorded, before, committed = [] }) {
  const git = (...a) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (cloneDirt(clone).some((p) => p.startsWith(".git/rebase-"))) git("rebase", "--abort");
  const unlanded = () => (process.env.TOWN_PUSH === "1" ? git("rev-list", "HEAD", "^origin/main", `^${recorded}`).split("\n").filter(Boolean) : []);
  const own = committed.map((m) => execFileSync("git", ["-C", clone, "stripspace"], { input: m, encoding: "utf8" }).trim());
  const others = unlanded().filter((sha) => {
    const i = own.indexOf(git("log", "-1", "--format=%B", sha));
    if (i >= 0) own.splice(i, 1);
    return i < 0;
  });
  if (others.length) throw new Error(`${others.length} commit(s) GitHub does not hold, and not this save's, stand on the copy (${others.map((s) => s.slice(0, 10)).join(", ")}): a person tends this`);
  penUndo(clone, { recorded, before });
  if (unlanded().length) throw new Error("a commit GitHub does not hold still stands on the copy after the undo");
  const left = cloneDirt(clone).filter((p) => !before.includes(p) && p !== `.git/${SAVE_OWED}`);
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
