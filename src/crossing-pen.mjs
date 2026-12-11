// crossing-pen.mjs — one enter or exit, written in the office's own process
// (the Scale campaign, POS-1523; Darko, 10 December 2026).
//
// `crossing-exec.mjs` is the pen for an enter or exit: a fresh Node child, run
// under the town lock held exclusively (world-apex.mjs § crossingDeps.record).
// Since `WORLD_SINGLE_LOG=1` that child writes ONE store row and nothing else:
// no file, no checkout, no commit. A walk (world.mjs § WHERE THE DEPARTURE IS
// WRITTEN) and a leave-mark (§ journalLeaveMark) already write their one row in
// this process with no lock. This file is the same road for a passage, behind
// a flag that defaults off:
//
//   WORLD_CROSSING_IN_PROCESS=1   an enter or exit is written here, in this
//                                 process, on the office's own pen, with no
//                                 child and no town lock
//   unset, or any other value     the child under the town lock, as before
//
// THE CHILD'S SINGLE-LOG LANE, LINE FOR LINE. `recordCrossingInProcess` takes
// the same JSON the child takes as its argument and answers the same object
// the child prints: the same refusals in the same order (409 no clone, 501 no
// grammar, 422 no lines, 422 no handle, 503 the pen, 409 an arrival already
// entered or overtaken), the same row, the same `within` folded from the same
// file with the same grammar. `test/crossing-in-process.test.mjs` drives the
// same payloads down both roads and compares the row and the answer field by
// field. The child stays the pen whenever this road is not its twin:
//
//   · WORLD_SINGLE_LOG is not 1: the child would take its pre-flag git lane,
//     which writes the clone and needs the lock;
//   · this call chain already holds a pen connection (store-pool.mjs §
//     NestedStoreError): the child dials its own, and a write here would be
//     refused.
//
// WHAT GUARDS THE WRITE WITHOUT THE LOCK. Every check an enter or exit makes
// against the record (occupancy, a dungeon's exit lock, a door's holdings) is
// made by the door BEFORE it calls the pen, on either road, so the lock never
// held them. The one check made at the write is the arrival's "entered once"
// (arrival-entries.mjs § arrivalOnceGuard), and it is the store's own: an
// advisory lock on the walk and two reads inside the write's transaction. It
// rides this road unchanged.
//
// THE ROW IS THE CHILD'S ROW, SO THREE SCOPES ARE LEFT AT THE DOOR. A child
// process has none of the request's scopes, so the row it writes has no route
// and no hand but the actor's (act-provenance.mjs), never takes the call's
// retry key (act-nonce.mjs), and reaches the creatures' watch only as the id
// the door reports afterwards (act-watch.mjs). The write here runs outside
// those three scopes so that flipping the flag changes where the row is
// written and nothing in it. Whether a passage row SHOULD carry its route and
// its key is a separate question, and this file does not answer it.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { singleLogEnabled } from "./dynamic-store.mjs";
import { CLASS_FRAME, appendActFlipped, appendJournal, laneFlipped, settleShadowPens } from "./world-journal.mjs";
import { faultLogged } from "./fault-words.mjs";
import { arrivalOnceGuard } from "./arrival-entries.mjs";
import { outsideRetryKey } from "./act-nonce.mjs";
import { withRoute } from "./act-provenance.mjs";
import { outsideWatch } from "./act-watch.mjs";
import { penHeld } from "./store-pool.mjs";

/** The flag, read at every call like its neighbours (dynamic-store.mjs § the flag). */
export const crossingInProcessEnabled = () => process.env.WORLD_CROSSING_IN_PROCESS === "1";

/**
 * Which road this call's pen takes: "in-process" only when the flag is on AND
 * the child would have taken its single-log lane AND this chain holds no pen
 * connection. Anything else is "child", the road as it was.
 */
export function crossingRoad() {
  return crossingInProcessEnabled() && singleLogEnabled() && !penHeld() ? "in-process" : "child";
}

// crossing-exec.mjs's two names for the ledger, spelled as it spells them (that
// file runs its pen at import, so nothing can be imported from it).
const LEDGER_NAME = join("WORLD", "enter-exit-ledger.md");
const LEGACY_LEDGER_NAME = join("WORLD", "threshold-ledger.md");

// THE GRAMMAR, AS FRESH AS THE CHILD'S. Each child imported the clone's module
// anew, so a clone that moved was read as it stood. A module imported here is
// kept by its URL for the life of the process, so the URL carries the file's
// own instant and size: a changed file is a new import. What that file itself
// imports is kept until the office restarts; the three things read from it
// (`occupancyAt`, `parseEnterExitLedger`, `LEDGER_HEADER`) are its own.
async function lawOf(clone) {
  for (const name of ["enter-exit.mjs", "thresholds.mjs"]) {
    const path = join(clone, "tools", name);
    try {
      const st = statSync(path);
      return await import(`${pathToFileURL(path).href}?at=${st.mtimeMs}-${st.size}`);
    } catch { /* the next name, then the 501 */ }
  }
  return null;
}

const refusal = (code, defect, hint, extra = {}) => ({ error: { code, defect, hint, ...extra } });

// The child's `main`, as far as its single-log `return`. Comments on WHY each
// line is so are crossing-exec.mjs's; this is that lane and has no law of its own.
async function singleLogLane(p, clone) {
  if (!existsSync(join(clone, "WORLD"))) return refusal(409, "not-yet-open", "the office has no world clone");
  const LEDGER = existsSync(join(clone, LEDGER_NAME)) || !existsSync(join(clone, LEGACY_LEDGER_NAME))
    ? join(clone, LEDGER_NAME)
    : join(clone, LEGACY_LEDGER_NAME);

  const law = await lawOf(clone);
  if (!law) return refusal(501, "this world clone has no enter/exit grammar",
    "tools/enter-exit.mjs (or the retired tools/thresholds.mjs) is the pair's record law and it travels with the clone — a clone without it cannot be entered");
  const { occupancyAt, LEDGER_HEADER } = law;
  const parseEnterExitLedger = law.parseEnterExitLedger ?? law.parseThresholdLedger;

  if (!Array.isArray(p.lines) || !p.lines.length) return refusal(422, "no crossing to record", "the door fills these in; this exec is not a public surface");
  if (!p.handle) return refusal(422, "missing handle", "the door fills these in; this exec is not a public surface");

  const prevJ = existsSync(LEDGER) ? readFileSync(LEDGER, "utf8") : LEDGER_HEADER;
  const sepJ = prevJ.endsWith("\n") ? "" : "\n";
  const { acts: actsJ, unrecognized: unrecJ } = parseEnterExitLedger(`${prevJ}${sepJ}${p.lines.join("\n")}\n`);
  const entry = {
    crossing: p.at, actor: p.handle, action: p.act ?? "enter", object: p.mark ?? null,
    cls: CLASS_FRAME, at: null, witnesses: null,
    payload: {
      ledger: LEDGER_NAME.replace(/\\/g, "/"), lines: p.lines, summary: p.summary,
      ...(p.via ? { via: String(p.via) } : {}),
      ...(p.set_down_at ? { set_down_at: String(p.set_down_at) } : {}),
      ...(p.arrived == null ? {} : { arrived: Boolean(p.arrived) }),
      ...(p.arrival_of ? { arrival_of: String(p.arrival_of) } : {}),
      ...(p.dungeon && p.locked_until ? { dungeon: String(p.dungeon), locked_until: String(p.locked_until), ...(p.left_at ? { left_at: String(p.left_at) } : {}) } : {}),
      ...(p.fled ? { fled: String(p.fled), ...(p.fled_by ? { fled_by: String(p.fled_by) } : {}) } : {}),
    },
    effect: "the crossing is declared; the record receives it at the save",
  };
  // AN ARRIVAL IS ENTERED ONCE: the store's own guard, inside this write's
  // transaction. Without the town lock it is the whole of what stands between
  // two enters for one walk, and it was already the whole of it with the lock.
  const guard = p.arrival_of ? arrivalOnceGuard({ walk: String(p.arrival_of), actor: p.handle }) : null;
  let seq = null;
  try {
    const row = laneFlipped("frame")
      ? await appendActFlipped(null, entry, { guard })
      : await appendJournal(null, entry, { guard });
    seq = row.actId;
  } catch (e) {
    if (e?.name === "PenUnreachableError")
      return refusal(503, e.message, "this door's pen is the office's record; when it cannot be reached the door refuses rather than writing anywhere else — you are exactly where you were, and the crossing is safe to declare again");
    if (e?.arrival_settled != null)
      return refusal(409, e.defect, e.hint, { arrival_settled: String(e.arrival_settled) });
    if (e?.arrival_overtaken)
      return refusal(409, e.defect, e.hint, { arrival_overtaken: true });
    throw e;
  }
  return { lines: p.lines, at: p.at, within: occupancyAt(actsJ, p.at).get(p.handle) ?? [],
           commit: null, pushed: false, push_error: null, log: "acts", seq,
           settles: "at the save — this crossing spends no commit of its own (WORLD_SINGLE_LOG)",
           ledger_lines: actsJ.length, ledger_unrecognized: unrecJ.length };
}

/**
 * Write one enter or exit in this process. `wire` is the JSON string the child
 * takes as its argument; the answer is the object the door parses from the
 * child's last line: the receipt, or `{ error: { code, defect, hint, … } }`.
 * Never throws: a fault is the child's own 500, logged here.
 *
 * Call it only when `crossingRoad()` says "in-process".
 */
export async function recordCrossingInProcess(wire, { clone }) {
  const t0 = performance.now();
  let out;
  try {
    out = await outsideRetryKey(() => withRoute(null, () => outsideWatch(() => singleLogLane(JSON.parse(wire ?? "{}"), clone))));
  } catch (e) {
    out = e?.pen
      ? refusal(e.code, e.defect, e.hint)
      : refusal(500, "the crossing pen tripped", faultLogged("the crossing pen tripped", e));
  }
  // the child settles the shadow pens before it answers, on every answer
  await settleShadowPens();
  // what crossed a process boundary on the other road crosses a JSON round trip here
  out = JSON.parse(JSON.stringify(out));
  // the write path's instrument, beside `[town-lock] crossing-exec.mjs total=…` for the other road
  console.error(`[crossing-pen] in-process total=${Math.round(performance.now() - t0)}ms${out.error ? ` refused=${out.error.code}` : ""}`);
  return out;
}
