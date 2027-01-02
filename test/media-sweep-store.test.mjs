// media-sweep-store.test.mjs — POS-737 on a real store, as office_api: 080's
// states and grant, every store source readable by the sweep's role, a table
// that would read as empty refused, the in-use list (110) read whole or not at
// all and fenced on the ledger row, and an office on this code against a store
// that has NOT taken 080 answering exactly as before. The household's own delete
// on the store is test/media-own-delete-store.test.mjs.
//
//   node --test test/media-sweep-store.test.mjs   (the tree's own Postgres; CI starts its own)

import test from "node:test";
import assert from "node:assert/strict";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const { MEDIA_BASE, uploadMedia, mediaQuota, mediaHeldRefusal, mediaLedgerHasStates } = await import("../src/media.mjs");
const { STORE_SOURCES, storeKeys, inUseKeys, runSweep, GRACE_MS, IN_USE_TABLE } = await import("../src/media-sweep.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const { LANDED } = await import("../world2/tools/migrations-landed.mjs");
const pg = (await import("pg")).default;

const KEY = { household: "eve", handles: new Set(["eve"]) };
const HUNG = `${MEDIA_BASE}/media/alta/${"a".repeat(64)}.png`;
const sweepSources = () => ({ worldClone: world(), townClone: town(), replayDir: replays() });

test("POS-737 on the store: 080's states and grant, the sources, the RLS refusal, the in-use list, the sweep as office_api, and the office before 080", async (t) => {
  const store = await startStore({ db: "media_sweep_test" });
  const owner = new pg.Client({ connectionString: store.url("world2_owner") });
  await owner.connect();
  const apiPool = () => new pg.Pool({ connectionString: store.url("office_api"), max: 2, types: paperworkPoolTypes(pg) });
  const pools = [];
  // every client closed BEFORE the store goes, or its drop is an uncaught error
  t.after(async () => { await owner.end(); for (const p of pools) await p.end(); await store.stop(); });
  const fresh = () => { const p = apiPool(); p.on("error", () => {}); pools.push(p); return p; };
  const live = async (household) => (await owner.query("SELECT deleted_at, purged_at, unreferenced_since FROM office_media WHERE household = $1", [household])).rows[0];

  await t.test("080 landed on the floor: office_api may UPDATE the ledger, and the paper sees the states", async () => {
    const { rows } = await owner.query("SELECT has_table_privilege('office_api', 'office_media', 'UPDATE') AS u");
    assert.equal(rows[0].u, true);
    assert.equal(await mediaLedgerHasStates(paperOnPool(fresh())), true);
  });

  await t.test("every store source is a table office_api can read, never one that would read as empty (public claims included)", async () => {
    const pool = fresh();
    for (const src of STORE_SOURCES) await storeKeys(pool, src); // throws on a missing table, no grant, or RLS with no policy
    assert.ok(STORE_SOURCES.some((s) => s.table === "claims"), "marks put forward and not yet settled are a source");
  });

  await t.test("a row's text is read whole, an escaped slash included; RLS with no policy is refused by name", async () => {
    await owner.query(`CREATE TABLE pictures_fixture (t text, j jsonb);
      GRANT SELECT ON pictures_fixture TO office_api;
      CREATE TABLE hidden_fixture (t text); GRANT SELECT ON hidden_fixture TO office_api;
      ALTER TABLE hidden_fixture ENABLE ROW LEVEL SECURITY;`);
    await owner.query("INSERT INTO pictures_fixture VALUES ($1, $2), ('nothing', NULL)",
      [`a face: ${HUNG}`, JSON.stringify({ img: `${MEDIA_BASE}/media/bree/${"b".repeat(64)}-96.png`.replace(/\//g, "\\/") })]);
    await owner.query("INSERT INTO hidden_fixture VALUES ($1)", [HUNG]);
    const pool = fresh();
    assert.deepEqual([...await storeKeys(pool, { table: "pictures_fixture" })].sort(), [`alta/${"a".repeat(64)}.png`, `bree/${"b".repeat(64)}.png`]);
    await assert.rejects(storeKeys(pool, { table: "hidden_fixture" }), /row-level security with no policy for the sweep's role, so it would read as empty/);
    await assert.rejects(storeKeys(pool, { table: "no_such_fixture" }), /the store has no table no_such_fixture/);
  });

  await t.test("the sweep runs as office_api: dry keeps the clock, a live run frees what is due", async () => {
    const paper = paperOnPool(fresh());
    const up = await uploadMedia({}, KEY, paper, { put, bytes: PNG });
    const src = sweepSources(), pool = fresh();
    const dry = await runSweep({ odb: paper, pool, ...src, now: NOW });
    assert.equal(dry.refused, undefined, JSON.stringify(dry.sources));
    assert.equal(dry.clock.stamped, 1);
    const keys = [];
    const freed = await runSweep({ odb: paper, pool, ...src, now: NOW + GRACE_MS, apply: true, del: async (k) => { keys.push(k); } });
    assert.equal(freed.freed.files, 1);
    assert.deepEqual(keys, [`media/eve/${up.sha}.png`, `media/eve/${up.sha}-96.png`, `media/eve/${up.sha}-256.png`]);
    assert.equal((await mediaQuota(paper, "eve")).used, 0);
    const { rows } = await owner.query("SELECT deleted_cause, purged_at FROM office_media WHERE sha = $1", [up.sha]);
    assert.deepEqual(rows[0], { deleted_cause: "sweep", purged_at: String(NOW + GRACE_MS) });
  });

  // ── the in-use list (110) ─────────────────────────────────────────────────
  // A file the town has marked as in use counts as used. Invented files only.

  await t.test("110 landed on the floor: the in-use list exists, office_api may read it and nothing more, and the mark's fence is in place", async () => {
    const { rows: [r] } = await owner.query(`SELECT to_regclass('public.${IN_USE_TABLE}') IS NOT NULL AS t,
      has_table_privilege('office_api', '${IN_USE_TABLE}', 'SELECT') AS s, has_table_privilege('office_api', '${IN_USE_TABLE}', 'INSERT') AS i,
      has_table_privilege('office_api', '${IN_USE_TABLE}', 'UPDATE') AS u, has_table_privilege('office_api', '${IN_USE_TABLE}', 'DELETE') AS d,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'office_media_in_use_fence') AS f`);
    assert.deepEqual(r, { t: true, s: true, i: false, u: false, d: false, f: true });
    const api = fresh();
    await assert.rejects(api.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('eve', 'x')`), /permission denied/, "no door can mark a file");
    const { rows: [p] } = await owner.query(`SELECT (${LANDED["110_media_deleted_by_household.sql"].probe}) AS landed`);
    assert.equal(p.landed, true, "the landed-probe holds on the floor");
  });

  await t.test("empty, the list is an answer; a marked file is kept by the sweep, never named in its report, and unmarked it waits its grace like any", async () => {
    const paper = paperOnPool(fresh()), pool = fresh();
    assert.deepEqual([...await inUseKeys(pool)], [], "normally empty, and read whole");
    const k = { household: "ivy", handles: new Set(["ivy"]) };
    const up = await uploadMedia({}, k, paper, { put, bytes: PNG });
    await owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('ivy', $1)`, [up.sha]);
    assert.deepEqual([...await inUseKeys(pool)], [`ivy/${up.sha}.png`]);
    const src = sweepSources(), keys = [];
    const dry = await runSweep({ odb: paper, pool, ...src, now: NOW });
    assert.equal(dry.refused, undefined, JSON.stringify(dry.sources));
    assert.equal((await live("ivy")).unreferenced_since, null, "marked: no clock starts");
    const later = await runSweep({ odb: paper, pool, ...src, now: NOW + 2 * GRACE_MS, apply: true, del: async (x) => { keys.push(x); } });
    assert.equal(later.refused, undefined);
    assert.deepEqual(keys.filter((x) => x.includes("/ivy/")), [], "never freed");
    const report = JSON.stringify(later);
    assert.equal(report.includes(up.sha), false, "the report names no marked file");
    assert.ok(later.sources.every((s) => !/in.use|^ledger$/i.test(s.name)), `and no source line for the list: ${later.sources.map((s) => s.name)}`);
    await owner.query(`DELETE FROM ${IN_USE_TABLE} WHERE household = 'ivy'`);
    await runSweep({ odb: paper, pool, ...src, now: NOW + 3 * GRACE_MS });
    assert.equal(Number((await live("ivy")).unreferenced_since), NOW + 3 * GRACE_MS, "unmarked, its clock starts at the next sight");
  });

  await t.test("the mark shares the deletion's fence: a file already claimed, or not in the ledger, cannot be marked; a mark between the sweep's plan and its claim makes the claim miss", async () => {
    const paper = paperOnPool(fresh()), pool = fresh();
    const k = { household: "jun", handles: new Set(["jun"]) };
    const up = await uploadMedia({}, k, paper, { put, bytes: PNG });
    await assert.rejects(owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('jun', $1)`, ["f".repeat(64)]),
      (e) => e.code === "23514" && /no live upload/.test(e.message), "a file the ledger does not hold");
    // due: its clock is older than the grace; the mark lands after the plan is read, just before the claim
    await owner.query("UPDATE office_media SET unreferenced_since = $1 WHERE household = 'jun'", [NOW - GRACE_MS]);
    let marked = false;
    const run = paper.run.bind(paper);
    paper.run = async (sql, ...args) => {
      if (!marked && /deleted_cause = 'sweep'/.test(sql)) {
        marked = true;
        await owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('jun', $1)`, [up.sha]);
      }
      return run(sql, ...args);
    };
    const keys = [];
    const r = await runSweep({ odb: paper, pool, ...sweepSources(), now: NOW, apply: true, del: async (x) => { keys.push(x); } });
    paper.run = run;
    assert.equal(marked, true, "precondition: the mark landed between the plan and the claim");
    assert.equal(r.refused, undefined, JSON.stringify(r.refused));
    assert.deepEqual(keys.filter((x) => x.includes("/jun/")), [], "the claim missed: the mark cleared the clock it needed");
    const j = await live("jun");
    assert.deepEqual([j.deleted_at, j.purged_at, j.unreferenced_since], [null, null, null]);
    assert.equal((await mediaQuota(paper, "jun")).used, PNG.length, "no quota released");
    // and a file already claimed for freeing cannot be marked: the mark would stand for a file that is going
    await owner.query(`DELETE FROM ${IN_USE_TABLE} WHERE household = 'jun'`);
    await owner.query("UPDATE office_media SET deleted_at = $1, deleted_cause = 'sweep' WHERE household = 'jun'", [NOW]);
    await assert.rejects(owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('jun', $1)`, [up.sha]),
      (e) => e.code === "23514" && /already claimed for freeing/.test(e.message));
  });

  await t.test("the list unread is never empty: no grant, row security on it, or no list at all (a store before 110) refuses the sweep, names no list, and writes nothing", async () => {
    const paper = paperOnPool(fresh());
    const k = { household: "kit", handles: new Set(["kit"]) };
    await uploadMedia({}, k, paper, { put, bytes: PNG });
    const refusedRun = async (why) => {
      const keys = [];
      const r = await runSweep({ odb: paper, pool: fresh(), ...sweepSources(), now: NOW + 5 * GRACE_MS, apply: true, del: async (x) => { keys.push(x); } });
      assert.match(r.refused ?? "", /a source could not be read \(ledger\)/, `${why}: ${JSON.stringify(r.refused)}`);
      assert.equal(r.sources.find((s) => s.name === "ledger").error, "the media ledger could not be read whole", `${why}: in neutral words`);
      assert.equal(JSON.stringify(r).includes(IN_USE_TABLE), false, `${why}: the report names no list`);
      assert.deepEqual(keys, [], `${why}: storage untouched`);
      assert.equal((await live("kit")).unreferenced_since, null, `${why}: not even a clock written`);
    };
    await owner.query(`REVOKE SELECT ON ${IN_USE_TABLE} FROM office_api`);
    await refusedRun("no grant");
    await owner.query(`GRANT SELECT ON ${IN_USE_TABLE} TO office_api; ALTER TABLE ${IN_USE_TABLE} ENABLE ROW LEVEL SECURITY`);
    await refusedRun("row security");
    await owner.query(`ALTER TABLE ${IN_USE_TABLE} DISABLE ROW LEVEL SECURITY`);
    const ok = await runSweep({ odb: paper, pool: fresh(), ...sweepSources(), now: NOW });
    assert.equal(ok.refused, undefined, "readable again, the run reads");
    await owner.query("UPDATE office_media SET unreferenced_since = NULL WHERE household = 'kit'");
    await owner.query(`DROP TABLE ${IN_USE_TABLE}`);
    await refusedRun("no list: a store before 110");
  });

  await t.test("BEFORE 080: an office on this code answers as it always did, and the sweep refuses", async () => {
    await owner.query(`ALTER TABLE office_media DROP COLUMN unreferenced_since, DROP COLUMN deleted_at, DROP COLUMN deleted_cause,
      DROP COLUMN deleted_by, DROP COLUMN deleted_reason, DROP COLUMN purged_at`);
    const paper = paperOnPool(fresh());
    assert.equal(await mediaLedgerHasStates(paper), false);
    const up = await uploadMedia({}, { household: "fern", handles: new Set(["fern"]) }, paper, { put, bytes: PNG });
    assert.equal((await uploadMedia({}, { household: "fern", handles: new Set(["fern"]) }, paper, { put, bytes: PNG })).already, true);
    assert.equal((await mediaQuota(paper, "fern")).used, PNG.length);
    assert.equal(await mediaHeldRefusal(up.url, { odb: paper }), null);
    assert.equal((await mediaHeldRefusal(`${MEDIA_BASE}/media/fern/${"f".repeat(64)}.png`, { odb: paper })).code, 422);
    const r = await runSweep({ odb: paper, pool: fresh(), worldClone: null, townClone: null, now: NOW });
    assert.match(r.refused, /has not taken 080_media_freed\.sql/);
  });
});
