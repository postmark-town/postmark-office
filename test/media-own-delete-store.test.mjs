// media-own-delete-store.test.mjs — POS-737/c on a real store, as office_api: a household deletes its own upload
// that nothing uses, behind the fence. The slow half (git and files) is read outside any lock; then, in ONE
// transaction, the file's ledger row is held FOR UPDATE, the store read again, and the claim made only if nothing
// names the file. Here every writer that could hang it is placed at an exact point against that fence (the
// door's test seams), and the store's own sources are asked one by one. Invented houses and files throughout.
//
//   node --test test/media-own-delete-store.test.mjs   (the tree's own Postgres; CI starts its own)

import test from "node:test";
import assert from "node:assert/strict";

import { startStore } from "./helpers/embedded-store.mjs";
import { NOW, world, town, replays, PNG, put } from "./helpers/media-fixtures.mjs";

const { uploadMedia, mediaQuota } = await import("../src/media.mjs");
const { IN_USE_TABLE } = await import("../src/media-sweep.mjs");
const { deleteOwnUpload } = await import("../src/media-own-delete.mjs");
const { deleteMediaAtOffice, IN_USE_WORDS } = await import("../src/household-media.mjs");
const { paperOnPool, paperworkPoolTypes } = await import("../src/paperwork.mjs");
const pg = (await import("pg")).default;

const keyOf = (h) => ({ household: h, handles: new Set([h]) });

test("POS-737/c on the store: the fence, every store source, the in-use list, and a store before 110", async (t) => {
  const store = await startStore({ db: "media_own_delete_test" });
  const owner = new pg.Client({ connectionString: store.url("world2_owner") });
  await owner.connect();
  const pools = [], clients = [];
  t.after(async () => { for (const c of clients) await c.end().catch(() => {}); await owner.end(); for (const p of pools) await p.end(); await store.stop(); });
  const fresh = () => { const p = new pg.Pool({ connectionString: store.url("office_api"), max: 3, types: paperworkPoolTypes(pg) }); p.on("error", () => {}); pools.push(p); return p; };
  const writer = async () => { const c = new pg.Client({ connectionString: store.url("world2_owner") }); await c.connect(); c.on("error", () => {}); clients.push(c); return c; };
  const ledgerOf = async (h) => (await owner.query("SELECT deleted_at, deleted_cause, purged_at, unreferenced_since FROM office_media WHERE household = $1", [h])).rows[0];
  const waitingOnALock = async () => {
    for (let i = 0; i < 200; i += 1) {
      const { rows: [r] } = await owner.query("SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()");
      if (r.n > 0) return;
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error("nothing came to wait on the held row");
  };

  // the houses: each invented household its own resident, as the registry places them
  await owner.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (1, now(), now() + interval '12 hours', 'open') ON CONFLICT DO NOTHING");
  const HOUSES = ["gail", "hale", "ivo", "jay", "kai", "lin", "mae", "ned", "oli", "pia", "quin", "rue", "sam", "tao", "uma"];
  for (const [i, h] of HOUSES.entries()) {
    await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by, accounts) VALUES ($1, $2, $1, ARRAY[$1], '2026-08-01', $1, '[]')", [h, i]);
    await owner.query("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ($1, $1, $2, '2026-08-01')", [h, 5000 + i]);
  }
  const claim = (by, status, image, slug) => owner.query(
    `INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
     VALUES (1, 'sited', $1, $2, $3, 'invented', $4, '((0,0),(1,1))'::box, 1, $5, $6)`,
    [by, `hh:${by}`, status, JSON.stringify({ slug, at: { x: 0, y: 0 }, extent: { w: 1, h: 1 } }), JSON.stringify({ by, image }), `${by}/${slug}`]);
  const upload = async (h) => uploadMedia({}, keyOf(h), paperOnPool(fresh()), { put, bytes: PNG });
  const del = () => { const keys = []; return { keys, del: async (k) => { keys.push(k); } }; };
  const ask = (h, url, over = {}) => deleteOwnUpload({ odb: paperOnPool(fresh()), household: h, by: h, url, pool: fresh(), draftsOf: keyOf(h),
    worldClone: world(), townClone: town(), replayDir: replays(), now: NOW, log: () => {}, ...over });

  await t.test("freed as office_api behind the fence: its cause and who asked recorded, the wall freed once", async () => {
    const up = await upload("gail"), { keys, del: d } = del();
    const r = await ask("gail", up.url, { del: d });
    assert.equal(r.refused, undefined, JSON.stringify(r));
    assert.deepEqual([r.deleted, r.purged, r.freed_bytes, keys.length], [true, true, PNG.length, 3]);
    assert.deepEqual(await ledgerOf("gail"), { deleted_at: String(NOW), deleted_cause: "household", purged_at: String(NOW), unreferenced_since: String(NOW) });
    assert.equal((await mediaQuota(paperOnPool(fresh()), "gail")).used, 0);
  });

  await t.test("the store's sources, each on its own: the household's own draft holds its file; a public claim of another household holds it; another household's PRIVATE draft does not reserve it (as ruled), and no reader crosses into it", async () => {
    const mine = await upload("mae");
    await claim("mae", "draft", mine.url, "own-draft");
    const a = await ask("mae", mine.url, { del: del().del });
    assert.deepEqual([a.refused?.code, a.refused?.in_use], [409, ["store:drafts"]], JSON.stringify(a));
    assert.equal((await ledgerOf("mae")).deleted_at, null);
    const pub = await upload("pia");
    await claim("quin", "pending", pub.url, "borrowed");
    const b = await ask("pia", pub.url, { del: del().del });
    assert.deepEqual([b.refused?.code, b.refused?.in_use], [409, ["store:claims"]], JSON.stringify(b));
    const theirs = await upload("ned");
    await claim("oli", "draft", theirs.url, "private");
    const c = await ask("ned", theirs.url, { del: del().del });
    assert.deepEqual([c.deleted, c.purged], [true, true], `another household's unsubmitted draft does not reserve the picture: ${JSON.stringify(c)}`);
  });

  await t.test("a file the town has marked as in use counts as used: held by that alone, the household reads only \"this one can't be removed right now\"; held by anything else too, the ordinary words; a place unread is never taken for that alone", async () => {
    const SENTENCE = "this one can't be removed right now";
    const mark = (h, sha) => owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ($1, $2)`, [h, sha]);
    const door = (h, url, sources = {}) => deleteMediaAtOffice({ url }, keyOf(h), { odb: paperOnPool(fresh()),
      sources: { worldClone: world(), townClone: town(), replayDir: replays(), pool: fresh(), draftsOf: keyOf(h), ...sources }, del: del().del });
    const lines = [];
    const quiet = (said) => assert.equal(/in_use_list|office_media_in_use|marked|ledger|take it down|hangs/i.test(said.replace(/"in_use"/g, "")), false, `no marker-identifying words, no advice: ${said.slice(0, 300)}`);

    // THE LIST ALONE: the one sentence and nothing more, in the core and at the household's door
    const rue = await upload("rue");
    await mark("rue", rue.sha);
    const core = await ask("rue", rue.url, { del: del().del, log: (l) => lines.push(l) });
    assert.deepEqual(core, { refused: { code: 409, defect: SENTENCE, hint: undefined } }, JSON.stringify(core));
    const asked = await door("rue", rue.url);
    assert.deepEqual(JSON.parse(JSON.stringify(asked)), { error: "bounce", code: 409, defect: SENTENCE }, "no reason, no in_use, no advice");
    for (const said of [JSON.stringify(core), JSON.stringify(asked), lines.join("\n")]) quiet(said);
    assert.equal((await ledgerOf("rue")).deleted_at, null);

    // THE LIST AND ANOTHER USE (another household's public claim hangs it): the ordinary words, that other use's kind only
    const tao = await upload("tao");
    await mark("tao", tao.sha);
    await claim("sam", "pending", tao.url, "borrowed-too");
    const both = await ask("tao", tao.url, { del: del().del });
    assert.deepEqual([both.refused?.code, both.refused?.defect, both.refused?.in_use], [409, "that file is still in use", ["store:claims"]], JSON.stringify(both));
    assert.deepEqual([(await door("tao", tao.url)).defect, (await door("tao", tao.url)).in_use], ["that file is still in use", [IN_USE_WORDS.now]]);

    // THE LIST, AND A PLACE THAT COULD NOT BE READ: unread refuses first, in its own words; it is never taken for the list alone
    const uma = await upload("uma");
    await mark("uma", uma.sha);
    const unread = await ask("uma", uma.url, { del: del().del, replayDir: null });
    assert.deepEqual([unread.refused?.code, unread.refused?.unread], [503, ["replays"]], JSON.stringify(unread));
    assert.notEqual(unread.refused?.defect, SENTENCE);
    const unreadDoor = await door("uma", uma.url, { replayDir: null });
    assert.deepEqual([unreadDoor.code, unreadDoor.unread], [503, [IN_USE_WORDS.past]]);
    assert.deepEqual((await ask("uma", uma.url, { del: del().del })).refused?.defect, SENTENCE, "read whole, the list alone holds it");
    for (const h of ["tao", "uma"]) assert.equal((await ledgerOf(h)).deleted_at, null, `${h}: never claimed`);
  });

  await t.test("THE FENCE, a writer committed between the slow read and the lock: a mark, a claim going public with the picture, or a plain store row that leaves the clock alone, and the delete refuses; nothing is claimed", async () => {
    for (const [h, hang] of [
      // a door whose held check ran before the stamp, writing after the slow read: the clock still stands, so only the
      // store read taken fresh under the row lock can see it (flip that read off, and this one is freed)
      ["oli", async (sha, url) => { await owner.query("UPDATE households SET home_images = home_images || jsonb_build_object('sam', $1::text) WHERE slug = 'sam'", [url]); }],
      ["ivo", async (sha) => { await owner.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('ivo', $1)`, [sha]); }],
      ["jay", async (sha, url) => { // the put-forward's own shape: the ledger row's clock cleared and the pending claim, one transaction
        const w = await writer();
        await w.query("BEGIN");
        await w.query("UPDATE office_media SET unreferenced_since = NULL WHERE household = $1 AND sha = $2 AND deleted_at IS NULL", ["jay", sha]);
        await w.query(`INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
          VALUES (1, 'sited', 'sam', 'hh:sam', 'pending', 'invented', '{}'::jsonb, '((0,0),(1,1))'::box, 1, $1, 'sam/raced')`, [JSON.stringify({ image: url })]);
        await w.query("COMMIT");
      }],
    ]) {
      const up = await upload(h), { keys, del: d } = del();
      const r = await ask(h, up.url, { del: d, seams: { afterSlow: () => hang(up.sha, up.url) } });
      assert.deepEqual([r.refused?.code, r.refused?.defect], [409, h === "ivo" ? "this one can't be removed right now" : "that file is still in use"], `${h}: ${JSON.stringify(r)}`);
      if (h === "ivo") assert.equal(r.refused.hint, undefined, "the mark alone: no advice to take anything down");
      assert.deepEqual(keys, [], `${h}: storage untouched`);
      assert.equal((await ledgerOf(h)).deleted_at, null, `${h}: never claimed`);
      assert.equal((await mediaQuota(paperOnPool(fresh()), h)).used, PNG.length, `${h}: no quota released`);
    }
    await owner.query("UPDATE households SET home_images = home_images - 'sam' WHERE slug = 'sam'");
  });

  await t.test("THE FENCE, a writer that comes while the row is held: it waits; the delete claims and commits; then the put-forward finds the file freed and the mark is refused, never standing for a file that is going", async () => {
    const up = await upload("kai"), { keys, del: d } = del();
    let putForward = null, mark = null;
    const r = await ask("kai", up.url, { del: d, seams: { underLock: async () => {
      const w = await writer(), m = await writer();
      await w.query("BEGIN");
      putForward = w.query("UPDATE office_media SET unreferenced_since = NULL WHERE household = 'kai' AND sha = $1 AND deleted_at IS NULL RETURNING household", [up.sha])
        .then(async (x) => { await w.query("ROLLBACK"); return x.rowCount; });
      mark = m.query(`INSERT INTO ${IN_USE_TABLE} (household, sha) VALUES ('kai', $1)`, [up.sha]).then(() => "marked", (e) => e.code);
      await waitingOnALock();
    } } });
    assert.deepEqual([r.deleted, r.purged], [true, true], JSON.stringify(r));
    assert.equal(await putForward, 0, "the put-forward's held check, once the lock was its, found no live file: it refuses (the town no longer holds that file)");
    assert.equal(await mark, "23514", "the mark was refused: a file claimed for freeing cannot be marked as in use");
    assert.equal(keys.length, 3);
  });

  await t.test("NO FREED STATE BEFORE THE LAST READ: inside the delete's transaction the claim is invisible to every other reader (a retry's query, the wall) until it commits; a refusal commits no claim at all", async () => {
    const up = await upload("lin"), { del: d } = del();
    let seen = null;
    const r = await ask("lin", up.url, { del: d, seams: { beforeCommit: async () => {
      const x = await ledgerOf("lin");
      const retry = (await owner.query("SELECT count(*)::int AS n FROM office_media WHERE household = 'lin' AND deleted_at IS NOT NULL AND purged_at IS NULL")).rows[0].n;
      seen = { deleted_at: x.deleted_at, retry, used: (await mediaQuota(paperOnPool(fresh()), "lin")).used };
    } } });
    assert.deepEqual(seen, { deleted_at: null, retry: 0, used: PNG.length }, "claimed inside, still live outside");
    assert.equal(r.deleted, true);
    // a refusal found under the lock: nothing claimed was ever committed
    const held = await upload("hale");
    const refused = await ask("hale", held.url, { del: del().del, seams: { afterSlow: () => claim("sam", "pending", held.url, "borrowed-too") } });
    assert.equal(refused.refused?.code, 409);
    assert.deepEqual([(await ledgerOf("hale")).deleted_at, (await ledgerOf("hale")).purged_at], [null, null]);
  });

  await t.test("a store before 110: no in-use list to read, so nothing is deleted (503, the list never named); and the cause check of 080 alone refuses the claim", async () => {
    const up = await upload("sam");
    await owner.query(`ALTER TABLE ${IN_USE_TABLE} RENAME TO ${IN_USE_TABLE}_away`);
    const gone = await ask("sam", up.url, { del: del().del });
    assert.deepEqual([gone.refused?.code, gone.refused?.unread], [503, ["ledger"]], JSON.stringify(gone));
    assert.equal(JSON.stringify(gone).includes(IN_USE_TABLE), false);
    assert.equal((await ledgerOf("sam")).unreferenced_since, null, "its own clock taken back");
    await owner.query(`ALTER TABLE ${IN_USE_TABLE}_away RENAME TO ${IN_USE_TABLE}`);
    // 080's own check, put back for every write from here on (NOT VALID: the rows freed above keep their cause)
    await owner.query(`ALTER TABLE office_media DROP CONSTRAINT office_media_deleted_cause_known;
      ALTER TABLE office_media ADD CONSTRAINT office_media_deleted_cause_known CHECK (deleted_cause IS NULL OR deleted_cause IN ('sweep', 'takedown')) NOT VALID`);
    const r = await ask("sam", up.url, { del: del().del });
    assert.deepEqual([r.refused?.code, r.refused?.hint], [503, "the store has not taken 110_media_deleted_by_household.sql; nothing was deleted"], JSON.stringify(r));
    assert.deepEqual(await ledgerOf("sam"), { deleted_at: null, deleted_cause: null, purged_at: null, unreferenced_since: null }, "nothing claimed, and its own clock taken back");
  });
});
