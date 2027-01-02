// maker-and-owner.test.mjs — A CLOSE LOOK NAMES WHOSE A THING IS NOW, BESIDE WHO MADE IT, AND ITS OWNER FINDS IT AMONG THEIR OWN (POS-2239).
//
//   node --test test/maker-and-owner.test.mjs
//
// The 1 January walk (three invented households, for Wright): "The close look never says whose a thing is now. It says
// `household: walk-ada` for the lamp to everybody, B too, and names no owner. … B's own list of marks doesn't show the lamp either;
// A's does." The words are CORE-351's (World #563): the maker stays the look's `household`, the second fact is "owned by", absent
// when the maker keeps the thing; a thing received stands beside what was made, and the maker keeps the maker's row and editing.
//
// The rig is find-names-the-owner's (a throwaway world, a real Postgres with the whole schema, the hold lane's own writer for the
// take and the give, the real hold door for the set-down), with a fourth thing its maker keeps. The doors are the real ones:
// `worldInvestigate` (GET /world/investigate, MCP world_investigate and the apex's mark focus all answer through it),
// `worldMyMarks` (GET /world/my-marks) and the twin's `world2MyMarks`.
//
//   GIVEN    cy made it, gave it to dee, dee set it down at home: the record's act names dee, no settlement between
//   LENT     dee took cy's and has it in hand: held by dee, still cy's (a take moves the holding, never the ownership)
//   PRINTED  the last printout says `owned_by: sbx-dee`, and the record holds no act on it
//   KEPT     cy made it and keeps it
//
// THE CONTROL (run, then restored): `...owned` dropped from worldInvestigate's answer → THE CLOSE LOOK reds on the given stool, which
// reads as its maker's alone to all three readers; `received` left empty in worldMyMarks → THE OWNER'S LIST reds: dee does not find
// the stool among their own.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { NO_WORLD, NO_TOWN, worldClone, townClone } from "./fixture-paths.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { markRecord } from "../src/mark-record.mjs";
import { twinFindings } from "../world2/tools/falsifier-twins-equality.mjs";

const WORLD = worldClone(), TOWN = townClone();
const store = await startStore({ db: "maker_and_owner" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || (!TOWN && NO_TOWN) || false);
const WIN = 300;
const repo = mkdtempSync(join(tmpdir(), "maker-owner-world-"));
const put = (p, content) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const FLAGS = ["WORLD2_PG", "WORLD2_PG_URL", "WORLD2_CANDLE", "W2_PEN", "W2_GUARDS", "WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "TOWN_CLONE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));

const CY = "sbx-cy", DEE = "sbx-dee";
const STANDS = { [CY]: { x: 1010, y: 10 }, [DEE]: { x: 2000, y: 10 } };
const P = { w: 25, h: 25 }, T = { w: 1, h: 1 };
const GIVEN = `${CY}/a-lamp-given`, LENT = `${CY}/a-lamp-lent`, PRINTED = `${CY}/a-lamp-long-given`, KEPT = `${CY}/a-lamp-kept`;
const AT = { [GIVEN]: { x: 1040, y: 10 }, [LENT]: { x: 1042, y: 10 }, [PRINTED]: { x: 1044, y: 10 }, [KEPT]: { x: 1046, y: 10 } };
// THE STORE'S CARRIAGE (Rivet, R1): two more lamps cy made and the store says dee owns (`owned_by`), both locked at the window the
// newest settlement closed (the boundary: not "not yet carried"), and neither on the printed world, because that settlement held one
// for want of its filing and printed without the other's change (its receipt, below). 1.0 reads the printed world and never sees them.
const HELD = `${CY}/a-lamp-held-for-its-file`, LEFT = `${CY}/a-lamp-left-out`;
const STORE_ONLY = { [HELD]: { x: 1048, y: 10 }, [LEFT]: { x: 1050, y: 10 } };

let pool, callHoldTool, writeThingHolding, appendActFlipped, currentCrossing, worldInvestigate, worldMyMarks, world2MyMarks;
if (!skip) {
  mkdirSync(join(repo, "tools"), { recursive: true });
  for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
  put("tools/where-is.mjs", `
export const NOWHERE = Object.freeze({ x: null, y: null, placed: false, source: null, mark_id: null });
export const QUAY_MARK_ID = "the-town/the-quay";
const STANDS = ${JSON.stringify(STANDS)};
export function homeOf(handle) { const h = STANDS[handle]; return h ? { ...h, mark_id: handle + "/home", placed: true, source: "home", parcel: null } : NOWHERE; }
export function whereIs(handle) { const h = homeOf(handle); return h.placed ? { ...h, position: null } : NOWHERE; }
export function publicResidents() { return []; }
export function porchOf() { return null; }
export function householdOf() { return null; }
export function parcelsFor() { return []; }
export function parcelFor() { return null; }
export function sourceLabel() { return "home"; }
`);
  const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
  // `household` as the fold writes it on every mark (marks-fold.mjs: `rec.household = by`), which the engine's look names
  const parcels = Object.entries(STANDS).map(([h, at]) => ({ id: `${h}/home`, by: h, household: h, slug: "home", kind: "parcel", at, extent: P }));
  const things = Object.entries(AT).map(([id, at]) => ({ id, by: CY, household: CY, slug: id.split("/")[1], kind: "sited", at, extent: T,
    ...(id === PRINTED ? { owned_by: DEE } : {}) }));
  put("WORLD/marks/let-there-be-light/mark.md", markRecord(root, "Synthetic world frame."));
  for (const m of [...parcels, ...things]) put(`WORLD/marks/${m.id}/mark.md`, markRecord(m, `${m.slug}.`));
  put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks: [root, ...parcels, ...things] }));
  copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "add", "-A", "WORLD", "tools"]);
  execFileSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "synthetic canon"]);
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api") });
  Object.assign(process.env, { WORLD_CLONE: repo, WORLD_SINGLE_LOG: "1", WORLD_POOL: "0", WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"),
    WORLD2_CANDLE: "1", W2_PEN: "hold,mark", W2_GUARDS: "1", TOWN_CLONE: TOWN });
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  (await import("../src/world2-claims.mjs")).__setPoolForTest(pool);
  ({ callHoldTool } = await import("../src/world-hold.mjs"));
  ({ writeThingHolding } = await import("../src/world-units.mjs"));
  ({ appendActFlipped } = await import("../src/world-journal.mjs"));
  ({ currentCrossing } = await import("../src/crossings.mjs"));
  ({ worldInvestigate, worldMyMarks } = await import("../src/world.mjs"));
  ({ world2MyMarks } = await import("../src/world2-serve.mjs"));
  const storeOnly = Object.entries(STORE_ONLY).map(([id, at]) => ({ id, by: CY, household: CY, slug: id.split("/")[1], kind: "sited", at, extent: T, owned_by: DEE }));
  await seed(parcels, [...things, ...storeOnly]);
  await settleHolding();
}

/** The newest settlement closed window WIN - 1 and recorded its receipt by the real recorder (crossing-receipts.mjs § recordReceipt):
 *  the printout held HELD for want of its filing and printed without LEFT's change (the shapes lockedReceiptFacts reads). */
async function settleHolding() {
  const sha = "d".repeat(40);
  const c = await store.connect("world2_owner");
  try {
    await c.query("INSERT INTO settlements (number, tag_sha, published_at, window_id) VALUES (1, $1, now(), $2)", [sha, WIN - 1]);
  } finally { await c.end(); }
  const { recordReceipt } = await import("../src/crossing-receipts.mjs");
  const got = await recordReceipt(JSON.stringify({ status: "published", world_to: sha, printout: { ran: true, status: "printed",
    held_path_collision: [{ id: HELD, locked_window: WIN - 1, crossing_output: "parent-held" }],
    left_out: [{ id: LEFT, locked_window: WIN - 1 }] } }));
  assert.equal(got?.recorded, true, `the receipt was recorded: ${JSON.stringify(got)}`);
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  if (!skip) {
    (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
    (await import("../src/world2-claims.mjs")).__setPoolForTest(null);
  }
  if (pool) await pool.end();
  await store.stop();
  rmSync(repo, { recursive: true, force: true });
});

async function seed(parcels, things) {
  const c = await store.connect("world2_owner");
  try {
    await c.query("TRUNCATE acts, stamp_projection, escrow_projection, claims, marks, windows, settlements, projection_heads, households, household_pins CASCADE");
    const opened = Date.now() - 6 * 3600e3;
    for (const id of [WIN - 1, WIN]) {
      const open = id === WIN;
      await c.query(`INSERT INTO windows (id, opens_at, closes_at, status, cleared_at, receipts) VALUES ($1, $2, $2::timestamptz + interval '12 hours', $3, $4, $5)`,
        [id, new Date(opened - (open ? 0 : 12 * 3600e3)).toISOString(), open ? "open" : "closed", open ? null : new Date(opened).toISOString(),
          open ? null : JSON.stringify({ hold_through: 0 })]);
    }
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()), ('town', $2, now())", ["l".repeat(40), "t".repeat(40)]);
    await c.query(`INSERT INTO households (slug, ord, name, residents, since, declared_by)
                   VALUES ('sbx-cy', 0, 'Cy', ARRAY['sbx-cy'], '2026-08-01', 'sbx-cy'), ('sbx-dee', 1, 'Dee', ARRAY['sbx-dee'], '2026-08-01', 'sbx-dee')`);
    await c.query(`INSERT INTO household_pins (handle, login, gh_id, pinned)
                   VALUES ('sbx-cy', 'sbx-cy', 401, '2026-08-01'), ('sbx-dee', 'sbx-dee', 402, '2026-08-01')`);
    let n = 0;
    for (const m of [...parcels, ...things]) {
      const id = `c0000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      const geometry = JSON.stringify({ slug: m.id, at: m.at, extent: m.extent });
      const box = `((${m.at.x - m.extent.w / 2},${m.at.y - m.extent.h / 2}),(${m.at.x + m.extent.w / 2},${m.at.y + m.extent.h / 2}))`;
      await c.query(`INSERT INTO claims (id, window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
                     VALUES ($1, $2, $3, $4, $5, 'locked', now(), $6, $7, $8::box, 0, '{}', $9)`,
        [id, WIN - 1, m.kind, m.by, `hh:${m.by}`, m.slug, geometry, box, m.id]);
      await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::box, 'standing', $9, $10)`,
        [id, m.id, m.kind, m.by, `hh:${m.by}`, m.slug, geometry, box, WIN - 1, JSON.stringify({ tier: "home", ...(m.owned_by ? { owned_by: m.owned_by } : {}) })]);
    }
  } finally { await c.end(); }
}

const keyOf = (h) => ({ household: h, handles: new Set([h]) });
// THE REAL HOLD ACT, by the hold lane's own writer (world-units § writeThingHolding)
const hold = (who, act) => writeThingHolding({
  stamp: async () => ({ at: { anchor: null, dx: null, dy: null, unplaced: true }, witnesses: { source: "presence", list: [] } }),
  crossing: () => currentCrossing(), household: () => who,
  append: (e, opts = {}) => appendActFlipped(null, { ...e, writtenAt: new Date().toISOString() }, opts),
}, keyOf(who), who, [], { madeBy: CY, ...act });
const setDown = async (who, thing, terms = {}) => {
  const out = await callHoldTool("world_hold", { thing, ...terms }, keyOf(who), { verb: "drop" });
  assert.equal(out.did, "drop", JSON.stringify(out));
};
const READERS = [["the maker", keyOf(CY)], ["the owner", keyOf(DEE)], ["somebody with no key", null]];
const look = (id, key) => worldInvestigate({ mark: id }, key);
const mine = async (who, opts = {}) => {
  const a = await worldMyMarks(keyOf(who), opts);
  assert.ok(!a?.error, `the door bounced: ${JSON.stringify(a).slice(0, 300)}`);
  return a;
};
const ids = (rows) => (rows ?? []).map((r) => r.id);

test("BEFORE ANY GIVE: every close look names the maker's household and no second owner, and dee's own list holds nothing received", { skip }, async () => {
  for (const [who, key] of READERS) {
    const r = await look(GIVEN, key);
    assert.equal(r.household, CY, `${who}: the maker's household`);
    assert.equal("owned_by" in r, false, `${who}: a thing its maker keeps has no second name: ${JSON.stringify(r).slice(0, 200)}`);
  }
  const dee = await mine(DEE);
  assert.deepEqual(ids(dee.received), [PRINTED], "only what the printout already says is dee's");
});

test("THE CLOSE LOOK: given and set down, the lamp names its maker and whose it is now, to the maker, the owner and somebody with no key", { skip }, async () => {
  await hold(CY, { did: "take", thing: GIVEN, holder: CY, previous: null });
  await hold(CY, { did: "give", thing: GIVEN, holder: DEE, previous: CY });
  await setDown(DEE, GIVEN);
  for (const [who, key] of READERS) {
    const r = await look(GIVEN, key);
    assert.equal(r.household, CY, `${who}: its maker, as before`);
    assert.equal(r.owned_by, DEE, `${who}: and whose it is now: ${JSON.stringify(r).slice(0, 240)}`);
  }
  // the printout's owner, where the record holds no act on the thing
  assert.equal((await look(PRINTED, null)).owned_by, DEE);
  // a thing its maker keeps: no second name (the record's convention), byte for byte the look it was
  const kept = await look(KEPT, null);
  assert.equal(kept.household, CY);
  assert.equal("owned_by" in kept, false);
});

test("HELD IS NOT OWNED: dee takes cy's other lamp and has it in hand; the look says whose hands it is in, never dee as its owner", { skip }, async () => {
  await hold(DEE, { did: "take", thing: LENT, holder: DEE, previous: null });
  for (const [who, key] of READERS) {
    const r = await look(LENT, key);
    assert.equal(r.held_by, DEE, `${who}: in dee's hands: ${JSON.stringify(r).slice(0, 240)}`);
    assert.equal("owned_by" in r, false, `${who}: a take moves the holding, never the ownership: ${JSON.stringify(r).slice(0, 240)}`);
  }
});

test("THE OWNER'S LIST: dee finds the given lamp and the printed one among their own, marked received with their maker; cy keeps every maker's row; both doors agree", { skip }, async () => {
  const dee = await mine(DEE);
  assert.deepEqual(ids(dee.received), [PRINTED, GIVEN].sort(), `dee's received shelf: ${JSON.stringify(dee.received)}`);
  for (const row of dee.received) {
    assert.equal(row.received, true);
    assert.equal(row.by, CY, "its maker stays its maker");
    assert.equal(row.owned_by, DEE, "and whose it is now is said");
  }
  assert.ok(!ids(dee.received).includes(LENT) && !ids(dee.received).includes(KEPT), "nothing dee holds or merely sees is taken for dee's");
  assert.deepEqual(ids(dee.published).filter((id) => id.startsWith(`${CY}/`)), [], "a received thing is not dee's made work: dee has no maker's row of it");
  assert.equal(dee.counts.received, 2);
  assert.equal(typeof dee.labels.received, "string");
  // the maker's page: every lamp cy made is still cy's made work, given or not, and nothing of cy's is "received"
  const cy = await mine(CY);
  for (const id of [GIVEN, LENT, PRINTED, KEPT]) assert.ok(ids(cy.published).includes(id), `cy's published keeps ${id}`);
  assert.deepEqual(ids(cy.received), []);
  // the twin reads the same two shelves out of the store
  const twinDee = await world2MyMarks(keyOf(DEE), { p: pool });
  assert.deepEqual(ids(twinDee.received), ids(dee.received), `the twin's received: ${JSON.stringify(twinDee.received)}`);
  assert.deepEqual(twinDee.received.map((r) => [r.by, r.owned_by, r.received]), dee.received.map((r) => [r.by, r.owned_by, r.received]));
  assert.deepEqual(ids((await world2MyMarks(keyOf(CY), { p: pool })).received), []);
  assert.equal(twinDee.labels.received, dee.labels.received, "one label at both doors");
});

test("THE PAGE: received pages with the other lists under the same limit, offset and count, and a keyless read of the list is still refused", { skip }, async () => {
  const one = await mine(DEE, { limit: 1 });
  assert.equal(one.limit, 1);
  assert.equal(one.received.length, 1);
  assert.equal(one.counts.received, 2, "counts is the whole shelf");
  assert.equal(one.complete, false);
  const two = await mine(DEE, { limit: 1, offset: one.next_offset });
  assert.deepEqual([...ids(one.received), ...ids(two.received)], [PRINTED, GIVEN].sort(), "offset walks it with the rest, nothing twice or lost");
  assert.ok(Buffer.byteLength(JSON.stringify(await mine(DEE))) < 9000, "the default page of this household is under the byte cap");
  const keyless = await worldMyMarks(null);
  assert.equal(keyless?.error, "bounce", "no key, no list");
});

test("THE TWIN'S CARRIAGE (R1): at the settled window, a received row the settlement held for its filing or printed without is on no shelf and in no count; a carried one stays", { skip }, async () => {
  const twinDee = await world2MyMarks(keyOf(DEE), { p: pool });
  // the candidates are there to be judged: the store holds both, standing, owned by dee, made by cy, at the settled window
  const { rows } = await pool.query("SELECT slug, locked_window, data->>'owned_by' AS owned_by FROM marks WHERE slug = ANY($1) AND status = 'standing' ORDER BY slug", [[HELD, LEFT]]);
  assert.deepEqual(rows.map((r) => [r.slug, r.locked_window, r.owned_by]), [[HELD, WIN - 1, DEE], [LEFT, WIN - 1, DEE]], "the control: both are standing candidates of dee's");
  assert.ok(!("locked_unavailable" in twinDee), "the settled window was read, so carriage is judged, not unknown");
  assert.ok(!ids(twinDee.received).includes(HELD), "held for want of its filing: not on the world, not received");
  assert.ok(!ids(twinDee.received).includes(LEFT), "printed without its change: not on the world, not received");
  assert.deepEqual(ids(twinDee.received), [PRINTED, GIVEN].sort(), "the carried received rows stay");
  assert.equal(twinDee.counts.received, 2, "and the count is of what is on the shelf");
  assert.deepEqual(ids((await mine(DEE)).received), ids(twinDee.received), "the twin and 1.0 name the same received rows");
});

test("THE TWIN'S DECLARATION (R2): a received row's missing fold quantities are declared at their own paths, on a shelf with rows", { skip }, async () => {
  const one = await mine(DEE), two = await world2MyMarks(keyOf(DEE), { p: pool });
  assert.ok(one.received.length > 0 && two.received.length === one.received.length, "the comparison has received rows on both sides");
  assert.ok(one.received.every((r) => "weight" in r && "weight_parts" in r), "1.0's received rows carry the fold's two quantities");
  assert.ok(two.received.every((r) => !("weight" in r) && !("weight_parts" in r)), "the twin's do not, and never an approximation");
  // the twin comparator, as the equality falsifier runs it. This rig's printed world carries no `tier` or `body` for these lamps and the
  // store's rows do, so those fields differ for the fixture's sake; the declaration under test is the two fold quantities
  const f = twinFindings(one, two, { label: "my-marks" });
  const weights = f.findings.filter((x) => /received\[\d+\]\.weight/.test(x));
  assert.deepEqual(weights, [], `no undeclared fold quantity on the received shelf: ${JSON.stringify(weights)}`);
  const excluded = f.excluded.map((e) => e.path);
  for (let i = 0; i < one.received.length; i++) for (const k of ["weight", "weight_parts"])
    assert.ok(excluded.includes(`received[${i}].${k}`), `received[${i}].${k} is excluded by the twin's own declaration: ${JSON.stringify(excluded)}`);
});
