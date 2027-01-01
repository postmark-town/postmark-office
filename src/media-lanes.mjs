// media-lanes.mjs — the office's turns on one media file, and on one town clone (POS-737).
//
// media.mjs § inMediaLane and § inTownLane say why the turns exist; this module is only the turn itself, with no import
// of the office's own, so the paper doors (town-updates.mjs) can take a town clone's turn without a module cycle.
//
// A turn is a promise chain per key: each caller waits for the one before it, in the order they came. `inLaneNow` is
// the synchronous door's way in: when nothing holds or waits on the key it runs `fn` at once, in the caller's own turn
// of the event loop, holding the key until `fn` (or the promise it answers) settles; otherwise it waits like anyone.

import { realpathSync } from "node:fs";
import { resolve } from "node:path";

const LANES = new Map(), DEPTH = new Map();

function enter(k) {
  const before = LANES.get(k) ?? null;
  let release;
  const mine = new Promise((ok) => { release = ok; });
  const tail = (before ?? Promise.resolve()).then(() => mine);
  LANES.set(k, tail);
  DEPTH.set(k, (DEPTH.get(k) ?? 0) + 1);
  const leave = () => {
    release();
    if (DEPTH.get(k) > 1) DEPTH.set(k, DEPTH.get(k) - 1); else DEPTH.delete(k);
    if (LANES.get(k) === tail) LANES.delete(k);
  };
  return { before, leave };
}

/** Run `fn` in key `k`'s turn: after every caller that came before. */
export function inLane(k, fn) {
  const { before, leave } = enter(k);
  return (before ?? Promise.resolve()).then(fn).finally(leave);
}

/** `inLane`, but at once and synchronously when the key is free (a synchronous door stays synchronous). */
export function inLaneNow(k, fn) {
  if ((DEPTH.get(k) ?? 0) > 0) return inLane(k, fn);
  const { leave } = enter(k);
  let out;
  try { out = fn(); } catch (e) { leave(); throw e; }
  if (out && typeof out.then === "function") return Promise.resolve(out).finally(leave);
  leave();
  return out;
}

/** How many callers hold or wait on key `k`. */
export const laneDepth = (k) => DEPTH.get(k) ?? 0;

/** A town clone's key: its real path. */
export function townLaneKey(clone) {
  try { return `town:${realpathSync(clone)}`; } catch { return `town:${resolve(clone)}`; }
}
