// pos-2232-ledger-indexes.test.mjs — a doorstep finds its lines of the mail ledger, and does not read the ledger (POS-2232).
//
// THE WORDS: "the mail ledger has no index on sender or recipient, so every doorstep reads the whole ledger twice just to count letters sent and received."
//
//   111_town_ledger_by_resident.sql   the two counts and the ledger's newest day are answered from an index
//
// Held: (1) the doorstep's OWN statements, taken from the real read and bound as it binds them, scan the ledger without the file's indexes and name them
// with it; (2) every answer is the same with and without; (3) the file can be applied twice, and its probe tells; (4) the way
// back in the file's head gives up behind a reader, changes nothing, lets the readers behind it go, and works when tried again.
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --import ./test/helpers/world-pins-env.mjs --test test/pos-2232-ledger-indexes.test.mjs

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixtureTown } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { doorstepRows } from "../src/town-index-store.mjs";
import { LANDED } from "../world2/tools/migrations-landed.mjs";

const FILE = "111_town_ledger_by_resident.sql", SQL = readFileSync(new URL(`../world2/schema/${FILE}`, import.meta.url), "utf8");
const INDEXES = ["town_ledger_delivered_to", "town_ledger_delivered_from", "town_ledger_day"];
let IX, owner, api;

before(async () => {
  IX = await indexStore(fixtureTown(), { db: "pos2232_ledger" });
  owner = await IX.store.connect("world2_owner"); api = await IX.store.connect("office_api");
  // a ledger of some size, with a few lines of wright's in it, a bounce of theirs, and a line with no day
  await owner.query(`INSERT INTO town_ledger (seq, kind, date, id, from_h, to_h, json, digest)
    SELECT 1000 + i, CASE WHEN i % 997 = 0 THEN 'bounce' ELSE 'delivery' END, CASE WHEN i % 5000 = 0 THEN NULL ELSE to_char(date '2026-06-12' + (i / 200), 'YYYY-MM-DD') END, 'l' || i,
      CASE WHEN i % 997 = 0 OR i % 1500 = 0 THEN 'wright' ELSE 'r' || (i * 7 % 300) END, CASE WHEN i % 700 = 0 THEN 'wright' ELSE 'r' || (i % 300) END, '{}', md5(i::text)
    FROM generate_series(1, 20000) i`);
  // the head row, so that the town-wide reads are kept after the first page (POS-2088) and what is left is the resident's own
  await owner.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('town-index', 'fixturesha000000000000000000000000000000', now()) ON CONFLICT (repo) DO UPDATE SET sha = EXCLUDED.sha");
});
after(async () => { for (const c of [api, owner]) await c?.end().catch(() => {}); await IX?.stop(); });

const drop = async () => { await owner.query(`DROP INDEX IF EXISTS ${INDEXES.join(", ")}`); await owner.query("VACUUM ANALYZE town_ledger"); };
const apply = async () => { await owner.query(SQL); await owner.query("VACUUM ANALYZE town_ledger"); };
const landed = async () => (await owner.query(`SELECT (${LANDED[FILE].probe}) AS landed`)).rows[0].landed;

/** What one doorstep asks of the ledger, as it asks it: `[{ text, params }]`. The page is read once before, so the town-wide rows are already in hand. */
async function asked(handle) {
  const seen = [];
  const q = { query: (text, params = []) => { if (/\btown_ledger\b/.test(text)) seen.push({ text, params }); return api.query(text, params); } };
  await api.query("BEGIN READ ONLY");
  try { await doorstepRows(q, handle); seen.length = 0; const rows = await doorstepRows(q, handle); return { seen, rows }; } finally { await api.query("ROLLBACK"); }
}
const plan = async ({ text, params }) => (await owner.query(`EXPLAIN ${text}`, params)).rows.map((r) => r["QUERY PLAN"]).join("\n");

test("a doorstep's own reads of the ledger: each a scan of all of it before, each answered from an index after", async () => {
  await drop();
  const { seen } = await asked("wright");
  assert.equal(seen.length, 3, "received, sent, the newest day: " + JSON.stringify(seen.map((s) => s.text)));
  for (const s of seen) assert.match(await plan(s), /Seq Scan on town_ledger/, `without the indexes it reads the whole ledger: ${s.text}`);
  await apply();
  const named = new Set();
  for (const s of seen) {
    const p = await plan(s);
    assert.doesNotMatch(p, /Seq Scan on town_ledger/, `${s.text}\n${p}`);
    for (const i of INDEXES) if (p.includes(i)) named.add(i);
  }
  assert.deepEqual([...named].sort(), [...INDEXES].sort(), "each of the three is used, none is there for nothing");
});

test("the page's rows are the same with the indexes and without, for somebody with mail and for somebody with none", async () => {
  for (const h of ["wright", "limen", "postmaster"]) {
    await drop(); const without = (await asked(h)).rows;
    await apply(); const withThem = (await asked(h)).rows;
    assert.deepEqual(withThem, without, h);
  }
  const { rows } = await asked("wright");
  assert.ok(rows.counts.received > 20 && rows.counts.sent > 10, "the answer is a real one: " + JSON.stringify(rows.counts));
  assert.equal(rows.awaiting.newest, "2026-09-19", "the newest day of a line that has one");
});

test("the file can be applied twice, and its probe says whether it landed, each index counted", async () => {
  await drop();
  assert.equal(await landed(), false);
  await owner.query(SQL); await owner.query(SQL);
  assert.equal(await landed(), true);
  for (const i of INDEXES) { await owner.query(`DROP INDEX ${i}`); assert.equal(await landed(), false, `without ${i}`); await owner.query(SQL); }
});

/** The way back, as the file's own head spells it. */
const wayBack = () => { const i = SQL.indexOf("--   BEGIN;"), j = SQL.indexOf("--   COMMIT;", i); assert.ok(i > 0 && j > i, "the head spells the way back as one turn"); return SQL.slice(i, j + "--   COMMIT;".length).replace(/^--   /gm, ""); };

test("the way back, and the file: behind somebody who is in the way each gives up, changes nothing, and can be tried again", async () => {
  await owner.query(SQL);
  const back = wayBack();
  for (const [what, text] of [["the way back", back], ["the file", SQL.slice(SQL.lastIndexOf("\nBEGIN;"))]]) assert.match(text, /BEGIN;\s*SET LOCAL lock_timeout = '5s';/, `${what} has its limit, as its first statement`);
  const quick = back.replace("'5s'", "'300ms'");   // the same turn, so that the test needn't wait five seconds
  await api.query("BEGIN READ ONLY"); await api.query("SELECT count(*) FROM town_ledger");   // one reader, whose turn stays open
  const other = await IX.store.connect("office_api");
  try {
    const dropping = owner.query(quick).then(() => "dropped", (e) => e.code);
    await new Promise((r) => setTimeout(r, 100));
    const t = Date.now(), behind = other.query("SELECT count(*) FROM town_ledger");           // and one who comes after the DROP
    assert.equal(await dropping, "55P03", "it gives up (lock_not_available)");
    await behind; assert.ok(Date.now() - t < 5_000, "the reader behind it is let go");
    await owner.query("ROLLBACK");
    assert.equal(await landed(), true, "nothing was changed");
  } finally { await api.query("ROLLBACK"); await other.end(); }
  await owner.query(back);
  assert.equal(await landed(), false, "with nobody in the way it works");
  await owner.query(SQL);
});
