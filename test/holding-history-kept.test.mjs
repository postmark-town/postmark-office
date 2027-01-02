// holding-history-kept.test.mjs — the town's holding history is read once and kept while nothing is added to it, and a take shows at once all the same (POS-2167).
//
// Every act and every look asks who holds what. Each read every take, give and set-down there has ever been; now each asks whether any row was added, and takes the
// rows in hand if none was. On a real Postgres, since the question is whether ITS answers can be trusted: `yardstick` is the whole reading, made afresh beside every ask.
//
// FLIPS (each reds the test named):
//   · guard-reads.mjs § ATTACHMENT_STAMP_SQL: the count taken out, the newest id left        → SAVED LATE
//   · world2-guards.mjs § holdingHistory: the words read after the rows                       → BETWEEN THE QUESTION AND THE ROWS
//   · world2-guards.mjs § holdingHistory: never compare the words (`kept` whenever there is one) → A TAKE SHOWS AT ONCE
//   · world2-guards.mjs § holdingHistory: never keep                                            → READ ONCE
//   · world2-guards.mjs § holdingHistory: keep without words                                  → WITHOUT WORDS
//   · guard-reads.mjs § ATTACHMENT_STAMP_SQL: the table's own file left out                  → ANOTHER TABLE
//
//   node --test test/holding-history-kept.test.mjs

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { startStore } from "./helpers/embedded-store.mjs";
import * as port from "../world2/tools/guard-reads.mjs";

const store = await startStore({ db: "holding_history" });
const skip = store.skip ?? false;
const owner = skip ? null : await store.connect("world2_owner"), other = skip ? null : await store.connect("world2_owner"), reader = skip ? null : await store.connect("office_api");
after(async () => { for (const c of [owner, other, reader]) await c?.end().catch(() => {}); await store.stop(); });
process.env.WORLD2_PG = "1";
process.env.WORLD2_PG_URL = "postgres://the-reader-below-is-used-and-this-is-never-dialled";
const guards = await import("../src/world2-guards.mjs");
const { holdingsOf } = await import("../src/world-hold.mjs");

const asked = [];             // what the guards' reader was asked: "words" or "rows"
let between = null;           // run once, after the words and before the rows
const client = { query: async (sql, args) => {
  const words = sql === port.ATTACHMENT_STAMP_SQL;
  if (!words && between) { const f = between; between = null; await f(); }
  asked.push(words ? "words" : "rows");
  return reader.query(sql, args);
} };
guards.useGuardReader((fn) => fn(client));
const put = (c, action, actor, thing, holder, at = null) => c.query("INSERT INTO acts (at, crossing, actor, action, object, class, payload, household) VALUES (coalesce($6::timestamptz, clock_timestamp()), 300, $1, $2, $3, 'holding', $4, $5)",
  [actor, action, thing, JSON.stringify({ thing, holder, previous_holder: null, made_by: "x", policy: action === "drop" ? "detach" : "cascade" }), `hh:${actor}`, at]);
const yardstick = async () => port.attachmentsFromRows(await port.pgAttachmentRows(reader, {})).rows;
/** Ask as a plain read and as a guard; both must be the whole reading, row for row. Answers what the store was asked for. */
const ask = async (say) => {
  const want = await yardstick();
  asked.length = 0;
  assert.deepEqual(await guards.storeAttachmentRows(), want, `${say}: the read`);
  const first = [...asked];
  assert.deepEqual(await guards.guardedAttachments(), want, `${say}: the guard`);
  return first;
};
const holds = async (who) => holdingsOf(await guards.storeAttachmentRows(), who);

test("READ ONCE: with nothing added, an ask puts one small question and reads no row again; and says, walks and marks are nothing added", { skip }, async () => {
  assert.deepEqual(await ask("an empty town"), ["words", "rows"]);
  await put(owner, "take", "ann", "x/cup", "ann");
  await put(owner, "take", "bo", "x/bell", "bo");
  assert.deepEqual(await ask("two takes"), ["words", "rows"]);
  for (const [action, cls] of [["say", "voice"], ["walk", "movement"], ["withdraw", "mark"]])
    await owner.query("INSERT INTO acts (at, crossing, actor, action, object, class, payload, household) VALUES (now(), 300, 'ann', $1, 'x/y', $2, '{}', 'hh:ann')", [action, cls]);
  for (let i = 0; i < 3; i++) assert.deepEqual(await ask("again"), ["words"]);
  assert.equal(await guards.storeAttachmentRows(), await guards.guardedAttachments(), "the very same rows, shared");
});

test("A TAKE SHOWS AT ONCE, and a give, a set-down and one taken again: to the ask right after it", { skip }, async () => {
  assert.deepEqual(await holds("cy"), []);
  await put(owner, "take", "cy", "x/hat", "cy");
  assert.deepEqual(await holds("cy"), ["x/hat"]);
  await put(owner, "give", "cy", "x/hat", "ann");
  assert.deepEqual([await holds("cy"), await holds("ann")], [[], ["x/cup", "x/hat"]]);
  await put(owner, "drop", "ann", "x/cup", "ann");
  assert.deepEqual(await holds("ann"), ["x/hat"]);
  await put(owner, "take", "ann", "x/cup", "ann");
  assert.deepEqual(await holds("ann"), ["x/cup", "x/hat"], "in the order the things first appear, as ever");
  assert.deepEqual(await ask("after them"), ["words"]);
});

test("SAVED LATE under an earlier id: an act still open while a later one is read is seen as soon as it is saved", { skip }, async () => {
  await other.query("BEGIN");
  await put(other, "take", "dee", "x/early", "dee"); // it has its id, and nobody can see it yet
  await put(owner, "take", "dee", "x/late", "dee");
  assert.deepEqual(await holds("dee"), ["x/late"]);
  await other.query("COMMIT");
  assert.deepEqual(await holds("dee"), ["x/early", "x/late"]);
  await ask("the late one in");
  await other.query("BEGIN");
  await put(other, "take", "dee", "x/never", "dee");
  await other.query("ROLLBACK");
  assert.deepEqual(await ask("one that was never saved"), ["words"]);
});

test("BETWEEN THE QUESTION AND THE ROWS: an act saved just then is in no kept rows without being asked for again", { skip }, async () => {
  await put(owner, "take", "eve", "x/one", "eve");
  between = () => put(owner, "take", "eve", "x/two", "eve");
  assert.deepEqual(await holds("eve"), ["x/one", "x/two"], "the rows were read after it");
  asked.length = 0;
  await guards.storeAttachmentRows();
  assert.deepEqual(asked, ["words", "rows"], "the words were from before it, so the next ask reads again");
  assert.deepEqual(await ask("and then they are kept"), ["words"]);
});

test("the answer up to an instant, and the acts above a base, are what they were", { skip }, async () => {
  const all = await yardstick(), mid = Date.parse(all[Math.floor(all.length / 2)].born_at);
  assert.deepEqual(await guards.storeAttachmentRows({ until: mid }), all.filter((r) => Date.parse(r.born_at) <= mid));
  assert.deepEqual(await guards.guardedAttachments({ until: mid }), all.filter((r) => Date.parse(r.born_at) <= mid));
  const base = Number(all[2].act_id);
  assert.deepEqual(await guards.storeAttachmentRows({ afterId: base }), port.attachmentsFromRows(await port.pgAttachmentRows(reader, { afterId: base })).rows);
  assert.deepEqual(await ask("neither was kept in its place"), ["words"]);
});

test("the shared rows cannot be changed by one who was handed them", { skip }, async () => {
  const rows = await guards.storeAttachmentRows();
  assert.throws(() => rows.push({}), TypeError);
  assert.throws(() => { rows[0].entity = "somebody"; }, TypeError);
});

test("WITHOUT WORDS from the store every ask reads the whole history, and what was kept before stays", { skip }, async () => {
  const undo = guards.useGuardReader((fn) => fn({ query: async (sql, args) => { if (sql === port.ATTACHMENT_STAMP_SQL) { asked.push("no words"); throw new Error("refused (test)"); } asked.push("rows"); return reader.query(sql, args); } }));
  try {
    for (let i = 0; i < 2; i++) { const want = await yardstick(); asked.length = 0; assert.deepEqual(await guards.storeAttachmentRows(), want); assert.deepEqual(asked, ["no words", "rows"]); }
  } finally { undo(); }
  assert.deepEqual(await ask("and the rows kept from before are kept still"), ["words"]);
  // a store that has failed: the reason told is the first, not that the transaction was aborted
  const broken = guards.useGuardReader(async (fn) => { await reader.query("BEGIN READ ONLY"); try { return await fn({ query: (sql, args) => (sql === port.ATTACHMENT_STAMP_SQL ? reader.query("SELECT 1 / 0") : reader.query(sql, args)) }); } finally { await reader.query("ROLLBACK"); } });
  try { await assert.rejects(guards.storeAttachmentRows(), /division by zero/); } finally { broken(); }
});

test("THE QUESTION is answered by the class index, never a scan of acts; and nobody can change or take away a row under it", { skip }, async () => {
  await owner.query("SET enable_seqscan = off");
  const plan = (await owner.query(`EXPLAIN (COSTS OFF) ${port.ATTACHMENT_STAMP_SQL}`)).rows.map((r) => r["QUERY PLAN"]).join("\n");
  assert.match(plan, /acts_class_idx/, plan);
  assert.doesNotMatch(plan, /Seq Scan on acts/, plan);
  await assert.rejects(owner.query("UPDATE acts SET actor = 'x' WHERE class = 'holding'"), /append-only/);
  await assert.rejects(owner.query("DELETE FROM acts WHERE class = 'holding'"), /append-only/);
});

test("ANOTHER TABLE with as many rows and the same ids is not taken for this one", { skip }, async () => {
  await ask("the rows of before are kept");
  const was = (await owner.query("SELECT count(*)::int AS n, max(id)::int AS top FROM acts WHERE class = 'holding'")).rows[0];
  await owner.query("TRUNCATE acts CASCADE");
  await owner.query("SELECT setval(pg_get_serial_sequence('acts', 'id'), $1)", [was.top - was.n]);
  for (let i = 0; i < was.n; i++) await put(owner, "take", "zed", `y/thing-${i}`, "zed");
  assert.deepEqual((await owner.query("SELECT count(*)::int AS n, max(id)::int AS top FROM acts WHERE class = 'holding'")).rows[0], was, "the premise: as many, and the same newest id");
  assert.equal((await holds("zed")).length, was.n);
  await ask("the new table's");
});
