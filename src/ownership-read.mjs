// ownership-read.mjs — WHOSE A THING IS NOW: THE ONE WAY TO ASK (POS-1783).
//
// POS-1783/every-door-that-means-the-owner-in-one-pass (Darko, 2026-12-22): "One shared way to ask whose a thing is now,
// every door that means the owner uses it, and a test that fails when a new one asks for the maker instead. What stays the
// maker's by the law (words, amending, withdrawing) is not touched."
//
// LOGOS/classes.md § Maker and owner; the three words: "The maker of a thing is fixed forever. Its OWNER is the one with the
// say, and starts as the maker." A take moves the holding, never the ownership.
//
// THE RULE IS ownership.mjs's, PURE, and stays there (the fold, `ownershipOf`, `ownerIn`, `ownerOfMark`). This file is only
// the ACQUISITION: reading the owners off the office's one kept hold record (world-kinds.mjs § holdRecordNow), and saying
// plainly when it could not. Every door that used to open the keeper itself and fold its own answer asks here instead:
//
//   world-hold.mjs   § ownerAndHouses    the set-down judged on the owner's ground, and the closed holder: unread, the act waits (a 503, POS-1977)
//   world-stance.mjs § ownershipFor      the owner's word: `{ owner, outing }` or `{ unreadable }`, as before
//   world-stance.mjs § ownerHouseLookup  ground judgment: null for a maker-owned or unread record, as before
//   world-units.mjs  § liveUnitDeps      `ownerOf`, the closed holder's reader, asks ownerAndHouses: throws when unread (the door 503s)
//   world-kinds.mjs  § titleNow          a different question (does this take pass title?); it shares the snapshot only, and waits when unread
//   world.mjs        sight, the lens's line, search's `owner` and the portfolio's `owned` shelf
//
// EACH CALLER KEEPS ITS OWN FAILURE CONTRACT. "Unread" is never "no transfer": this file answers `{ unreadable }` and the
// caller decides whether that is a refusal, a disclosure or a null. A door about to act asks with `decides`, and waits (POS-1977).
//
// BULK CALLERS hand an already-read snapshot (`owners`, the fold's Map), so a read over many marks opens the keeper once.

import { makerOf, ownerIn } from "./ownership.mjs";

/** What a read says when this office keeps no hold record (the words ownershipFor has always said). */
export const OWNERS_NOT_KEPT = "the holding record is not kept by this office";
/** What a read says when the kept record threw. Fixed words, never the error's own text (error-text-census, POS-657): the
 *  error rides along as `cause`, for a door that words it (world-stance § ownershipFor's plainReason) or rethrows it. */
export const OWNERS_UNREAD = "the holding record could not be read";

/**
 * THE OWNERS, NOW: `{ owners }` (the fold's `Map(thing → { owner, outing, putIn, seed })`) or `{ unreadable, cause? }`.
 * Never throws. `owners` hands in a snapshot already read (returned as it is); `record()` stands in for the kept record
 * (a falsifier's, or a caller's own seam); `requireStore` answers unread without opening the keeper when this office
 * reads no store (world2-acts.mjs § world2Enabled), the guard heldView and ownerHouseLookup keep. `waits` and `decides` are
 * holdRecordNow's (POS-1977): a reader that needs the owner waits while it is asked again; a door that acts on it takes no older
 * read, and `houses` is the household map the owners were folded by.
 */
export async function ownersSnapshot({ owners = undefined, record = null, requireStore = false, waits = false, decides = false } = {}) {
  if (owners instanceof Map) return { owners };
  try {
    if (requireStore && !record && !(await import("./world2-acts.mjs")).world2Enabled()) return { unreadable: OWNERS_NOT_KEPT };
    const rec = record ? await record() : await (await import("./world-kinds.mjs")).holdRecordNow({ owners: waits, decides });
    if (!(rec?.owners instanceof Map)) return { unreadable: rec?.owners === null ? OWNERS_UNREAD : OWNERS_NOT_KEPT };
    return { owners: rec.owners, ...(rec.houses ? { houses: rec.houses } : {}) };
  } catch (e) {
    return { unreadable: OWNERS_UNREAD, cause: e };
  }
}

/**
 * THE HOUSEHOLD KEY THE OWNER FOLD IS FOLDED BY (POS-1783): one resolver for every fold of the one rule, so the office's kept
 * record (world-kinds.mjs § keeper) and a store twin's own fold (held-view.mjs § heldViewFrom) can never judge "the owner's
 * house" two ways. The registry's household key (households.mjs § householdLookupOf: the registry and its pins, every
 * spelling of a house resolved to one), and `solo:<handle>` for a handle it does not name; `look` is the map itself. Null when it is
 * unread (§ housesOf): the fold's reader then says the owners are unread (POS-1977).
 * `via` is a store client to read the registry from (the twin's own pool); without it, the office's own registry.
 */
export async function ownerHouseKeys({ via = null } = {}) {
  let look = null;
  try {
    if (via) {
      look = await housesOf(await (await import("./registry-store.mjs")).registryRowsVia(via));
    } else {
      look = await (await import("./world-kinds.mjs")).housesNow();
    }
  } catch { look = null; }
  return look && Object.assign((h) => look(h)?.key ?? `solo:${h}`, { look });
}

/** The household map in one registry read, with its rows' print, or null when it is unread: no answer, or not one house in it though the town's roll has names. */
export async function housesOf(rows) {
  if (!rows || (!rows.households.length && (rows.pins.length || Object.keys(rows.meta).length))) return null;
  const [{ registryFromRows, pinsFromRows }, { householdLookupOf }, { housesPrint }] = await Promise.all([import("./registry-rows.mjs"), import("./households.mjs"), import("./registry-store.mjs")]);
  return Object.assign(householdLookupOf(registryFromRows(rows), pinsFromRows(rows)), { print: await housesPrint(rows) });
}

/**
 * ONE THING, NOW: `{ thing, maker, owner, outing, recorded, given }` from the fold, or `{ thing, maker, unreadable, cause? }`.
 * Never throws. `maker` is always the id's (fixed forever); `owner` is the fold's (the maker when the record holds no act on
 * the thing: `recorded: false`); `given` is whether the owner is not the maker.
 */
export async function ownerLookup(thing, opts = {}) {
  const id = String(thing);
  const snap = await ownersSnapshot(opts);
  if (snap.unreadable != null) return { thing: id, maker: makerOf(id), unreadable: snap.unreadable, ...(snap.cause ? { cause: snap.cause } : {}) };
  return { ...ownerIn(snap.owners, id), ...(opts.decides ? { householdOf: snap.houses?.look } : {}) }; // a door's: the map it was folded by, beside it
}
