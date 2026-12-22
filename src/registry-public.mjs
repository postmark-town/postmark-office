// registry-public.mjs — the household registry as a PUBLIC read may show it (POS-394, POS-726).
//
// RULED (Darko, 2026-10-05): household and resident pages print the household's
// display name, NEVER the private human name. Wright, 2026-10-12, on the same
// issue: the office's public /households, and any public read that carries a
// registry row, omit `human` first.
//
// RULED (Darko's picker answer, POS-845, 2026-11-03 05:53Z): the public line is a
// "Named list". Wright's hand-back on POS-726: only fields named public are
// sent; a new field is private until named. So since POS-726 this file is an
// ALLOWLIST: every level of the public answer carries the keys named below and
// nothing else, where until then it copied everything except `human`.
//
// So a registry row has two faces. The PRIVATE one is the store's: `human` stays
// in the rows, the fold (`registryFromRows`), the private render
// (`renderRegistry`, the round trip), the ceremonies that write it and the
// deriver that resolves a house by it. This file is the PUBLIC one. GET
// /households uses it (src/households-read.mjs), and so does the drain that
// prints the town's files (`renderPublicRegistry`): the printout in the town
// repo is public, so it is cut the same way.
//
// ── THE NAMED LIST, AND WHY IT IS WRITTEN OUT HERE ──────────────────────────
//
// Each level is cut to the keys named for it, in the record's own order. A key
// that is not named does not ride, whatever it holds and however it reached the
// record. The lists are spelled out by hand on purpose: registry-rows.mjs's
// HOUSEHOLD_KEYS, PIN_KEYS and nested templates are the FILE'S GRAMMAR, what the
// store can hold and the private render must print. Grammar is not permission.
// A column added there for a private fact must not turn public by itself, so
// nothing below is derived from those templates; a field joins the public
// answer when someone names it here.
//
// WHAT A NAMED FIELD MAY HOLD. Naming a key is not naming whatever is put under
// it: the fold hands a named column's value over as it arrived
// (registry-rows.mjs § registryFromRows, § pinsFromRows). So every named field
// carries a single value (a string, number, boolean or null), or a list of
// them where the column is a list (`residents`, `formerly`), or its declared
// shape below. Anything else under a named key has no named shape, so the
// field is left out. Today's columns (text, text[], bigint, boolean: 019 and
// its successors) only ever hold those.
//
// THE JSONB COLUMNS. `accounts`, `home_images`, `likeness` and `invited_by` are
// jsonb, which accepts any shape, and the private render keeps a key their
// template does not name (registry-rows.mjs § orderNested) rather than lose it.
// So here each is cut to its declared shape, and what does not fit it is left
// out (POS-726's FIX round, 2026-11-03):
//   - `accounts` is a list of account objects (019). Each object, in the list's
//     own order, is cut to `login` and `id`; an element that is not an object
//     is no account, and a value that is not a list carries none.
//   - `home_images` is what its one writer writes (registry-store.mjs §
//     setHomeImage: a resident's handle -> URL text, on the house that holds
//     that resident) and its reader reads (registry-rows.mjs § homePictureIn).
//     So a handle rides only while it is one of THIS house's `residents`, and
//     only with a non-empty string: a picture left behind when its resident
//     moved house reads as none there and is not shown here, and a number,
//     boolean, null, list or object under a handle is no URL. The URL itself is
//     not judged here; the writer and every door that draws it judge it. A map
//     left with no picture is no key, as the fold renders an empty one
//     (registry-rows.mjs § EMPTY_MAP_KEYS).
//   - `likeness` and `invited_by` are cut as before: an object to its named
//     keys, each holding a single value (a list is walked, and a single value
//     passes as it is).
//   - `human_profile` (101, POS-721) is NAMED public: the town name, short line
//     and pronouns the household's human chose to show (Wright, settled
//     2026-11-06: "the public reads show them"). It is what its one writer
//     writes (src/human-profile.mjs): an object of those three keys, each a
//     non-empty string. So an object rides cut to them, each only while it holds
//     text; anything else under the key is no profile, and a profile left with
//     nothing is no key. It never carries the private name, which is its own
//     column (`human`, above) and is on no list here.
//   - the donors' tree (107, CORE-342): its three columns (`tree_design`,
//     `tree_public`, `tree_asked_at`) are on NO list, so all three are private.
//     What the public answer carries is ONE derived key, `tree`: the design's id,
//     present only while the household has switched its tree on (`tree_public`
//     true) and the design is an id's own spelling. Off, there is no key at all,
//     so a reader cannot tell a household with no tree from one whose tree is
//     off. The months, stage and rings are never printed (they are folded from
//     the ledger at a read, src/household-tree.mjs); GET /households adds them
//     for switched-on houses only (src/households-read.mjs).
// A pin is cut to its named keys, each holding a single value.
//
// A HOUSE OR A PIN THAT IS NOT AN OBJECT has no named shape, so nothing of it
// rides: it reads as null. The fold only ever builds objects, so this changes
// no printed byte; it keeps these functions from passing a list or a value
// through whole.
//
// It copies; it never mutates. The objects handed in are the private record's
// (a caller may hold them, a memo may share them), so a projection that deleted
// a key in place would take it out of the PRIVATE answer too.

import { officialUse, PUBLIC_OFFICIAL_KEYS } from "./household-likeness-state.mjs";

/** The one key POS-394 named private. Since POS-726 the cut is the named list below, so a key on neither list is private too. */
export const PRIVATE_HOUSE_KEYS = Object.freeze(["human"]);

const PUBLIC_REGISTRY_KEYS = Object.freeze(["schema_version", "note", "households"]);
const PUBLIC_HOUSE_KEYS = Object.freeze([
  "name", "accounts", "residents", "since", "member_of", "declared_by", "formerly",
  "provisional", "home_images", "likeness", "invited_by", "hearth", "human_profile",
]);
// CORE-342: a design id's own spelling (household-tree.mjs § TREE_ID, migration 107's CHECK), restated here so this file imports no writer
const TREE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PUBLIC_PIN_KEYS = Object.freeze(["login", "id", "pinned", "renamed", "note", "retired", "renamed_to"]);
const PUBLIC_ACCOUNT_KEYS = Object.freeze(["login", "id"]);
const PUBLIC_LIKENESS_KEYS = Object.freeze(["answer", "at", "by", "gh_id", "words"]);
// `backfill` (POS-947): a credit named after joining says so in public, and the town's judge reads it (its pay clock and cap differ)
const PUBLIC_INVITED_BY_KEYS = Object.freeze(["by", "named", "at", "backfill"]);
// POS-721: the household's human's own words, each a string; spelled out by hand like every list here
const PUBLIC_HUMAN_PROFILE_KEYS = Object.freeze(["town_name", "short_line", "pronouns"]);

// The named house keys that are jsonb and cut by `cut`, and which of an object's keys may ride in each.
// `accounts` and `home_images` have shapes of their own (`publicAccounts`, `publicHomeImages`).
const JSONB_SHAPES = Object.freeze({
  likeness: (k) => PUBLIC_LIKENESS_KEYS.includes(k),
  invited_by: (k) => PUBLIC_INVITED_BY_KEYS.includes(k),
});
const ACCOUNT_ADMITS = (k) => PUBLIC_ACCOUNT_KEYS.includes(k);
const PIN_ADMITS = (k) => PUBLIC_PIN_KEYS.includes(k);

/** A single value: nothing with keys of its own. */
const isLeaf = (v) => v === null || typeof v !== "object";
/** A single value, or a list of them (a text[] column). */
const isLeaves = (v) => isLeaf(v) || (Array.isArray(v) && v.every(isLeaf));
/** An object with keys of its own: not a single value, not a list. */
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A value cut to its declared shape: arrays walked, each object to its admitted keys holding single values. */
const cut = (v, admits) => {
  if (Array.isArray(v)) return v.map((x) => cut(x, admits));
  if (isLeaf(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (admits(k) && isLeaf(x)) out[k] = x;
  return out;
};

/** `accounts`, a list: its objects in order, each cut to `login` and `id`; anything else in it is no account. */
const publicAccounts = (list) => list.filter(isRecord).map((a) => cut(a, ACCOUNT_ADMITS));

/** `home_images`: each of THIS house's residents' handles with its URL text, in order; undefined when none is left. */
const publicHomeImages = (v, residents) => {
  if (!isRecord(v)) return undefined;
  const members = Array.isArray(residents) ? residents : [];
  const out = {};
  for (const [handle, url] of Object.entries(v)) if (members.includes(handle) && typeof url === "string" && url) out[handle] = url;
  return Object.keys(out).length ? out : undefined;
};

/** `human_profile`: its named keys holding non-empty text, in the record's order; undefined when none is left or it is no object. */
const publicHumanProfile = (v) => {
  if (!isRecord(v)) return undefined;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (PUBLIC_HUMAN_PROFILE_KEYS.includes(k) && typeof x === "string" && x) out[k] = x;
  return Object.keys(out).length ? out : undefined;
};

/**
 * One house row, cut to its named keys; key order kept. A house that is not an object reads as null.
 *
 * `likeness_state` (092, POS-726 slice B) is NOT named, so the request, the history and who clicked are private. What
 * the public answer carries of it is ONE derived key, `likeness_official`: the current official pointer ({ version, proof, since, depicts }),
 * present only while the household's answer is yes and the pointer is well formed (src/household-likeness-state.mjs § officialUse); nothing of a request is copied into it. Naming a projection is not naming
 * its source: the column stays private, and a no or no answer takes the key away without touching the stored pointer.
 */
export function publicHouse(rec) {
  if (!isRecord(rec)) return null;
  const out = {};
  for (const [k, v] of Object.entries(rec)) {
    if (!PUBLIC_HOUSE_KEYS.includes(k)) continue;
    if (k === "accounts") { if (Array.isArray(v)) out[k] = publicAccounts(v); }
    else if (k === "home_images") { const pictures = publicHomeImages(v, rec.residents); if (pictures) out[k] = pictures; }
    else if (k === "human_profile") { const profile = publicHumanProfile(v); if (profile) out[k] = profile; }
    else if (Object.hasOwn(JSONB_SHAPES, k)) out[k] = cut(v, JSONB_SHAPES[k]);
    else if (isLeaves(v)) out[k] = v;
  }
  const official = officialUse(rec);
  if (official) out.likeness_official = Object.fromEntries(PUBLIC_OFFICIAL_KEYS.filter((k) => Object.hasOwn(official, k)).map((k) => [k, official[k]]));   // officialUse already holds it to its shape; `depicts` is a list of handles
  // CORE-342: the donors' tree, only once the household switched it on, and then only which design (never when it asked)
  if (rec.tree_public === true && typeof rec.tree_design === "string" && TREE_ID.test(rec.tree_design)) out.tree = rec.tree_design;
  return out;
}

/** `{ ...meta, households: { slug: rec } }` -> the named meta and every house public. A new object. */
export function publicRegistry(registry) {
  if (registry === null || typeof registry !== "object") return registry;
  const out = {};
  for (const [k, v] of Object.entries(registry)) {
    if (!PUBLIC_REGISTRY_KEYS.includes(k)) continue;
    if (k !== "households") { if (isLeaf(v)) out[k] = v; continue; }
    const houses = {};
    for (const [slug, rec] of Object.entries(v ?? {})) houses[slug] = publicHouse(rec);
    out[k] = houses;
  }
  return out;
}

/** `{ handle: pin }` -> the same handles, each pin cut to its named keys holding single values (null when it is not an object). A new object. */
export function publicPins(pins) {
  if (pins === null || typeof pins !== "object") return pins;
  const out = {};
  for (const [handle, pin] of Object.entries(pins)) out[handle] = isRecord(pin) ? cut(pin, PIN_ADMITS) : null;
  return out;
}
