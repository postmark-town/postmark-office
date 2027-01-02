// parcel-contest.mjs — TWO PARCELS CLAIMED ON THE SAME EMPTY GROUND BEFORE ONE SETTLEMENT (POS-1803).
//
// Darko, 2026-12-23: "8-11 yes", asked: when two households claim the same empty ground before one settlement, does the first
// claim stand? So the first stands and the later one is refused, as the handbook says, and a parcel MOVED onto the ground counts
// from its move, never from the day it was first laid. It ends what the clearing did until then, which was to hold both for a person
// (the census's Decision 2, 2026-08-28).
//
// WHEN A CLAIM CAME TO ITS GROUND (`arrivedAt`). A change of the words alone keeps its maker's place in the order; a change of the
// ground counts from that change. The door files a change as a new claim and sets the one it replaces aside, so the answer is read
// back through those, as long as each asked for the very same ground. A claim its maker took back ends it: whoever comes again comes
// again.
//
// ONE THAT CANNOT STAND FOR ANOTHER REASON HOLDS NO GROUND (POS-364, Darko, 2026-10-08, of a parcel over its limit): the later one
// stands. The reasons the clearing has given before this are its `outcomes`. Two it gives only after this are asked here, when there is
// a contest: whose house the claimant is of (`housed`), and whether a move can take along what stands on it (`stuckAmong`).
//
// WHO WINS AGREES WITH THE MOVES THAT REALLY HAPPEN. Whether one move can be made may hang on another parcel leaving, and whether that
// one leaves hangs on who wins: a first move that only works if its rival leaves can't stand, for its rival then stays. So the two
// questions are settled together (`settleContests`), each asked against the moves the other leaves.

import { OVERLAP } from "./overlap.mjs";
import { sameGround } from "./prospective-standing.mjs";
import { slugOf } from "./materialize.mjs";
import { REPLACED_CHECK } from "../../src/world2-claims.mjs";

const instant = (v) => (v instanceof Date ? v.getTime() : Date.parse(v));

/** When this claim's maker asked for this ground, unbroken since: an instant in ms. `before` is the maker's other claims on the same mark in this window, newest first. PURE. */
export function arrivedAt(claim, before = []) {
  let at = instant(claim.submitted_at);
  for (const b of before) {
    const replaced = b.status === "pending" || (b.status === "retracted" && b.refusal_check === REPLACED_CHECK);
    if (!replaced || !sameGround(b.geometry, claim.geometry)) break;
    at = Math.min(at, instant(b.submitted_at));
  }
  return at;
}

/**
 * The contests among these parcel claims, settled: `{ later: [{ id, slug, first, check }], stuck: [{ id, slug, stuck }] }`. `later`: the
 * ones that came onto ground a claim that stands had asked for first. `stuck`: the moves that can't be made in a window settled so,
 * with what holds each (carry-file.mjs § riderStuck's shape). Both empty when no two claims meet: then nothing is asked here.
 *
 * `claims` are the window's undecided parcel claims. `housed(claim)`: is its claimant of a house? `stuckAmong(claims)`: of these, if
 * exactly these lock, which can't make their move, as a Map from claim id to what holds it. Two that came at one instant are ordered by
 * their ids, so a rerun answers the same.
 *
 * IT ENDS. A claim that is stuck is set aside, one at a time, the latest first, until nobody is stuck: each round sets one more aside.
 * Then each one set aside is tried again, the earliest first, since what held it may have been set aside or have left after it: one that
 * can stand with nobody stuck comes back for good, and when a round brings nobody back it is done.
 */
export async function settleContests(q, { claims, windowId, housed = async () => true, stuckAmong = async () => new Map() }) {
  const none = { later: [], stuck: [] };
  const ids = claims.map((c) => String(c.id));
  if (ids.length < 2) return none;
  const { rows: pairs } = await q(
    `SELECT a.id::text AS a, b.id::text AS b FROM claims a JOIN claims b ON a.id < b.id
      WHERE a.id::text = ANY($1) AND b.id::text = ANY($1) AND a.bbox IS NOT NULL AND b.bbox IS NOT NULL AND ${OVERLAP}`, [ids]);
  if (!pairs.length) return none;
  const against = new Map();
  for (const { a, b } of pairs) for (const [x, y] of [[a, b], [b, a]]) against.set(x, (against.get(x) ?? new Set()).add(y));
  const queue = [];
  for (const c of claims) {
    if (!(await housed(c))) continue;   // the step that asks it refuses it, in its own words
    const { rows: before } = await q(
      `SELECT status, refusal_check, geometry, submitted_at FROM claims
        WHERE window_id = $1 AND slug = $2 AND claimant = $3 AND id <> $4 AND submitted_at <= $5 ORDER BY submitted_at DESC, id DESC`,
      [windowId, slugOf(c), c.claimant, c.id, c.submitted_at]);
    queue.push({ c, id: String(c.id), at: arrivedAt(c, before) });
  }
  queue.sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));

  const aside = new Map();   // id -> what holds it
  const settled = async (without) => {
    const stands = [], later = [];
    for (const { c, id } of queue) {
      if (without.has(id)) continue;
      const first = stands.find((s) => against.get(id)?.has(String(s.id)));
      if (first) later.push({ id: c.id, slug: slugOf(c), first: slugOf(first), check: `parcel-overlap: parcel "${slugOf(first)}", claimed there first in this same window` });
      else stands.push(c);
    }
    return { later, stuck: await stuckAmong(stands) };
  };
  let now = await settled(aside);
  while (now.stuck.size) {
    const { id } = queue.findLast((x) => now.stuck.has(x.id));
    aside.set(id, now.stuck.get(id));
    now = await settled(aside);
  }
  for (let back = true; back;) {
    back = false;
    for (const { id } of queue.filter((x) => aside.has(x.id))) {
      const without = new Map(aside); without.delete(id);
      const then = await settled(without);
      if (then.stuck.size) { if (then.stuck.has(id)) aside.set(id, then.stuck.get(id)); continue; }
      aside.delete(id); now = then; back = true;
    }
  }
  return { later: now.later, stuck: queue.filter((x) => aside.has(x.id)).map(({ c, id }) => ({ id: c.id, slug: slugOf(c), stuck: aside.get(id) })) };
}
