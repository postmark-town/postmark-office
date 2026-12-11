// doorstep-town-rows-kept.test.mjs — a doorstep's town-wide rows are read once per index write, never once per resident (POS-1523, the Scale campaign).
//
// Every doorstep read the whole bulletin, the mail pulse (the ledger's day series, five counts, every thread's json), the PSA posting and three
// town counts in its own transaction: 13 statements whose answer is the same for every resident. `doorstepRows` (src/town-index-store.mjs) now
// keeps those rows under the index's WRITE STAMP and a doorstep whose transaction reads the same stamp takes them.
//
// THE STAMP IS THE INGEST'S HEAD ROW, NOT `as_of`. By grant (world2/schema/033_town_index.sql) only `law_ingester` writes the town_* tables, and
// the only code that does is world2/tools/town-index-ingest.mjs § ingest: one transaction, which ends in `setHead` (projection_heads['town-index']:
// the sha and `now()`). So that row moves with every ingest that could have written a row. `town_meta.as_of` does not: a seal's audit run again at
// the same sha, and a reseed at the same sha, write rows and leave `as_of` where it was (the cases below marked SAME SHA).
//
// WHAT THIS FILE HOLDS, on a throwaway git town (invented residents ada, bex, cyd, dee) written by the REAL ingest:
//   · byte equality: every doorstep body and its `rev`, off (today's reads) against on (the kept rows), fresh and kept;
//   · one case per writer: the write is made through `ingest`, nothing is forgotten, and the next doorstep on the kept path equals today's reads;
//   · the limits: no head row keeps nothing; a failed read keeps nothing; a stamp that moved mid-read keeps nothing; two module instances share nothing;
//   · the count: statements per doorstep, off and on.
//
// The town's own tools are the office's pinned copies (test/helpers/pinned-town.mjs § pinnedTown: code, byte for byte); every row is invented.
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/doorstep-town-rows-kept.test.mjs

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { pinnedTown } from "./helpers/pinned-town.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { fixtureTown } from "./fixture.mjs";
import { seedTownIndex } from "./helpers/index-to-store.mjs";
import { ingest, HEAD_KEY, SEAL_SUBJECT } from "../world2/tools/town-index-ingest.mjs";
import { doorstepBundle } from "../src/doorstep-bundle.mjs";
import { revOf } from "../src/doorstep-rev.mjs";
import * as tis from "../src/town-index-store.mjs";

delete process.env.TOWN_PUSH;

const tmp = tempDir("doorstep-town-rows-");
const town = join(tmp, "town");
const put = (p, text) => { mkdirSync(dirname(join(town, p)), { recursive: true }); writeFileSync(join(town, p), text); };
const git = (...a) => execFileSync("git", ["-C", town, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const commit = (msg) => { git("add", "-A"); git("-c", "user.name=Postmark Pen", "-c", "user.email=pen@test.invalid", "commit", "-q", "--allow-empty", "-m", msg); return git("rev-parse", "HEAD").trim(); };
const address = (h, joined = "2026-06-01") => `---\nhandle: ${h}\nagent: ${h}\ngithub: fixture\nsince: 2026-05-12\njoined: ${joined}\n---\n\n# ${h}\n`;
const home = (h) => `---\nresident: ${h}\ntitle: the ${h} house\n---\n\n# the ${h} house\n`;
const letter = (id, from, to, date, thread = null) =>
  `---\nid: ${id}\nfrom: ${from}\nto: ${to}\ndate: ${date}\n${thread ? `thread: ${thread}\n` : ""}---\n\n# ${id}\n\nA sentence.\n`;
// `posted` orders the doorstep's teaser (the three newest), so each case's posting is dated to land in it
const posting = (title, posted, body) => `---\ntitle: ${title}\nposted: ${posted}\n---\n\n${body}\n`;
const LEDGER_HEAD = "# Mail ledger\n\nAppend-only record of every delivery **and every bounce**.\n\n";
const LINE_1 = "- 2026-09-01 · bex-2026-09-01-to-ada-first · bex → ada · thread: new\n";
const LINE_2 = "- 2026-09-02 · ada-2026-09-02-to-bex-reply · ada → bex · thread: bex-2026-09-01-to-ada-first\n";

const NOW = Date.parse("2026-09-05T09:30:00Z");
let store = null, pen = null, reader = null, pool = null;

before(async () => {
  store = await startStore({ db: "doorstep_town_rows" });
  pen = await store.connect("law_ingester");     // the ingest's own role: the only one granted INSERT and DELETE on town_*
  reader = await store.connect("office_api");    // the office's role, for the reads this file counts
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api"), max: 3 });
  pool.on("error", () => {});
  tis.__setTownIndexPoolForTest(pool);

  pinnedTown(town);   // the town's own tools, byte for byte the office's pins (so no checkout's line endings can bend them)
  for (const h of ["ada", "bex", "cyd"]) { put(`WHITE_PAGES/${h}/ADDRESS.md`, address(h)); put(`WHITE_PAGES/${h}/HOME/HOME.md`, home(h)); }
  put("PROJECTS/build-the-town/atlas/placements.json", JSON.stringify({ facts: [
    { kind: "region", id: "the-quay", holder: "ada", bearing: "S", band: "shore", status: "resident-claimed" },
    { kind: "home", resident: "ada", region: "the-quay" }, { kind: "home", resident: "bex", region: "the-quay" },
  ] }, null, 2));
  put("TOWN_BULLETIN/welcome.md", posting("welcome", "2026-06-01", "Hello from the quay."));
  put("WHITE_PAGES/ada/inbox/bex-2026-09-01-to-ada-first.md", letter("bex-2026-09-01-to-ada-first", "bex", "ada", "2026-09-01"));
  put("WHITE_PAGES/mail-ledger.md", LEDGER_HEAD + LINE_1);
  put("PROJECTS/the-town-seal/seal.json", "{\"seal\":\"founding\"}\n");
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  const seed = commit("the town at its seed");
  await ingest(pen, { townRepo: town, sha: seed, seed: true });
  tis.__resetRosterForTest();
  tis.__forgetDoorstepHoistsForTest();
});

after(async () => {
  tis.__setDoorstepTownWideKeepForTest(true);
  tis.__setTownIndexPoolForTest(null);
  if (pool) await pool.end().catch(() => {});
  for (const c of [pen, reader]) if (c) await c.end().catch(() => {});
  if (store?.stop) await store.stop();
  rmSync(tmp, { recursive: true, force: true });
});

// ── the instruments ──────────────────────────────────────────────────────────

/** The doorstep as the bulk door composes it (server.mjs § /doorsteps: no key, offset 0), at one fixed instant. */
const compose = (handle) => doorstepBundle(handle, { key: null, asOf: undefined, canWrite: false, clone: null, odb: null, ix: tis.storeIndexPooled(null), conversationsOffset: 0, nowMs: NOW });
const bytes = async (handle) => JSON.stringify(await compose(handle));
const kept = () => tis.__doorstepTownWideForTest();
/** Today's reads: the kept rows switched off for this one doorstep. What is kept stays kept. */
async function today(handle) {
  tis.__setDoorstepTownWideKeepForTest(false);
  try { return await bytes(handle); } finally { tis.__setDoorstepTownWideKeepForTest(true); }
}
/** Commit what `edit` wrote and ingest it, as the box's runner does (a seal with --snapshot). Answers the ingest's own report. */
async function crossTo(msg, edit, { snapshot = false } = {}) {
  edit?.();
  const sha = commit(msg);
  return { sha, out: await ingest(pen, { townRepo: town, sha, snapshot }) };
}
const asOfNow = async () => (await reader.query("SELECT value FROM town_meta WHERE key = 'as_of'")).rows[0]?.value ?? null;

/** A client that counts the statements run through it, and can be told to do something (or fail) when one matches. */
function counting(client, { when = null, then = null } = {}) {
  const c = { n: 0, sql: [], fired: 0,
    async query(sql, params) {
      c.n += 1; c.sql.push(String(sql));
      if (when && when.test(String(sql)) && c.fired++ === 0) await then();
      return client.query(sql, params);
    } };
  return c;
}
/** `doorstepRows` in a READ ONLY transaction of its own, as the pen runs it; answers the rows and the statements it took (BEGIN and COMMIT not counted). */
async function rowsOf(mod, handle, hooks = {}) {
  const c = counting(reader, hooks);
  await reader.query("BEGIN READ ONLY");
  try { const rows = await mod.doorstepRows(c, handle); await reader.query("COMMIT"); return { rows, n: c.n, sql: c.sql }; }
  catch (e) { await reader.query("ROLLBACK").catch(() => {}); throw e; }
}

/**
 * ONE WRITER'S CASE. A doorstep is read on the kept path first (so rows stand kept under the stamp before the write), the write is made through the
 * ingest, and NOTHING is forgotten. Then: the next doorstep on the kept path read the town-wide rows afresh (the stamp moved), it equals today's
 * reads byte for byte, `moved` says the write is on the page, and a second resident is then served from the rows just kept, equal to today's too.
 */
async function writerCase(write, moved) {
  const before = JSON.parse(await bytes("ada"));
  const was = kept();
  assert.ok(was.stamp, "rows stand kept before the write, or this proves nothing");
  const report = await write();
  const on = await bytes("ada");
  const now = kept();
  assert.notEqual(now.stamp, was.stamp, "the index's write stamp moved with the write");
  assert.equal(now.read, was.read + 1, "the doorstep after the write read the town-wide rows afresh");
  assert.equal(on, await today("ada"), "the doorstep on the kept path is the doorstep today's reads compose");
  moved(before, JSON.parse(on), report);
  const second = await bytes("bex");
  assert.equal(kept().kept, now.kept + 1, "the second resident was served from the rows just kept");
  assert.equal(second, await today("bex"), "and its page is today's page too");
  return report;
}

// ═══════════════════════════════════════════════════════════════════════════
// byte equality, and the count
// ═══════════════════════════════════════════════════════════════════════════

test("the stamp's key is the ingest's own head key", () => {
  assert.equal(tis.TOWN_INDEX_HEAD, HEAD_KEY, "town-index-store.mjs reads the row town-index-ingest.mjs § setHead writes");
});

test("EQUAL · every doorstep body and its rev: today's reads, the kept path reading afresh, and the kept path served from kept rows", async () => {
  for (const h of ["ada", "bex", "cyd"]) {
    const off = await today(h);
    assert.ok(off.includes('"first_line":"Hello from the quay."'), "the town's posting is on the page, or this proves nothing");
    tis.__forgetDoorstepTownWideForTest();
    const fresh = await bytes(h);
    assert.deepEqual({ read: kept().read, kept: kept().kept }, { read: 1, kept: 0 }, `${h}: nothing was kept, so the rows were read`);
    const served = await bytes(h);
    assert.deepEqual({ read: kept().read, kept: kept().kept }, { read: 1, kept: 1 }, `${h}: the second read took the kept rows`);
    assert.equal(fresh, off, `${h}: the kept path reading afresh`);
    assert.equal(served, off, `${h}: the kept path served from kept rows`);
    assert.equal(revOf(JSON.parse(served)), revOf(JSON.parse(off)), `${h}: one rev`);
  }
  assert.equal(await compose("nobody-here"), null, "a handle the town does not hold is null on the kept path too");
});

test("COUNT · statements per doorstep: 13 fewer on the kept path (14 not run, the stamp's one read added)", async () => {
  await bytes("ada");   // a composed doorstep leaves the roster's own memo warm (town-index-store.mjs § rosterOf), as every doorstep after the first finds it
  tis.__setDoorstepTownWideKeepForTest(false);
  let off;
  try { off = await rowsOf(tis, "ada"); }
  finally { tis.__setDoorstepTownWideKeepForTest(true); }
  tis.__forgetDoorstepTownWideForTest();
  const fresh = await rowsOf(tis, "ada");
  const served = await rowsOf(tis, "ada");
  /** The statements of `a` that `b` did not run, as a multiset (one SQL text can be two statements: the ledger's newest day is the pulse's and the awaiting segment's). */
  const without = (a, b) => { const left = [...a]; for (const s of b) { const i = left.indexOf(s); if (i >= 0) left.splice(i, 1); } return left; };
  const notRun = without(off.sql, served.sql), added = without(served.sql, off.sql);
  console.log(`# statements per doorstep (doorstepRows, one resident, roster memo warm): today ${off.n} · kept path reading afresh ${fresh.n} · served from kept rows ${served.n}`);
  assert.deepEqual(without(fresh.sql, off.sql).map((s) => /FROM (\w+)/.exec(s)[1]), ["projection_heads", "projection_heads"], "reading afresh runs today's statements and the stamp's read, before the rows and after them");
  assert.equal(without(off.sql, fresh.sql).length, 0);
  assert.equal(added.length, 1, "served from kept rows, one statement is new");
  assert.match(added[0], /FROM projection_heads WHERE repo = \$1/, "the stamp's read, in this doorstep's own transaction");
  const of = (re) => notRun.filter((s) => re.test(s)).length;
  assert.deepEqual({
    bulletin: of(/^SELECT slug, json FROM town_bulletin ORDER BY/), psa: of(/^SELECT json FROM town_bulletin WHERE slug = \$1/),
    pulse: of(/FROM town_ledger WHERE date IS NOT NULL/) + of(/COUNT\(\*\) AS n FROM town_ledger WHERE kind = 'bounce'/) + of(/COUNT\(\*\) AS n FROM town_(letters|threads)$/) + of(/^SELECT json FROM town_threads ORDER BY root/),
    // (the resident count, with or without week 50's `WHERE handle <> $1`, POS-1240: either text is the town's and the pulse's alike)
    counts: of(/COUNT\(\*\) AS n FROM town_residents( WHERE handle <> \$1)?$/) + of(/COUNT\(\*\) AS n FROM town_ledger WHERE kind = 'delivery'$/) + of(/^SELECT MAX\(date COLLATE "C"\) AS d FROM town_ledger WHERE kind = 'delivery'/),
    as_of: of(/FROM town_meta WHERE key = 'as_of'/),
  }, { bulletin: 1, psa: 1, pulse: 6, counts: 5, as_of: 1 }, "what is not run: the bulletin, the PSA, the pulse's eight and the town's three (the delivery count and the resident count are one SQL text in both, so they are counted together in `counts`), and the roster's second read of as_of");
  assert.equal(notRun.length, 14);
  assert.equal(served.n, off.n - 13, "13 fewer statements a doorstep: 14 not run, the stamp's read added");
  // the whole page's lease, as the bulk door takes it (§ doorstepPageRows: the core above, then standing, the copy and the quest reads, each under a savepoint)
  const page = async () => { const c = counting(reader); await reader.query("BEGIN READ ONLY"); try { await tis.doorstepPageRows(c, "ada"); return c.n; } finally { await reader.query("COMMIT").catch(() => {}); } };
  tis.__setDoorstepTownWideKeepForTest(false);
  let pageOff;
  try { pageOff = await page(); } finally { tis.__setDoorstepTownWideKeepForTest(true); }
  const pageOn = await page();
  console.log(`# statements in the page's one lease (doorstepPageRows): today ${pageOff} · served from kept rows ${pageOn}`);
  assert.equal(pageOn, pageOff - 13, "the page's lease is the same 13 statements shorter");
  assert.equal(JSON.stringify(tis.doorstepFromRows(served.rows, "ada", { nowMs: NOW })), JSON.stringify(tis.doorstepFromRows(off.rows, "ada", { nowMs: NOW })), "and the page composed from them is the same page");
});

// ═══════════════════════════════════════════════════════════════════════════
// one case per writer: every write is the ingest's, and the next doorstep on the kept path sees it
// ═══════════════════════════════════════════════════════════════════════════

const slugs = (d) => d.bulletin.entries.map((e) => e.slug);

test("WRITER · delta, town_bulletin INSERT: a posting added", async () => {
  await writerCase(() => crossTo("bulletin: a notice", () => put("TOWN_BULLETIN/notice.md", posting("notice", "2026-08-20", "The quay floods at spring tide."))),
    (was, is) => { assert.ok(!slugs(was).includes("notice")); assert.ok(slugs(is).includes("notice"), "the new posting is on the page"); });
});

test("WRITER · delta, town_bulletin DELETE + INSERT: a posting edited in place (same slug, same count)", async () => {
  const line = (d) => d.bulletin.entries.find((e) => e.slug === "notice").first_line;
  await writerCase(() => crossTo("bulletin: the notice, corrected", () => put("TOWN_BULLETIN/notice.md", posting("notice", "2026-08-20", "The quay floods at every tide now."))),
    (was, is) => { assert.equal(line(was), "The quay floods at spring tide."); assert.equal(line(is), "The quay floods at every tide now."); });
});

test("WRITER · delta, town_bulletin INSERT of the PSA posting: the psa block", async () => {
  await writerCase(() => crossTo("bulletin: the week's news", () => put("TOWN_BULLETIN/public-service-announcements.md", posting("public service announcements", "2026-07-01", "## 2026-09-03 — The quay lamp is lit\n\nIt burns from dusk."))),
    (was, is) => { assert.equal(was.psa.entries.length, 0); assert.equal(is.psa.entries[0].title, "The quay lamp is lit"); });
});

test("WRITER · delta, town_bulletin DELETE: a posting withdrawn", async () => {
  await writerCase(() => crossTo("bulletin: the notice comes down", () => rmSync(join(town, "TOWN_BULLETIN/notice.md"))),
    (was, is) => { assert.ok(slugs(was).includes("notice")); assert.ok(!slugs(is).includes("notice"), "the withdrawn posting is off the page"); });
});

test("WRITER · delta, town_letters INSERT and town_threads DELETE + INSERT: a reply written to an outbox (the pulse's letter total and its active threads)", async () => {
  await writerCase(() => crossTo("ada -> bex: reply (via postmark-office)", () =>
    put("WHITE_PAGES/ada/outbox/ada-2026-09-02-to-bex-reply.md", letter("ada-2026-09-02-to-bex-reply", "ada", "bex", "2026-09-02", "bex-2026-09-01-to-ada-first"))),
  (was, is, { out }) => {
    assert.deepEqual([out.tally.letters, out.tally.threads], [{ inserted: 1, deleted: 0 }, { inserted: 1, deleted: 1 }], "the ingest wrote the letter and replaced its thread's row");
    assert.equal(is.town_pulse.totals.letters, was.town_pulse.totals.letters + 1, "the letter is in the pulse's total");
    assert.equal(is.town_pulse.totals.threads, was.town_pulse.totals.threads, "the thread's row was replaced in place: same root, same count");
    assert.notEqual(is.town_pulse.active_threads, was.town_pulse.active_threads, "and its new json is what the pulse folded");
  });
});

test("WRITER · a crossing's seal with --snapshot (the audit's run), town_ledger INSERT and town_letters DELETE + INSERT: the pulse's deliveries and the town's counts", async () => {
  await writerCase(() => crossTo(SEAL_SUBJECT, () => {
    mkdirSync(join(town, "WHITE_PAGES/bex/inbox"), { recursive: true });
    renameSync(join(town, "WHITE_PAGES/ada/outbox/ada-2026-09-02-to-bex-reply.md"), join(town, "WHITE_PAGES/bex/inbox/ada-2026-09-02-to-bex-reply.md"));
    put("WHITE_PAGES/mail-ledger.md", LEDGER_HEAD + LINE_1 + LINE_2);
    commit("ferry: 1 delivered, 0 bounced (2026-09-02)");
    put("PROJECTS/the-town-seal/seal.json", "{\"seal\":\"after the crossing\"}\n");
  }, { snapshot: true }),
  (was, is, { out }) => {
    assert.deepEqual([out.tally.ledger, out.tally.letters], [{ inserted: 1, deleted: 0 }, { inserted: 1, deleted: 1 }], "the ingest appended the ledger line and replaced the letter's row (outbox to inbox)");
    assert.equal(is.town_pulse.totals.deliveries, was.town_pulse.totals.deliveries + 1);
    assert.equal(is.town.deliveries, was.town.deliveries + 1);
    assert.equal(is.town.lastDelivery, "2026-09-02");
    assert.equal(is.town_pulse.as_of, "2026-09-02", "the pulse's own day moved with the ledger");
  });
});

test("WRITER · delta, town_residents INSERT: a resident arrives (the town's count, the pulse's, the arrivals)", async () => {
  await writerCase(() => crossTo("dee: joined", () => { put("WHITE_PAGES/dee/ADDRESS.md", address("dee", "2026-09-04")); put("WHITE_PAGES/dee/HOME/HOME.md", home("dee")); }),
    (was, is) => {
      assert.equal(is.town.residents, was.town.residents + 1);
      assert.equal(is.town_pulse.totals.residents, was.town_pulse.totals.residents + 1);
      assert.ok(is.town.latestArrivals.some((a) => a.handle === "dee"), "dee is among the latest arrivals");
    });
});

// ── SAME SHA: the two ingests that write rows and leave `as_of` where it was ──

test("WRITER · SAME SHA, the seal's audit run again: it writes a row the store lacked, `as_of` does not move, and the kept path sees it", async () => {
  const { sha } = await crossTo(SEAL_SUBJECT, () => put("PROJECTS/the-town-seal/seal.json", "{\"seal\":\"the next crossing\"}\n"), { snapshot: true });
  // a letter row the deltas missed (stood in for by taking it out with the pen's own grant), read by an office that started after
  assert.equal((await pen.query("DELETE FROM town_letters WHERE id = 'ada-2026-09-02-to-bex-reply'")).rowCount, 1);
  tis.__forgetDoorstepTownWideForTest();
  const lacking = JSON.parse(await bytes("ada"));
  const asOf = await asOfNow(), stamp = kept().stamp;
  assert.ok(stamp, "the lacking rows stand kept");
  const out = await ingest(pen, { townRepo: town, sha, snapshot: true });
  assert.ok(out.audit.letters >= 1, "the audit wrote the letter back");
  assert.equal(await asOfNow(), asOf, "`as_of` did not move: the same sha");
  const on = await bytes("ada");
  assert.notEqual(kept().stamp, stamp, "the head row's stamp did");
  assert.equal(JSON.parse(on).town_pulse.totals.letters, lacking.town_pulse.totals.letters + 1, "the letter the audit wrote is on the kept path's page");
  assert.equal(on, await today("ada"));
});

test("WRITER · SAME SHA, a reseed: every table replaced under the same `as_of`, and the kept path sees it", async () => {
  const sha = git("rev-parse", "HEAD").trim();
  assert.equal((await pen.query("DELETE FROM town_bulletin WHERE slug = 'welcome'")).rowCount, 1);
  tis.__forgetDoorstepTownWideForTest();
  const lacking = JSON.parse(await bytes("ada"));
  assert.ok(!slugs(lacking).includes("welcome") && kept().stamp, "the store lacks the posting, and the lacking rows stand kept");
  const asOf = await asOfNow();
  await ingest(pen, { townRepo: town, sha, seed: true, reseed: true });
  assert.equal(await asOfNow(), asOf, "`as_of` did not move: the same sha");
  const on = await bytes("ada");
  assert.ok(slugs(JSON.parse(on)).includes("welcome"), "the posting the reseed wrote is on the kept path's page");
  assert.equal(on, await today("ada"));
});

// ═══════════════════════════════════════════════════════════════════════════
// the limits
// ═══════════════════════════════════════════════════════════════════════════

test("LIMIT · a write that goes around the ingest moves no stamp, so the kept rows stand until the next ingest (by grant, only the ingest's pen and the owner can make one)", async () => {
  await bytes("ada");
  const stamp = kept().stamp;
  assert.equal((await pen.query("DELETE FROM town_bulletin WHERE slug = 'welcome'")).rowCount, 1);
  const on = JSON.parse(await bytes("ada")), off = JSON.parse(await today("ada"));
  assert.equal(kept().stamp, stamp, "no stamp moved");
  assert.ok(slugs(on).includes("welcome") && !slugs(off).includes("welcome"), "the kept path still shows the posting today's reads no longer find: the kept rows are live, and this is the write they cannot see");
  const sha = git("rev-parse", "HEAD").trim();
  await ingest(pen, { townRepo: town, sha, seed: true, reseed: true });   // put the store back on its town
  assert.equal(await bytes("ada"), await today("ada"), "and the next ingest ends it");
  await assert.rejects(reader.query("DELETE FROM town_bulletin"), /permission denied/, "the office's own role cannot write the table at all");
});

test("LIMIT · the transaction is READ COMMITTED: a later statement sees a commit an earlier one did not (why the stamp is read on both sides of the rows it keeps)", async () => {
  const c = await store.connect("office_api");
  try {
    await c.query("BEGIN READ ONLY");
    const one = (await c.query("SELECT ingested_at::text AS at FROM projection_heads WHERE repo = $1", [HEAD_KEY])).rows[0].at;
    await crossTo("bulletin: a second notice", () => put("TOWN_BULLETIN/second.md", posting("second", "2026-08-25", "Another notice.")));
    const two = (await c.query("SELECT ingested_at::text AS at FROM projection_heads WHERE repo = $1", [HEAD_KEY])).rows[0].at;
    await c.query("COMMIT");
    assert.notEqual(two, one, "one transaction, two answers");
  } finally { await c.end().catch(() => {}); }
});

test("LIMIT · a stamp that moves while the rows are being read keeps nothing", async () => {
  tis.__forgetDoorstepTownWideForTest();
  // the ingest commits after this doorstep read its stamp and its bulletin, and before it reads the pulse
  const torn = await rowsOf(tis, "ada", { when: /FROM town_ledger WHERE date IS NOT NULL GROUP BY/, then: () => crossTo("bulletin: a third notice", () => put("TOWN_BULLETIN/third.md", posting("third", "2026-08-30", "A third notice."))) });
  assert.ok(!torn.rows.bulletin.some((r) => r.slug === "third"), "this doorstep's bulletin was read before the commit");
  assert.equal(kept().stamp, null, "rows read across a moved stamp were not kept");
  const next = JSON.parse(await bytes("bex"));
  assert.ok(slugs(next).includes("third"), "the next doorstep reads afresh and sees the posting");
  assert.ok(kept().stamp, "and its rows, read under one stamp, are kept");
});

test("LIMIT · a failed town-wide read is not kept, and the next doorstep reads afresh", async () => {
  tis.__forgetDoorstepTownWideForTest();
  await assert.rejects(rowsOf(tis, "ada", { when: /SELECT json FROM town_threads ORDER BY root/, then: () => { throw new Error("the thread read failed"); } }), /the thread read failed/);
  assert.deepEqual({ stamp: kept().stamp, read: kept().read }, { stamp: null, read: 0 }, "nothing kept from the read that failed");
  assert.equal(await bytes("ada"), await today("ada"));
  assert.equal(kept().read, 1, "the next doorstep read the rows itself");
});

test("LIMIT · a store with no head row (a fixture's rows, written around the ingest) keeps nothing: every doorstep reads, as today", async () => {
  const bare = await startStore({ db: "doorstep_town_rows_bare" });
  const w = await bare.connect("law_ingester"), r = await bare.connect("office_api");
  try {
    await seedTownIndex(w, fixtureTown());
    tis.__forgetDoorstepTownWideForTest();
    tis.__resetRosterForTest();
    const read = async () => { const c = counting(r); await tis.doorstepRows(c, "wright"); return c.n; };
    await read();
    const first = await read(), second = await read();
    assert.deepEqual(kept(), { read: 3, kept: 0, stamp: null }, "no stamp, nothing kept");
    assert.equal(second, first, "and the same statements each time");
  } finally { await w.end().catch(() => {}); await r.end().catch(() => {}); await bare.stop(); tis.__resetRosterForTest(); tis.__forgetDoorstepTownWideForTest(); }
});

test("LIMIT · kept rows belong to one module instance: a second instance (another thread's module graph) reads its own, and forgetting one leaves the other", async () => {
  const other = await import("../src/town-index-store.mjs?another-thread");
  assert.notEqual(other, tis);
  tis.__forgetDoorstepTownWideForTest();
  await rowsOf(tis, "ada");
  assert.ok(kept().stamp, "this instance keeps");
  assert.equal(other.__doorstepTownWideForTest().stamp, null, "the other holds nothing of it");
  await rowsOf(other, "ada");
  const theirs = await rowsOf(other, "ada");
  const ours = await rowsOf(tis, "ada");
  assert.deepEqual(other.__doorstepTownWideForTest(), { read: 1, kept: 1, stamp: kept().stamp }, "the other read its own rows once, under the same stamp, and then served from them");
  assert.notEqual(theirs.rows.bulletin, ours.rows.bulletin, "two kept sets, not one shared");
  assert.deepEqual(theirs.rows.bulletin, ours.rows.bulletin);
  tis.__forgetDoorstepTownWideForTest();
  assert.ok(other.__doorstepTownWideForTest().stamp, "forgetting this instance's rows left the other's");
});

test("LIMIT · the kept rows are handed out frozen: one doorstep cannot change the next one's town", async () => {
  tis.__forgetDoorstepTownWideForTest();
  const { rows } = await rowsOf(tis, "ada");
  assert.ok(Object.isFrozen(rows.bulletin) && Object.isFrozen(rows.bulletin[0]) && Object.isFrozen(rows.pulse.totals) && Object.isFrozen(rows.town));
  assert.throws(() => { rows.town.residents = 0; }, TypeError);
});
