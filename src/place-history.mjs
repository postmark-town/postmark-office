// place-history.mjs — is this still the place it was? (POS-2146)
//
// A conversation that has gone quiet says whose place it was at, as a live one does (POS-1839), only when that is certain. The heading
// tells where the talk WAS, so it must never name a household that wasn't there then.
//
// THE SAY KEEPS WHICH WORLD ITS WORDS CAME FROM: the commit of the published World its place was read from, written beside the words as they are
// made (world.mjs § placeWordsAndWorld) and never worked out afterwards from the hour. This office can be on an older World than the newest for
// as long as a fetch fails, so the hour can't tell. A say without one (every say before this, and one spoken where no World gave the words)
// keeps its recorded words. That World (its WORLD/world-state.json: where a mark stood, its size, its outline, its name, the household it was
// declared for) is set beside the one published now, and what differs is kept:
//   · `gone`: the marks of then that have left, moved, changed shape or name, or changed hands, as they stood THEN and as they stand now;
//   · `came`: the ids of the marks of now that weren't there then.
// A place is the same place, unchanged, when nothing `gone` is at that spot, and what `came` since isn't what names it. A World this clone
// doesn't hold, or holds no longer, can't tell, and the recorded words stay.
//
// ONLY WHAT THE PUBLIC MAY SEE is compared: both sides are handed in with every dungeon's inside already left out (world.mjs §
// currentPlacePrep), so a change inside one shows nowhere.

import { execFile } from "node:child_process";

/** A World's commit as a say records it, or null for anything else. */
export const worldCommit = (v) => (typeof v === "string" && /^[0-9a-f]{40}$/.test(v) ? v : null);
/** Worlds compared and kept per published World, the oldest asked for dropped first: a page is a few days, and a crawl through years keeps no more. */
export const CHANGES_KEPT = 64;
const AT_ONCE = 4;

/**
 * What the World published at a commit, read from the clone alone: `marks(commit)`, or null when git says it isn't there. A clone
 * made without every file would go and fetch a missing one, and a read never waits on the network: GIT_ALLOW_PROTOCOL names the only ways git may
 * fetch by, whatever the clone's configuration allows, and "none" is none of them.
 */
export const worldRecord = (repo) => ({
  marks: (commit) => new Promise((ok, fail) => {
    execFile("git", ["-C", repo, "show", `${commit}:WORLD/world-state.json`], { env: { ...process.env, GIT_ALLOW_PROTOCOL: "none" }, encoding: "utf8", timeout: 20_000, maxBuffer: 1 << 28, windowsHide: true }, (e, out) => {
      if (e) return e.code === 128 ? ok(null) : fail(e);
      try { ok(JSON.parse(out).marks); } catch (bad) { fail(bad); }
    });
  }),
});

/** What makes a mark the same place: where it is, its shape, its name, and whose it is. Its words, its stamps and its picture may change. */
const placeKey = (m, name) => JSON.stringify([m.at?.x, m.at?.y, m.extent?.w, m.extent?.h, m.points ?? null, name ?? null, m.by ?? null, m.declared_household ?? null]);

/** Then beside now: `then` and `now` are world.mjs § currentPlacePrep's public ground and names. PURE. */
export function groundChange(then, now) {
  const placed = (list) => list.filter((m) => m.at);
  const was = new Map(placed(then.ground).map((m) => [m.id, m])), gone = [], came = new Set();
  for (const m of placed(now.ground)) {
    const old = was.get(m.id);
    if (!old) { came.add(m.id); continue; }
    was.delete(m.id);
    if (placeKey(old, then.nameById.get(m.id)) !== placeKey(m, now.nameById.get(m.id))) gone.push(old, m);
  }
  return { gone: [...gone, ...was.values()], came };
}

/**
 * Is the place at `p` the same place, unchanged, as in the World `then` was compared from (§ groundChange, over the same `now`)? `within` is how
 * near a mark may stand and name a spot no mark holds; `ends(ground, p)` gives the ids of the marks that name `p` over a list of ground: the
 * innermost and the outermost that hold it, or the nearest. `frame` is the World's own edge, no place. PURE.
 * It counts on two things the published World has always kept: its marks stay in one order, and a mark keeps its kind.
 */
export function samePlace(then, { p, now, verbs, within, frame, ends }) {
  const holds = (m) => verbs.pointWithinMark(p, m), isNear = (m) => Math.hypot(m.at.x - p.x, m.at.y - p.y) <= within;
  const marks = now.ground.filter((m) => m.at && m.id !== frame), held = marks.filter(holds);
  const here = held.length ? held : marks.filter(isNear);   // what can name this spot: the marks that hold it, or on open ground those near it
  if (then.gone.some((m) => m.id !== frame && (holds(m) || (!held.length && isNear(m))))) return false;
  // nothing that stood here is gone, so what stood here then is what stands here now, less what came
  return JSON.stringify(ends(here.filter((m) => !then.came.has(m.id)), p)) === JSON.stringify(ends(here, p));
}

/**
 * What differs between a World, by its commit, and the one published now (`now`), made once and kept as long as that World is (world.mjs keys it on
 * the preparation). Null is a World this clone doesn't hold; a read that fails is thrown and not kept, so the next one asks again.
 */
export function placeHistory({ record, now, prepare }) {
  let running = 0;
  const waiting = [], changes = new Map();
  const turn = async (job) => {
    if (running >= AT_ONCE) await new Promise((go) => waiting.push(go));
    running += 1;
    try { return await job(); } finally { running -= 1; waiting.shift()?.(); }
  };
  return (commit) => {
    if (!changes.has(commit)) {
      if (changes.size >= CHANGES_KEPT) changes.delete(changes.keys().next().value);
      const change = turn(async () => { const marks = await record.marks(commit); return marks && groundChange(prepare(marks), now); });
      change.catch(() => changes.delete(commit));
      changes.set(commit, change);
    }
    return changes.get(commit);
  };
}
