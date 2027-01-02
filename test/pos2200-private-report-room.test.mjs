// pos2200-private-report-room.test.mjs: migration 109, the store step under POS-2198. A private report may hold 3,000 characters and be about the
// filer's own household; who may read, file and move one stays as 084 made it. On a real Postgres with every migration; every row is invented.
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/pos2200-private-report-room.test.mjs

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startStore } from "./helpers/embedded-store.mjs";
import { LANDED } from "../world2/tools/migrations-landed.mjs";

const FILE = "109_private_report_room.sql", SQL = readFileSync(new URL(`../world2/schema/${FILE}`, import.meta.url), "utf8");
const store = await startStore({ db: "private_report_room" });
after(() => store.stop?.());
const skip = store.skip ?? false;

/** `fn` over one session of a role, which declares a household or the town's hand as the office's pen does. */
async function as(role, fn, { household = null, hand = false } = {}) {
  const c = await store.connect(role);
  try {
    if (household) await c.query("SELECT set_config('app.household_keys', $1, false)", [household]);
    if (hand) await c.query("SELECT set_config('app.report_hand', 'on', false)");
    return await fn(c);
  } finally { await c.end(); }
}
const owner = (sql, params) => as("world2_owner", async (c) => (await c.query(sql, params)).rows);
const run = () => as("world2_owner", (c) => c.query(SQL));
let n = 0;
/** Filed as the office files: its role, its household declared. */
const file = ({ body = "x", household = "hh:hearth", about = "hh:yonder" } = {}) => as("office_api", async (c) => (await c.query(
  `INSERT INTO reports (id, household, filed_by, about, about_household, body, filed_at, updated_at) VALUES ($1, $2, 'alpha', 'a', $3, $4, now(), now()) RETURNING id`,
  [`report/${String(++n).padStart(8, "0")}`, household, about, body])).rows[0].id, { household });
const seen = (o) => as("office_api", async (c) => (await c.query("SELECT id FROM reports ORDER BY id")).rows.map((r) => r.id), o);

const checks = async () => Object.fromEntries((await owner("SELECT conname, pg_get_constraintdef(oid) AS says FROM pg_constraint WHERE conrelid = 'public.reports'::regclass AND contype = 'c' ORDER BY 1")).map((r) => [r.conname, r.says]));
const mine = ([, says]) => /length\(body\)|about_household/.test(says);
/** Everything else about the table: who may do what, the row policies, the columns, the indexes, its other checks, its registry row. */
const rest = async () => ({
  table: await owner("SELECT relacl::text, relrowsecurity, relforcerowsecurity, relowner::regrole::text AS owner FROM pg_class WHERE oid = 'public.reports'::regclass"),
  policies: await owner("SELECT policyname, permissive, roles::text, cmd, qual, with_check FROM pg_policies WHERE tablename = 'reports' ORDER BY 1"),
  columns: await owner("SELECT attname, format_type(atttypid, atttypmod) AS type, attnotnull, attacl::text FROM pg_attribute WHERE attrelid = 'public.reports'::regclass AND attnum > 0 ORDER BY attnum"),
  indexes: await owner("SELECT indexdef FROM pg_indexes WHERE tablename = 'reports' ORDER BY 1"), triggers: await owner("SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.reports'::regclass ORDER BY 1"),
  checks: Object.entries(await checks()).filter((c) => !mine(c)), registry: await owner("SELECT * FROM registry WHERE object = 'reports'"),
});
const OLD_SIZE = "CHECK (length(body) BETWEEN 1 AND 600)", OLD_OTHER = "CHECK (household <> about_household)";
/** The table as 084 left it, its two checks under these names. */
async function asOf084(size = "reports_body_check", other = "reports_check") {
  await owner("TRUNCATE reports");
  for (const [name] of Object.entries(await checks()).filter(mine)) await owner(`ALTER TABLE reports DROP CONSTRAINT "${name}"`);
  await owner(`ALTER TABLE reports ADD CONSTRAINT "${size}" ${OLD_SIZE}`); await owner(`ALTER TABLE reports ADD CONSTRAINT "${other}" ${OLD_OTHER}`);
}
const landed = async () => (await owner(`SELECT (${LANDED[FILE].probe}) AS landed`))[0].landed;
const refused = (p, why) => assert.rejects(p, (e) => e.code === "23514", why);

test("3,000 characters are taken and 3,001 are not, by characters and not bytes; an empty report still isn't one", { skip }, async () => {
  await owner("TRUNCATE reports");
  await file({ body: "x".repeat(3000) }); await file({ body: "ä".repeat(3000) });
  await refused(file({ body: "x".repeat(3001) }), "3,001"); await refused(file({ body: "" }), "empty");
});

test("a report about one's own household is taken, and nobody else reads it: not another household, not one that is named, not an undeclared session, not another role", { skip }, async () => {
  await owner("TRUNCATE reports");
  const own = await file({ about: "hh:hearth", body: "y".repeat(3000) }), other = await file({ about: "hh:yonder" });
  assert.deepEqual(await seen({ household: "hh:hearth" }), [own, other]);
  for (const household of ["hh:yonder", "hh:third"]) assert.deepEqual(await seen({ household }), [], household);
  assert.deepEqual(await seen(), []); assert.deepEqual(await seen({ hand: true }), [own, other], "control: the town's hands");
  for (const role of ["snapshot_reader", "clearing_job"]) await assert.rejects(as(role, (c) => c.query("SELECT * FROM reports")), /permission denied/, role);
  await assert.rejects(as("office_api", (c) => c.query("INSERT INTO reports (id, household, filed_by, about, about_household, body, filed_at, updated_at) VALUES ('report/ffffffff', 'hh:yonder', 'a', 'a', 'hh:yonder', 'x', now(), now())"), { household: "hh:hearth" }), /row-level security/, "and nobody files for another household");
});

test("from 084 to 109, whatever the store called the two checks: only they change, a report already filed stays, and a second run changes nothing", { skip }, async () => {
  for (const names of [[], ["a name of its own", "Another-1"]]) {
    await asOf084(...names); const size = names[0] ?? "reports_body_check";
    await refused(file({ body: "x".repeat(601) }), "control: 084's length"); await refused(file({ about: "hh:hearth" }), "control: 084's other household");
    const kept = await file({ body: "x".repeat(600) }), before = await rest(); assert.equal(await landed(), false, "the probe doesn't say 084 is 109");
    await run();
    assert.deepEqual(await rest(), before); assert.deepEqual(Object.entries(await checks()).filter(mine), [[size, "CHECK (((length(body) >= 1) AND (length(body) <= 3000)))"]]);
    assert.deepEqual(await seen({ household: "hh:hearth" }), [kept]); assert.equal(await landed(), true);
    const oids = () => owner("SELECT oid::text, xmin::text FROM pg_constraint WHERE conrelid = 'public.reports'::regclass ORDER BY 1"), once = await oids();
    await run(); assert.deepEqual(await oids(), once, "the same constraints, not new ones that say the same"); assert.deepEqual(await rest(), before);
  }
});

test("a check it doesn't know, or no check on the length at all, stops it and changes nothing", { skip }, async () => {
  for (const [drop, add, says] of [["reports_body_check", "CHECK (length(body) BETWEEN 1 AND 900)", /a check this file does not know/], ["reports_check", "CHECK (household <> about_household OR asks IS NULL)", /a check this file does not know/], ["reports_body_check", null, /has 0 checks/]]) {
    await asOf084(); await owner(`ALTER TABLE reports DROP CONSTRAINT ${drop}`); if (add) await owner(`ALTER TABLE reports ADD CONSTRAINT ${drop} ${add}`);
    const before = await checks(); await assert.rejects(run(), says); assert.deepEqual(await checks(), before);
  }
  await asOf084(); await run();
});

test("the way back: the old checks return to a table they fit, and refuse whole where a longer report or one's own is filed", { skip }, async () => {
  const back = SQL.split("\n").filter((l) => /^-- {3}(BEGIN|COMMIT|SET LOCAL|ALTER TABLE)/.test(l)).map((l) => l.slice(5)).join("\n"); assert.equal(back.split("\n").length, 6, back); assert.match(back, /^BEGIN;\nSET LOCAL lock_timeout/, "it never waits without end on a report somebody is reading");
  for (const row of [{ body: "x".repeat(601) }, { about: "hh:hearth" }]) {
    await owner("TRUNCATE reports"); const id = await file(row), before = await checks();
    await refused(as("world2_owner", (c) => c.query(back))); assert.deepEqual(await checks(), before); assert.deepEqual(await seen({ household: "hh:hearth" }), [id]);
  }
  await owner("TRUNCATE reports"); await file(); await as("world2_owner", (c) => c.query(back));
  assert.deepEqual(Object.values(await checks()).filter((says) => mine(["", says])).sort(), ["CHECK (((length(body) >= 1) AND (length(body) <= 600)))", "CHECK ((household <> about_household))"]);
  await run(); assert.equal(await landed(), true);
});
