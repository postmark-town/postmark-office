// town-save-exec.mjs — one household's save, in a process of its own (POS-2091; town-saves.mjs starts it, one at a time).
//
// stdin: the save, serialized by node:v8 (`serialize`), so a key's Set of handles and an argument sent as undefined arrive as they were.
//   { clone, door, args, key }   a page: one of edit.mjs § SAVE_DOORS, run exactly as the office ran it itself
//   { clone, print, env }        the registry's printout (tools/registry-drain.mjs), whole or not at all
// stdout: one JSON line, { answer } or { threw: { message, fields } }. A refusal is an answer, so both exit 0.
//
// Env: TOWN_PUSH=1, BOT_NAME/BOT_EMAIL (penCommit's), TOWN_TZ, and the record's WORLD2_PG / WORLD2_PG_URL.

import { readFileSync } from "node:fs";
import { deserialize } from "node:v8";
import { penTransaction } from "./write.mjs";

const say = (obj) => { console.log(JSON.stringify(obj)); process.exit(0); };

async function run({ clone, door, args, key, print, env }) {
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

let answer;
try { answer = await run(deserialize(readFileSync(0))); }
catch (e) { say({ threw: thrown(e) }); }
say({ answer });
