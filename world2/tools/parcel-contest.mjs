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
// stands. The reasons the clearing has given before this are its `outcomes`; those it gives only after it (`cannotStand`, the
// clearing's own questions) are asked here of a claim that is in a contest, and of no other. Nothing is decided for it here: the
// step that owns the reason refuses it in its own words.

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
 * The contests among these parcel claims, settled: `[{ id, slug, first, check }]`, one for each claim that came later onto ground a
 * claim that stands had asked for first. `claims` are the window's undecided parcel claims; `cannotStand(claim)` says whether a later
 * step will refuse it. Two that came at one instant are ordered by their ids, so a rerun answers the same.
 */
export async function laterClaims(q, { claims, windowId, cannotStand = async () => false }) {
  const ids = claims.map((c) => String(c.id));
  if (ids.length < 2) return [];
  const { rows: pairs } = await q(
    `SELECT a.id::text AS a, b.id::text AS b FROM claims a JOIN claims b ON a.id < b.id
      WHERE a.id::text = ANY($1) AND b.id::text = ANY($1) AND a.bbox IS NOT NULL AND b.bbox IS NOT NULL AND ${OVERLAP}`, [ids]);
  if (!pairs.length) return [];
  const against = new Map();
  for (const { a, b } of pairs) for (const [x, y] of [[a, b], [b, a]]) against.set(x, (against.get(x) ?? new Set()).add(y));
  const queue = [];
  for (const c of claims.filter((x) => against.has(String(x.id)))) {
    const { rows: before } = await q(
      `SELECT status, refusal_check, geometry, submitted_at FROM claims
        WHERE window_id = $1 AND slug = $2 AND claimant = $3 AND id <> $4 AND submitted_at <= $5 ORDER BY submitted_at DESC, id DESC`,
      [windowId, slugOf(c), c.claimant, c.id, c.submitted_at]);
    queue.push({ c, id: String(c.id), at: arrivedAt(c, before) });
  }
  queue.sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
  const stands = [], later = [];
  for (const { c, id } of queue) {
    const first = stands.find((s) => against.get(id).has(String(s.id)));
    if (first) later.push({ id: c.id, slug: slugOf(c), first: slugOf(first), check: `parcel-overlap: parcel "${slugOf(first)}", claimed there first in this same window` });
    else if (!(await cannotStand(c))) stands.push(c);
  }
  return later;
}
