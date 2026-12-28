// pos-1544-awaiting-per-person.test.mjs — the awaiting view answers one row per person, says what new_inbound is, and an empty
// page names no rows (POS-1544, from POS-1947's agent run).
//
//   node --test test/pos-1544-awaiting-per-person.test.mjs
//
// WHAT AN AGENT SAW (live, 2026-12-28, the production MCP's own awaiting read): "summary counts all 900 conversations", the
// note "not new mail: whose letter came last, however old", and past the end a page saying "threads 462–462 of 462" with no row
// on it. And in source: the town law derives ONE ROW PER THREAD (tools/mail-state.mjs), so an old thread from a correspondent
// still read "they spoke last" after a newer, separate thread where the resident wrote last to the same person.
//
// THE CHECK IS THE TOWN'S OWN LAW. The threads below are invented letters run through the pinned town law (the clone's
// tools/mail-state.mjs, as awaiting-standing-reply.test.mjs runs it), and the Office's view is read over that law's answer: purely
// (queries.mjs § mailAwaitingOf), and through the real door (household-apex.mjs, read: "mail", view: "awaiting") over an embedded
// index store holding that answer, as the box holds it. Bounces and letters to several are the law's rows shaped by hand, where
// an invented ledger line would be the test's guess at a format.
// FLIPS: queries.mjs § peopleOf by thread instead of person → THE OLD BRANCH reds; the threads note's old range formatter → THE
// EMPTY PAGES red; the old NEW_INBOUND_NOTE → THE LEGACY NAME reds.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mailAwaitingOf, peopleOf, peopleSummaryOf, NEW_INBOUND_NOTE } from "../src/queries.mjs";
import { NO_TOWN, townModuleUrl } from "./fixture-paths.mjs";
import { emptyTown, putValues } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";

const lawUrl = townModuleUrl("tools", "mail-state.mjs");
const { mailState, parseLedger } = lawUrl ? await import(lawUrl).catch(() => ({})) : {};
const SKIP = NO_TOWN || (!mailState && "the town clone has no tools/mail-state.mjs");

// pena's invented correspondence, every letter delivered:
//   A  mosk wrote in June; pena never answered that thread                   → new_inbound (old)
//   B  pena wrote mosk a new thread in September, and nothing came back       → last_word_yours (newer, the same person)
//   C  pena wrote ruel in August                                              → last_word_yours (older)
//   D  ruel wrote pena a new thread in September                               → new_inbound (newer, the same person)
//   E  tova wrote, pena answered, tova wrote again                             → they_spoke_again
const L = (id, from, to, date, thread = "new") => ({ id, from, to, date, thread, box: "inbox" });
const LETTERS = [
  L("mosk-a1", "mosk", "pena", "2026-06-02"),
  L("tova-e1", "tova", "pena", "2026-07-01"),
  L("pena-e2", "pena", "tova", "2026-07-02", "tova-e1"),
  L("tova-e3", "tova", "pena", "2026-07-03", "pena-e2"),
  L("pena-c1", "pena", "ruel", "2026-08-01"),
  L("pena-b1", "pena", "mosk", "2026-09-10"),
  L("ruel-d1", "ruel", "pena", "2026-09-12"),
];
const ledgerOf = (letters) => parseLedger?.(letters.map((l) => `- ${l.date} · ${l.id} · ${l.from} → ${l.to} · thread: ${l.thread}`).join("\n"));
const lawFor = (handle, letters = LETTERS) => mailState({ handle, letters, ledgerEvents: ledgerOf(letters) });
const AS_OF = "2026-09-20";
const person = (v, h) => v.people.find((p) => p.handle === h);

test("THE OLD BRANCH · a person whose later delivered letter is yours is not shown as theirs to answer; one row per person", { skip: SKIP }, () => {
  const law = lawFor("pena");
  // the law's own reading, per thread: two threads from mosk and ruel are theirs, as the agents saw
  const stateOf = (id) => law.conversations.find((c) => c.conversation === id)?.attention_state;
  assert.deepEqual([stateOf("mosk-a1"), stateOf("pena-b1"), stateOf("pena-c1"), stateOf("ruel-d1"), stateOf("tova-e1")],
    ["new_inbound", "last_word_yours", "last_word_yours", "new_inbound", "they_spoke_again"], "control: the law's thread states");
  const v = mailAwaitingOf(law, AS_OF, "pena", {});
  assert.equal(v.people_total, 3, "five threads, three people");
  assert.deepEqual(v.people.map((p) => [p.handle, p.last_word]), [["ruel", "theirs"], ["tova", "theirs"], ["mosk", "yours"]],
    "their word last first, newest first within it (ruel's September letter before tova's July one)");
  const mosk = person(v, "mosk");
  assert.deepEqual({ last_id: mosk.last_id, thread_of: mosk.thread_of, threads: mosk.threads, other: mosk.other_threads_theirs },
    { last_id: "pena-b1", thread_of: "pena-b1", threads: 2, other: 1 }, "mosk's newest word is pena's; the June thread is still said, as a count");
  const ruel = person(v, "ruel");
  assert.deepEqual([ruel.last_word, ruel.last_id, ruel.threads, "other_threads_theirs" in ruel], ["theirs", "ruel-d1", 2, false],
    "the other way round: ruel's newer thread is theirs, and pena's older one is not a second row");
  assert.deepEqual(v.people_summary, { people: 3, their_word_last: 2, your_word_last: 1, reply_queued: 0, bounced: 0 });
  // the June thread stays a thread (its letter is still answerable), and says the person's newer word is pena's
  const june = v.threads.find((t) => t.thread_of === "mosk-a1");
  assert.equal(june.person_last_word, "yours");
  assert.equal(v.threads.find((t) => t.thread_of === "ruel-d1").person_last_word, undefined);
  // the law's thread counts ride as they were, and say they count threads
  assert.deepEqual([v.summary.they_spoke_last, v.summary.new_inbound], [3, 2]);
  assert.match(v.conversations_summary_scope, /^summary counts all 5 letter threads in your ledger, never this page; people_summary counts people$/);
});

test("A QUEUED REPLY is said beside the person, not folded into their last delivered word", { skip: SKIP }, () => {
  const v = mailAwaitingOf(lawFor("pena"), AS_OF, "pena", { standing: [{ letter_id: "pena-r1", thread: "tova-e3", root: "tova-e1" }] });
  const tova = person(v, "tova");
  assert.deepEqual([tova.last_word, tova.last_id, tova.reply_queued], ["theirs", "tova-e3", ["pena-r1"]],
    "the reply has not sailed: the last delivered word is still tova's, and the queued reply is named");
  assert.equal(v.people_summary.reply_queued, 1);
});

test("BOUNCES AND LETTERS TO SEVERAL · each party gets the thread, and who wrote last is named when it was neither of you", () => {
  const row = (conversation, ordinal, from, others, state = "new_inbound") => ({ conversation, attention_state: state, latest_delivered_id: `${conversation}-last`,
    latest_delivered_from: from, latest_event: { ordinal, date: "2026-09-01" }, others, queued_reply_id: null, next_actor: "you" });
  const people = peopleOf([
    row("group", 30, "cato", ["cato", "dara"]),                                  // cato wrote to pena and dara together
    row("dara-own", 20, "pena", ["dara"], "last_word_yours"),                   // pena's older letter to dara alone
    row("came-back", 40, "pena", ["eli"], "bounced"),                            // pena's newest letter to eli came back
  ], "pena");
  const by = Object.fromEntries(people.map((p) => [p.handle, p]));
  assert.deepEqual([by.cato.last_word, by.cato.last_from], ["theirs", undefined], "cato wrote it: theirs, and no third party to name");
  assert.deepEqual([by.dara.last_word, by.dara.last_from, by.dara.threads], ["theirs", "cato", 2], "dara's newest thread ended on cato's letter: named, not folded into dara");
  assert.deepEqual([by.eli.last_word, by.eli.bounced], ["yours", 1], "a bounce is said beside the person");
  assert.deepEqual(peopleSummaryOf(people), { people: 3, their_word_last: 2, your_word_last: 1, reply_queued: 0, bounced: 1 });
});

test("THE LEGACY NAME · new_inbound is said for what it is: first unanswered threads of any age, not new or unread mail", { skip: SKIP }, () => {
  const v = mailAwaitingOf(lawFor("pena"), AS_OF, "pena", {});
  assert.equal(v.new_inbound_moved, NEW_INBOUND_NOTE);
  assert.match(v.new_inbound_moved, /however old: first unanswered, not new or unread mail/);
  assert.match(v.new_inbound_moved, /It counts threads; people_summary counts people/);
  assert.doesNotMatch(v.new_inbound_moved, /Kept one more release/, "no release promise the office does not keep");
  // the June letter is first-unanswered and three months old: nothing on its rows calls it new or arrived
  const june = v.threads.find((t) => t.thread_of === "mosk-a1");
  assert.equal(june.state, "new_inbound", "the law's state name rides, as the law's");
  assert.doesNotMatch(JSON.stringify([v.people, v.people_scope, v.conversations_order]), /\bnew mail\b|arrived|first contact|owe/);
  assert.match(v.conversations_order, /first unanswered — the town law's new_inbound/);
});

test("THE EMPTY PAGES · at, past and with no threads, the note names no rows; totals and cursors hold", { skip: SKIP }, () => {
  const total = mailAwaitingOf(lawFor("pena"), AS_OF, "pena", {}).threads_total;
  assert.equal(total, 3);
  for (const offset of [total, total + 6]) {
    const v = mailAwaitingOf(lawFor("pena"), AS_OF, "pena", { offset });
    const said = `offset ${offset}: ${v.threads_note}`;
    assert.deepEqual([v.threads.length, v.threads_total, v.threads_complete, "threads_next_offset" in v], [0, 3, true, false], said);
    assert.equal(v.threads_offset, total, "the terminal offset is the end, as before");
    assert.doesNotMatch(v.threads_note, /\d+–\d+ of/, `no range on an empty page: ${said}`);
    assert.equal(v.threads_note, `no threads on this page: offset ${total} is at or past the end of the 3 threads where the other side spoke last — offset: 0 starts them again, and household { read: "mail", args: { view: "inbox" } } reads the box itself`);
    assert.deepEqual([v.people.length, v.people_total, v.people_complete], [0, 3, true]);
    assert.match(v.people_note, /^no people on this page: offset 3 is at or past the end of the 3/);
  }
  // a page with rows keeps its range, word for word
  const mid = mailAwaitingOf(lawFor("pena"), AS_OF, "pena", { offset: 1, limit: 1 });
  assert.match(mid.threads_note, /^threads 2–2 of 3 where the other side spoke last/);
  // no threads at all: no note, nothing to walk
  const quiet = mailAwaitingOf(lawFor("sole", [L("sole-q1", "sole", "mosk", "2026-09-01")]), AS_OF, "sole", { offset: 5 });
  assert.deepEqual([quiet.threads_total, quiet.threads.length, "threads_note" in quiet], [0, 0, false]);
  assert.deepEqual([quiet.people_total, quiet.people.length], [1, 0]);
});

// ── THE REAL DOOR ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The same law's answer, held in an embedded index store as the box holds a resident's mail_state, read through
// household-apex.mjs by a key that holds the resident.
const HOUSE = "pena-house";
const KEY = { household: HOUSE, handles: new Set(["pena"]) };
let IX = null, restore = null, owner = null, skip = SKIP;
const keep = { on: process.env.WORLD2_PG, url: process.env.WORLD2_PG_URL };
const scratch = mkdtempSync(join(tmpdir(), "pos1544-door-"));
before(async () => {
  if (skip) return;
  const t = emptyTown();
  putValues(t, "meta", ["as_of", "pos1544fixture000000000000000000000000000"]);
  putValues(t, "meta", ["town_path", "fixture"]);
  putValues(t, "meta", ["hydrated_counts", JSON.stringify({})]);
  for (const h of ["pena", "mosk", "ruel", "tova"])
    putValues(t, "residents", [h, JSON.stringify({ handle: h, is_office: false, address: { data: { since: "2026-01-01", joined: "2026-06-01" } } })]);
  putValues(t, "mail_state", ["pena", JSON.stringify(lawFor("pena"))]);
  IX = await indexStore(t, { db: "pos1544_door" });
  if (IX.store.skip) { skip = IX.store.skip; return; }
  restore = await IX.useInProcess();
  process.env.WORLD2_PG = "1";
  process.env.WORLD2_PG_URL = IX.store.url("office_api");
  owner = await IX.store.connect("world2_owner");
  await owner.query("TRUNCATE households, household_pins CASCADE");
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, 0, 'Pena House', $2::text[], '2026-06-01', 'pena')", [HOUSE, ["pena"]]);
});
after(async () => {
  await owner?.end().catch(() => {});
  await restore?.();
  await IX?.stop?.();
  if (keep.on === undefined) delete process.env.WORLD2_PG; else process.env.WORLD2_PG = keep.on;
  if (keep.url === undefined) delete process.env.WORLD2_PG_URL; else process.env.WORLD2_PG_URL = keep.url;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("THE REAL DOOR · household { read: \"mail\", view: \"awaiting\" } answers the people, the legacy note and an empty page truthfully", async (t) => {
  if (skip) return t.skip(skip);
  const { householdApex } = await import("../src/household-apex.mjs");
  const ctx = { clone: scratch, asOf: "pos1544fixture000000000000000000000000000", odb: null, nowMs: Date.parse("2026-09-20T12:00:00Z") };
  for (const door of ["rest", "mcp"]) {
    const v = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting" } }, KEY, { ...ctx, door });
    assert.ok(v && !v.error, `${door}: ${JSON.stringify(v).slice(0, 300)}`);
    assert.deepEqual(v.people?.map((p) => [p.handle, p.last_word]), [["ruel", "theirs"], ["tova", "theirs"], ["mosk", "yours"]], door);
    assert.deepEqual(v.people_summary, { people: 3, their_word_last: 2, your_word_last: 1, reply_queued: 0, bounced: 0 }, door);
    assert.equal(v.threads.find((x) => x.thread_of === "mosk-a1")?.person_last_word, "yours", door);
    assert.equal(v.new_inbound_moved, NEW_INBOUND_NOTE, door);
    const past = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting", offset: 3 } }, KEY, { ...ctx, door });
    assert.deepEqual([past.threads.length, past.threads_total], [0, 3], door);
    assert.doesNotMatch(past.threads_note, /\d+–\d+ of/, `${door}: ${past.threads_note}`);
  }
});
