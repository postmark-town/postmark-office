// ground-welcome.mjs — A GROUND'S WELCOME, WHERE IT COMES FROM (POS-1316; WLD-268, Darko 2026-12-01)
//
// "welcoming set-down confers no ownership; welcoming set-down confers sovereignty." The World's standing walk reads one thing off the
// nearest sovereign ground: whether its `consent` map says `welcomed` for the mark (world tools/mark-standing.mjs § groundVerdict).
// Until this file nothing in the office wrote that line from a spoken word: world-settlement.mjs § withHolderWords projected only
// opposition, so a ground holder's welcomed was a stance row no verdict ever read. This is the one place that says WHEN a ground
// welcomes a thing, from two sources, and every consumer asks it (the settlement's fold, sealed and live; the store's standing walk):
//
//   1. A SPOKEN WORD. The ground holder's household's standing welcomed on the mark's current version, naming the ground it was
//      spoken on (`payload.on_your_ground`). Latest wins, one word per household, an amendment of the mark reopens it. A spoken
//      neutral or opposed is the household's word too, and it ends whatever welcome stood before it.
//   2. A TRANSFER'S SEED (ownership.mjs § THE TRANSFER'S WELCOME). A thing whose ownership passed to another household while it
//      stood where it was set down is welcomed by the GIVING household's ground, with no second word, at zero stamps. The seed is
//      read against the ground the thing stands on in the world being read, so a transfer on a third household's ground, on the
//      commons, or in hand (no seed at all) confers nothing, and a nearer foreign ground is never overridden by a welcome on an
//      outer parcel of the giver's.
//
// A LATER WORD OVERRIDES THE SEED, an earlier one does not: a word the giving household spoke before the transfer is not a word
// about it. The seed lasts only on the version of the mark that stood at the transfer (an amendment reopens it, as it reopens every
// word) and ends with any later hold act on the thing (ownership.mjs). The giver's household is never the maker by default: the
// maker's authority (amend, withdraw) is untouched, and the ground holder's word is read by the household that holds the ground.
//
// PURE. Households and versions are handed in.

import { foldOwners, transferSeeds } from "./ownership.mjs";
import { versionAt } from "./town-stance.mjs";
import { createHash } from "node:crypto";

const asMs = (t) => (t instanceof Date ? t.getTime() : t == null ? NaN : Date.parse(String(t)));

/**
 * Is this standing word a GROUND word: a resident's welcomed or neutral about a mark standing on their ground? The owner's answer
 * to a take or set-down (`answers`) is the owner's, never a ground's, and the town's seat is its own (`as: "town"`: its welcomed is
 * adoption, reserved).
 */
export const isGroundWord = (w) => !!w && !w.answers && !w.as && (w.stance === "welcomed" || w.stance === "neutral");

/** Is the word later than the seed? By the instant when both read, else by their order in the record. */
function laterThan(word, seed) {
  const a = asMs(word.at), b = asMs(seed.at);
  if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a > b;
  return Number(word.seq ?? 0) > Number(seed.word ?? 0);
}

/** Did the seed's version stand still? Unknown on either side cannot be proved reopened, so it stands (as town-stance.mjs § onCurrentVersion). */
function seedStands(seed, thing, versions) {
  if (!versions) return true;
  const entry = versions.get?.(thing);
  const current = entry?.current?.id ?? null;
  if (current == null) return true;
  const spoken = versionAt(entry, seed.at);
  return spoken == null || spoken === current;
}

/**
 * The welcomes a read has:
 *   words        the standing words (world-stance.mjs § standingStances, current versions only), each `{ on, by, stance, at, seq, ground?, answers? }`
 *   ownerEvents  the ownership fold's events (ownership.mjs § ownershipEvents), the record's hold acts and owner words in order
 *   houseOf      handle → household key, sync (the same function the fold of this read uses)
 *   versions     the marks' versions (town-stance.mjs § readVersions), or null
 *
 * → `{ welcomed(thing, holderHouse, groundId), seeds, spoken, key }`. `welcomed` answers for one ground holder's household and the
 * ground the walk stopped at. `key` is a short hash of everything the answer reads, for the caches that hold a World under its words.
 */
export function groundWelcomes({ words = [], ownerEvents = [], houseOf = (h) => h, versions = null } = {}) {
  const spoken = new Map();   // thing → Map(household → the household's latest ground word)
  for (const w of words) {
    if (!isGroundWord(w) || !w.on || !w.by) continue;
    const hh = houseOf(String(w.by));
    if (!spoken.has(w.on)) spoken.set(w.on, new Map());
    const held = spoken.get(w.on);
    const prior = held.get(hh);
    if (!prior || laterThan(w, { at: prior.at, word: prior.seq })) held.set(hh, w);
  }
  const seeds = new Map();    // thing → the seed, on the version that stood at the transfer, with the giving household
  for (const [thing, seed] of transferSeeds(foldOwners(ownerEvents, { houseOf })))
    if (seedStands(seed, thing, versions)) seeds.set(thing, { ...seed, house: houseOf(String(seed.from)) });

  function welcomed(thing, holderHouse, groundId = null) {
    if (thing == null || holderHouse == null) return false;
    const word = spoken.get(thing)?.get(holderHouse) ?? null;
    const seed = seeds.get(thing) ?? null;
    const seedLive = !!seed && seed.house === holderHouse;
    if (word && !(seedLive && !laterThan(word, seed))) {
      // the household's own word decides: a welcomed on the ground it was spoken on, nothing otherwise
      return word.stance === "welcomed" && (!Array.isArray(word.ground) || !word.ground.length || groundId == null || word.ground.includes(groundId));
    }
    return seedLive;
  }

  const key = createHash("sha256").update(JSON.stringify([
    [...spoken].map(([thing, byHouse]) => [thing, [...byHouse].map(([hh, w]) => [hh, w.stance, w.seq ?? null, w.ground ?? null]).sort()]).sort(),
    [...seeds].map(([thing, s]) => [thing, s.house, s.word, s.drop]).sort(),
  ])).digest("hex").slice(0, 16);
  return { welcomed, seeds, spoken, key, empty: spoken.size === 0 && seeds.size === 0 };
}

/**
 * THE CACHE IDENTITY OF A READ'S WELCOMES, before any household is known: a short hash of the ground words and of every hold act and
 * owner word on a thing that was ever given by a welcomed word, with the versions of those things. "" when there is nothing to hash, so
 * a World with no welcomes keeps the key it always had (world-settlement.mjs § vetoKey). PURE.
 */
export function welcomeInputsKey({ words = [], ownerEvents = [], versions = null } = {}) {
  const gave = new Set(ownerEvents.filter((e) => e.kind === "word" && e.stance === "welcomed").map((e) => e.thing));
  const ground = words.filter(isGroundWord).filter((w) => w.stance === "welcomed" || gave.has(w.on))
    .map((w) => [w.on, w.by, w.stance, w.seq ?? null, w.ground ?? null]).sort();
  if (!gave.size && !ground.length) return "";
  const events = ownerEvents.filter((e) => gave.has(e.thing)).map((e) => [e.thing, e.seq, e.kind, e.actor, e.action ?? e.stance, e.payload?.holder ?? null]);
  const ids = [...new Set([...gave, ...ground.map((g) => g[0])])].sort().map((t) => [t, versions?.get?.(t)?.current?.id ?? null]);
  return createHash("sha256").update(JSON.stringify([ground, events, ids])).digest("hex").slice(0, 16);
}

/**
 * THE ENGINE'S INPUT: the consent lines that say what this read's welcomes are, as the standing walk reads them. PURE.
 * `base` is the settlement's cleared fold (its published marks carry the walk's own answers: `parent`, `placementParent`, `sovereign`,
 * `declared_household`). For each mark a welcome could apply to, the nearest sovereign ground is found the way the walk finds it, and
 * when that ground's household welcomes the mark, the line goes on THAT ground: not on every parcel of the house, and never on an
 * outer parcel when a nearer ground answers.
 * → `Map(groundId → { [thing]: "welcomed" })`.
 */
export function consentLines(welcomes, base) {
  const out = new Map();
  if (!welcomes || welcomes.empty) return out;
  const byId = new Map((base?.marks ?? []).map((m) => [m.id, m]));
  const things = new Set([...welcomes.seeds.keys(), ...welcomes.spoken.keys()]);
  for (const thing of [...things].sort()) {
    const mark = byId.get(thing);
    if (!mark) continue;
    let ground = null, m = mark;
    for (let hops = 0; m && hops < 32; hops++) {
      if (m.kind === "parcel" || m.sovereign) { ground = m; break; }
      const up = m.parent ?? m.placementParent ?? null;
      m = up ? byId.get(up) : null;
    }
    if (!ground || ground.id === thing) continue;
    const holder = ground.declared_household ?? ground.household ?? ground.by ?? null;
    if (holder == null || holder === (mark.declared_household ?? mark.household ?? mark.by)) continue;   // the house's own mark is home already
    if (!welcomes.welcomed(thing, holder, ground.id)) {
      // NEUTRAL IS THE ENTRY'S ABSENCE, never the literal word (the World's consent map holds welcomed | opposed only; WLD-268's fixture): the
      // holder's standing neutral drops a welcome the ground's map carried, and is written as `null`, which withWelcomes removes
      if (welcomes.spoken.get(thing)?.get(holder)?.stance === "neutral") {
        if (!out.has(ground.id)) out.set(ground.id, {});
        out.get(ground.id)[thing] = null;
      }
      continue;
    }
    if (!out.has(ground.id)) out.set(ground.id, {});
    out.get(ground.id)[thing] = "welcomed";
  }
  return out;
}

/** The marks handed to the fold, with each ground's welcome lines written onto its consent map (copied, never edited). PURE. */
export function withWelcomes(marks, lines) {
  if (!lines?.size) return marks;
  return marks.map((m) => {
    const add = lines.get(m?.id);
    if (!add) return m;
    const prior = m.consent && typeof m.consent === "object" && !Array.isArray(m.consent) ? m.consent : {};
    // a word already on the ground's own map for the thing is the holder's own line: an opposed stays opposed
    const kept = Object.fromEntries(Object.entries(add).filter(([thing]) => prior[thing] !== "opposed"));
    const next = { ...prior };
    for (const [thing, word] of Object.entries(kept)) { if (word === null) delete next[thing]; else next[thing] = word; }   // null: neutral, the entry's absence
    return { ...m, consent: next };
  });
}
