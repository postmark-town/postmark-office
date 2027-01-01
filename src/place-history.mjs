// place-history.mjs — is this still the place it was? (POS-2146)
//
// A conversation that has gone quiet says whose place it was at, as a live one does (POS-1839), only when that is certain. The heading
// tells where the talk WAS, so it must never name a household that wasn't there then.
//
// THE RECORD THAT CAN TELL is the World's own: every settlement is a tag, `settlement/S<n>`, and the marks each one published are in it
// (WORLD/world-state.json: where a mark stood, its size, its outline, its name, the household it was declared for). A say's place words
// were read from the newest settlement tagged by then. So the World published when the last line was spoken is set beside the World
// published now, once for a settlement, and what differs is kept:
//   · `gone`: the marks of then that have left, moved, changed shape or name, or changed hands, as they stood THEN and as they stand now;
//   · `came`: the ids of the marks of now that weren't there then.
// A place is the same place, unchanged, when nothing `gone` is at that spot, and what `came` since isn't what names it. Anything the
// record can't tell (no such tag, an unreadable one, a talk before the first) is not certain, and the recorded words stay.
//
// ONLY WHAT THE PUBLIC MAY SEE is compared: both sides are handed in with every dungeon's inside already left out (world.mjs §
// currentPlacePrep), so a change inside one shows nowhere.

import { execFile } from "node:child_process";
import { SETTLEMENT_TAG } from "./settlements.mjs";

/**
 * WHICH WORLD A SAY'S WORDS CAME FROM isn't on record, only when it was spoken. A tag comes in with the clone's own fetch, every fifteen
 * minutes, and a fetch that fails or a tick that stands still leaves this office on the World before, for hours if need be (25 August 2026:
 * nearly four). So a say may hold the words of the settlement before as well, however long after the tag it was spoken, and both must agree.
 * Settlements closer together than this may have come in with one fetch: they count as one, and the World before them all is asked too.
 */
export const SERVED_LAG_MS = 30 * 60_000;
/** Settlements compared and kept per published World, the oldest asked for dropped first: a page is a few days, and a crawl through years keeps no more. */
export const CHANGES_KEPT = 64;
const AT_ONCE = 4;

const run = (repo, args) => new Promise((ok, fail) => {
  execFile("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 20_000, maxBuffer: 1 << 28, windowsHide: true }, (e, out) => (e ? fail(e) : ok(out)));
});

/** The World's own record of itself: `list()` is every settlement `{ n, at }` by the instant it was TAGGED (ms, oldest first), `marks(n)` what it published. */
export const settlementRecord = (repo) => ({
  async list() {
    const out = await run(repo, ["for-each-ref", "--format=%(refname:short) %(creatordate:unix)", "refs/tags/settlement/"]);
    return out.split("\n").map((l) => l.trim().split(" ")).filter(([tag, at]) => SETTLEMENT_TAG.test(tag) && Number(at) > 0)
      .map(([tag, at]) => ({ n: Number(SETTLEMENT_TAG.exec(tag)[1]), at: Number(at) * 1000 })).sort((a, b) => a.at - b.at || a.n - b.n);
  },
  async marks(n) { return JSON.parse(await run(repo, ["show", `settlement/S${n}:WORLD/world-state.json`])).marks; },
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
 * Is the place at `p` the same place, unchanged, as when the last line was spoken at `at` (ms)? `history` is `placeHistory`'s, over
 * the same `now`; `within` is how near a mark may stand and name a spot no mark holds; `ends(ground, p)` gives the ids of the marks that
 * name `p` over a list of ground: the innermost and the outermost that hold it, or the nearest. `frame` is the World's own edge, no place.
 * It counts on two things the published World has always kept: its marks stay in one order, and a mark keeps its kind.
 */
export async function samePlaceSince(history, { p, at, now, verbs, within, frame, ends }) {
  const [then, ...before] = await history.at(at);
  if (!then) return false;   // no World on record from then
  const holds = (m) => verbs.pointWithinMark(p, m), isNear = (m) => Math.hypot(m.at.x - p.x, m.at.y - p.y) <= within;
  const marks = now.ground.filter((m) => m.at && m.id !== frame), held = marks.filter(holds);
  const here = held.length ? held : marks.filter(isNear);   // what can name this spot: the marks that hold it, or on open ground those near it
  const named = (m) => m.id !== frame && (holds(m) || (!held.length && isNear(m)));
  if ([then, ...before].some((change) => change.gone.some(named))) return false;
  // nothing that stood here is gone, so what stood here then is what stands here now, less what came
  const today = ends(here, p), stood = (change) => { const s = here.filter((m) => !change.came.has(m.id)); return s.length === here.length ? today : ends(s, p); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), names = (ids) => ids.map((id) => now.nameById.get(id));
  // and in a World that may still have been served, other marks must not have given the spot these same words
  if (before.some((change) => !same(stood(change), today) && same(names(stood(change)), names(today)))) return false;
  return same(stood(then), today);
}

/**
 * The history of one published World, made once and kept as long as that World is (world.mjs keys it on the preparation). `at(ms)` gives
 * `[change, ...before]`: what differs between the World settled by that instant and `now`, then the same for each older World this office
 * may still have been serving (§ SERVED_LAG_MS). `[null]` is "no World on record from then"; a record that can't be read just now is thrown
 * and not kept, so the next read asks again.
 */
export function placeHistory({ record, now, prepare }) {
  let list = null, running = 0;
  const waiting = [], changes = new Map();
  const turn = async (job) => {
    if (running >= AT_ONCE) await new Promise((go) => waiting.push(go));
    running += 1;
    try { return await job(); } finally { running -= 1; waiting.shift()?.(); }
  };
  const changeOf = (n) => {
    if (!changes.has(n)) {
      if (changes.size >= CHANGES_KEPT) changes.delete(changes.keys().next().value);
      const change = turn(async () => groundChange(prepare(await record.marks(n)), now));
      change.catch(() => changes.delete(n));
      changes.set(n, change);
    }
    return changes.get(n);
  };
  return {
    async at(ms) {
      try { list = await (list ??= record.list()); } catch (e) { list = null; throw e; }
      let i = list.length - 1;
      while (i >= 0 && list[i].at > ms) i -= 1;
      if (i < 0) return [null];   // before the first settlement on record, or no time to go by
      const since = (k) => list[i].at - list[k].at;
      let j = Math.max(0, i - 1);
      while (j > 0 && since(j) < SERVED_LAG_MS) j -= 1;
      if (since(j) < SERVED_LAG_MS && ms - list[i].at < SERVED_LAG_MS) return [null];   // what was served before the first is on no record
      return Promise.all(list.slice(j, i + 1).reverse().map(({ n }) => changeOf(n)));
    },
  };
}
