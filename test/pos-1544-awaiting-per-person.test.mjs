// pos-1544-awaiting-per-person.test.mjs — the awaiting view answers one row per person, by the latest delivered letter the two
// share; it says what new_inbound is, and an empty page names no rows (POS-1544, from POS-1947's agent run).
//
//   node --test test/pos-1544-awaiting-per-person.test.mjs
//
// WHAT AN AGENT SAW (live, 2026-12-28, the production MCP's own awaiting read): "summary counts all 900 conversations", the
// note "not new mail: whose letter came last, however old", and past the end a page saying "threads 462–462 of 462" with no row
// on it. And in source: the town law derives ONE ROW PER THREAD (tools/mail-state.mjs), so an old thread from a correspondent
// still read "they spoke last" after a newer, separate thread where the resident wrote last to the same person.
//
// WHAT THE REVIEW CAUGHT (Truey, #1738): the first answer took a person's last word from the newest THREAD, and a thread cannot say
// it. Its latest event can be a letter of yours that came back, and its latest delivered letter can be yours to someone else. The
// person's last word is correspondentsOf's rule (queries.mjs § correspondentPairsOf): the latest delivered letter the two share.
//
// THE CHECK IS THE TOWN'S OWN LAW AND THE STORE'S OWN EDGES. The letters below are invented, run through the pinned town law (the
// clone's tools/mail-state.mjs, as awaiting-standing-reply.test.mjs runs it) for the threads, and held as the box holds them for
// the people: letter rows, and the letter edges the ingest derives from them (town-discovery.mjs § discoveryRowsOf). The view is
// read purely (queries.mjs § mailAwaitingOf, given the delivered letters as the store's edge read answers them) and through the
// real door (household-apex.mjs) over an embedded index store: the awaiting read, the doorstep and the house page, REST and MCP.
// FLIPS: peopleOf from the law's thread rows (the first answer) → THE BOUNCE and THE THIRD PARTY red; the pair rule's id tie
// reversed → THE TIES red; `letters` ignored when null (a zero for unknown) → UNKNOWN reds; the old range formatter → THE EMPTY
// PAGES red; the old NEW_INBOUND_NOTE → THE LEGACY NAME reds; the member row without new_inbound → THE REAL DOOR reds; the twins'
// mask overwriting any sentence → THE TWINS' MASK reds.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mailAwaitingOf, peopleOf, peopleSummaryOf, correspondentPairsOf, correspondentsOf, deliveredLettersOf, NEW_INBOUND_NOTE } from "../src/queries.mjs";
import { NO_TOWN, townModuleUrl } from "./fixture-paths.mjs";
import { emptyTown, put, putValues, withDiscovery } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { withoutPeople, AWAITING_NOW, AWAITING_RECORDED } from "./helpers/twin-golden.mjs";
import { holdByLimit, PAGE_DEFAULT } from "../src/page-rows.mjs";
import { PAGE_BYTES, textBytes } from "../src/household-read-page.mjs";

// the view as its readers are served it: held to the page's byte cap at the default limit, as the store holds it
// (town-index-store.mjs § mailAwaitingHeld and the doorstep's segment), measured as the MCP serializes it (pretty UTF-8)
const heldFor = (handle, letters, opts = {}) => {
  const law = lawFor(handle, letters), delivered = deliveredFor(handle, letters);
  return holdByLimit((limit) => mailAwaitingOf(law, AS_OF, handle, { letters: delivered, ...opts, limit }), PAGE_DEFAULT);
};
// every queued reply id, by the existing route: the conversations ledger, walked with offset: to conversations_complete
const queuedByWalking = (read) => {
  const ids = new Map();
  for (let offset = 0, page; ; offset = page.conversations_next_offset) {
    page = read(offset);
    for (const c of page.conversations) if (c.queued_reply_id) ids.set(c.queued_reply_id, c.others);
    if (page.conversations_complete) return { ids, last: page };
    assert.ok(page.conversations_next_offset > offset, `the walk moves on from ${offset}`);
  }
};

const lawUrl = townModuleUrl("tools", "mail-state.mjs");
const { mailState, parseLedger } = lawUrl ? await import(lawUrl).catch(() => ({})) : {};
const SKIP = NO_TOWN || (!mailState && "the town clone has no tools/mail-state.mjs");

// A letter as the box holds it: delivered ones in the inbox with their crossing's instant, a bounced one still in its sender's outbox
// with none. `to` is a handle or a list (a letter to several).
const L = (id, from, to, date, thread = "new", { box = "inbox", at, path } = {}) => {
  const list = [].concat(to);
  return { id, from, to: list[0], ...(list.length > 1 ? { toList: list } : {}), date, thread, box,
    ...(path ? { path } : {}), delivered_at: at !== undefined ? at : box === "inbox" ? `${date}T08:00:00.000Z` : null };
};
const recipientsOf = (l) => l.toList ?? [l.to];
// the ledger the law reads, in the order given: a delivery per inbox letter, a bounce per outbox one with its outbox path; an outbox
// letter with no path has no ledger line yet (merged, not sailed: the law reads its thread reply_queued)
const ledgerOf = (letters) => parseLedger(letters.filter((l) => l.box === "inbox" || l.path).map((l) => l.box === "inbox"
  ? `- ${l.date} · ${l.id} · ${l.from} → ${l.to} · thread: ${l.thread}`
  : `- ${l.date} · BOUNCE · ${l.path} (from ${l.from}): unknown recipient field`).join("\n"));
const lawFor = (handle, letters) => mailState({ handle, letters, ledgerEvents: ledgerOf(letters) });
// the store's edge read for `handle` (town-index-store.mjs § sharedLetterRows): every edge of every delivered letter `handle` is a party of
const edgeRowsFor = (handle, letters) => letters
  .filter((l) => l.box === "inbox" && [l.from, ...recipientsOf(l)].includes(handle))
  .flatMap((l) => recipientsOf(l).map((r) => ({ id: l.id, sender: l.from, recipient: r, date: l.date, delivered_at: l.delivered_at })));
const deliveredFor = (handle, letters) => deliveredLettersOf(edgeRowsFor(handle, letters));
const AS_OF = "2026-09-20";
const readFor = (handle, letters, opts = {}) => mailAwaitingOf(lawFor(handle, letters), AS_OF, handle, { letters: deliveredFor(handle, letters), ...opts });
const person = (v, h) => v.people.find((p) => p.handle === h);
// correspondents' own answer over the same delivered letters, every page of it (a page is at most 200): the rule the people must keep
const correspondentsAll = (handle, letters) => {
  const rows = letters.filter((l) => l.box === "inbox").map((l) => ({ id: l.id, from_h: l.from, to_h: l.to, date: l.date,
    delivered_at: l.delivered_at, multi: l.toList ? JSON.stringify({ toList: l.toList }) : null }));
  const out = [];
  for (let offset = 0, page; !page?.complete; offset = page.next_offset ?? offset) {
    page = correspondentsOf(rows, handle, { limit: 200, offset });
    out.push(...page.correspondents);
    if (page.complete) break;
  }
  return new Map(out.map((c) => [c.handle, c]));
};

// pena's invented correspondence, every letter delivered:
//   A  mosk wrote in June; pena never answered that thread                   → new_inbound (old)
//   B  pena wrote mosk a new thread in September, and nothing came back       → last_word_yours (newer, the same person)
//   C  pena wrote ruel in August                                              → last_word_yours (older)
//   D  ruel wrote pena a new thread in September                               → new_inbound (newer, the same person)
//   E  tova wrote, pena answered, tova wrote again                             → they_spoke_again
const PENA = [
  L("mosk-a1", "mosk", "pena", "2026-06-02"),
  L("tova-e1", "tova", "pena", "2026-07-01"),
  L("pena-e2", "pena", "tova", "2026-07-02", "tova-e1"),
  L("tova-e3", "tova", "pena", "2026-07-03", "pena-e2"),
  L("pena-c1", "pena", "ruel", "2026-08-01"),
  L("pena-b1", "pena", "mosk", "2026-09-10"),
  L("ruel-d1", "ruel", "pena", "2026-09-12"),
];
// THE BOUNCE (Truey's first probe): bram wrote mosk; mosk wrote bram a NEW thread, later; then bram's next letter in the first
// thread came back. That thread's latest EVENT is bram's, and the newest of the two; the latest letter the two share is mosk's.
const BRAM = [
  L("bram-2026-09-01-hello", "bram", "mosk", "2026-09-01"),
  L("mosk-2026-09-05-news", "mosk", "bram", "2026-09-05"),
  L("bram-2026-09-08-again", "bram", "mosk", "2026-09-08", "bram-2026-09-01-hello", { box: "outbox", path: "bram/outbox/letter-2026-09-08-again.md" }),
];
// THE THIRD PARTY (Truey's second probe): mosk wrote cleo; cleo's next letter in that thread went to ruel, not to mosk. The
// thread's latest delivered letter is cleo's; the latest letter cleo and mosk share is mosk's.
const CLEO = [
  L("mosk-f1", "mosk", "cleo", "2026-09-01"),
  L("cleo-f2", "cleo", "ruel", "2026-09-03", "mosk-f1"),
];
// RECIPIENT SUBSETS: cato wrote dara and eli together; dara answered cato alone.
const DARA = [
  L("cato-g1", "cato", ["dara", "eli"], "2026-08-01"),
  L("dara-g2", "dara", "cato", "2026-08-05", "cato-g1"),
];
// THE CO-RECIPIENT (Facet's source pass, the copy fix): one delivered letter from cato to ivy and eli. For ivy that is two people
// whose last shared letter came in, cato and eli, though only cato wrote: their_word_last counts people, not writers.
const IVY = [L("cato-h1", "cato", ["ivy", "eli"], "2026-08-10")];
// THE CONCENTRATED CORRESPONDENCE (Rivet's owner read of #1738): 900 delivered roots from one correspondent, zed, each answered by kai
// with a reply merged but not yet sailed (an outbox letter with no ledger line). No bounce, no standing override. A person row that
// listed every queued id carried all 900 inside one row the page hold could not shrink: 32,584 bytes at limit 1.
const pad = (i) => String(i).padStart(3, "0");
const dayOf = (i) => new Date(Date.UTC(2026, 0, 1) + i * 8 * 3_600_000).toISOString().slice(0, 10);
const KAI = Array.from({ length: 900 }, (_, i) => [
  L(`zed-${pad(i)}`, "zed", "kai", dayOf(i)),
  L(`kai-q${pad(i)}`, "kai", "zed", dayOf(i), `zed-${pad(i)}`, { box: "outbox" }),
]).flat();

test("THE OLD BRANCH · a person whose later delivered letter is yours is not shown as theirs to answer; one row per person", { skip: SKIP }, () => {
  const law = lawFor("pena", PENA);
  // the law's own reading, per thread: two threads from mosk and ruel are theirs, as the agents saw
  const stateOf = (id) => law.conversations.find((c) => c.conversation === id)?.attention_state;
  assert.deepEqual([stateOf("mosk-a1"), stateOf("pena-b1"), stateOf("pena-c1"), stateOf("ruel-d1"), stateOf("tova-e1")],
    ["new_inbound", "last_word_yours", "last_word_yours", "new_inbound", "they_spoke_again"], "control: the law's thread states");
  const v = readFor("pena", PENA);
  assert.equal(v.people_total, 3, "five threads, three people");
  assert.deepEqual(v.people.map((p) => [p.handle, p.last_word]), [["ruel", "theirs"], ["tova", "theirs"], ["mosk", "yours"]],
    "their word last first, newest first within it (ruel's September letter before tova's July one)");
  const mosk = person(v, "mosk");
  assert.deepEqual({ last_id: mosk.last_id, last_at: mosk.last_at, thread_of: mosk.thread_of, threads: mosk.threads, other: mosk.other_threads_theirs },
    { last_id: "pena-b1", last_at: "2026-09-10T08:00:00.000Z", thread_of: "pena-b1", threads: 2, other: 1 },
    "mosk's newest shared letter is pena's; the June thread is still said, as a count");
  const ruel = person(v, "ruel");
  assert.deepEqual([ruel.last_word, ruel.last_id, ruel.threads, "other_threads_theirs" in ruel], ["theirs", "ruel-d1", 2, false],
    "the other way round: ruel's newer thread is theirs, and pena's older one is not a second row");
  assert.deepEqual(v.people_summary, { people: 3, their_word_last: 2, your_word_last: 1, reply_queued: 0, bounced: 0 });
  // the June thread stays a thread (its letter is still answerable), and says the person's newer word is pena's
  assert.equal(v.threads.find((t) => t.thread_of === "mosk-a1").person_last_word, "yours");
  assert.equal(v.threads.find((t) => t.thread_of === "ruel-d1").person_last_word, undefined);
  // the law's thread counts ride as they were, and say they count threads
  assert.deepEqual([v.summary.they_spoke_last, v.summary.new_inbound], [3, 2]);
  assert.match(v.conversations_summary_scope, /^summary counts all 5 letter threads in your ledger, never this page; people_summary counts people$/);
});

test("THE BOUNCE · a later letter of yours that came back does not make an older thread's word yours over their later letter", { skip: SKIP }, () => {
  const law = lawFor("bram", BRAM);
  const hello = law.conversations.find((c) => c.conversation === "bram-2026-09-01-hello");
  const news = law.conversations.find((c) => c.conversation === "mosk-2026-09-05-news");
  assert.equal(hello.attention_state, "bounced", "control: the law reads the first thread as bounced");
  assert.ok(hello.latest_event.ordinal > news.latest_event.ordinal, "control: and its latest event is the newest of the two");
  assert.equal(hello.latest_delivered_from, "bram", "control: its latest DELIVERED letter is bram's own, older than mosk's");
  const v = readFor("bram", BRAM);
  const mosk = person(v, "mosk");
  assert.deepEqual([mosk.last_word, mosk.last_id, mosk.last_at, mosk.thread_of, mosk.threads, mosk.bounced],
    ["theirs", "mosk-2026-09-05-news", "2026-09-05T08:00:00.000Z", "mosk-2026-09-05-news", 2, 1],
    "mosk's September letter is the latest the two share; the letter that came back is said beside it");
  assert.deepEqual(v.people_summary, { people: 1, their_word_last: 1, your_word_last: 0, reply_queued: 0, bounced: 1 });
  assert.equal(v.threads.find((t) => t.thread_of === "mosk-2026-09-05-news")?.person_last_word, undefined, "nothing says bram wrote last");
});

test("THE THIRD PARTY · a later letter of yours in their thread, to someone else, does not answer them", { skip: SKIP }, () => {
  const law = lawFor("cleo", CLEO);
  const t = law.conversations.find((c) => c.conversation === "mosk-f1");
  assert.equal(t.latest_delivered_from, "cleo", "control: the thread's latest delivered letter is cleo's, to ruel");
  const v = readFor("cleo", CLEO);
  const [mosk, ruel] = [person(v, "mosk"), person(v, "ruel")];
  assert.deepEqual([mosk.last_word, mosk.last_id, "thread_of" in mosk], ["theirs", "mosk-f1", false],
    "the latest letter cleo and mosk share is mosk's; the thread's last letter is not theirs together, so no thread is named as the pair's");
  assert.deepEqual([ruel.last_word, ruel.last_id, ruel.thread_of], ["yours", "cleo-f2", "mosk-f1"]);
  assert.deepEqual(v.people_summary, { people: 2, their_word_last: 1, your_word_last: 1, reply_queued: 0, bounced: 0 });
});

test("RECIPIENT SUBSETS · a letter to several pairs every party; an answer to one of them answers that one", { skip: SKIP }, () => {
  const v = readFor("dara", DARA);
  const [cato, eli] = [person(v, "cato"), person(v, "eli")];
  assert.deepEqual([cato.last_word, cato.last_id], ["yours", "dara-g2"], "dara answered cato");
  assert.deepEqual([eli.last_word, eli.last_id, eli.last_from], ["theirs", "cato-g1", "cato"],
    "eli was not on dara's answer: the latest letter dara and eli share is cato's, and its writer is named");
  // the same pairs as correspondents', person for person
  const c = correspondentsAll("dara", DARA);
  for (const p of v.people) assert.deepEqual([p.last_word, p.last_id, p.last_at], [c.get(p.handle).last_word, c.get(p.handle).last_letter_id, c.get(p.handle).last_at], p.handle);
});

test("THE CO-RECIPIENT · one letter from cato to ivy and eli makes two people whose last shared letter came in, and one writer", { skip: SKIP }, () => {
  const v = readFor("ivy", IVY);
  assert.deepEqual(v.people.map((p) => [p.handle, p.last_word, p.last_id, p.last_from ?? null]),
    [["cato", "theirs", "cato-h1", null], ["eli", "theirs", "cato-h1", "cato"]], "eli's row names cato, the one writer");
  assert.deepEqual(v.people_summary, { people: 2, their_word_last: 2, your_word_last: 0, reply_queued: 0, bounced: 0 },
    "2 people whose last shared letter came in, though only cato wrote: a count of people, not of writers");
  const writers = new Set(v.people.filter((p) => p.last_word === "theirs").map((p) => p.last_from ?? p.handle));
  assert.deepEqual([...writers], ["cato"]);
});

test("THE TIES · the delivery instant first, a legacy letter's own day where it has none, then the id: correspondents' rule, one copy", () => {
  const letters = [
    L("fenn-t1", "fenn", "gale", "2026-09-01", "new", { at: "2026-09-01T09:00:00.000Z" }),
    L("gale-t2", "gale", "fenn", "2026-09-01", "fenn-t1", { at: "2026-09-01T09:00:00.000Z" }),   // the same instant: the greater id
    L("hale-t3", "hale", "fenn", "2026-09-02", "new", { at: null }),                              // no instant: its own day
    L("fenn-t4", "fenn", "hale", "2026-09-01", "new", { at: "2026-09-01T23:00:00.000Z" }),        // a later hour, an earlier day
  ];
  const pairs = correspondentPairsOf(deliveredFor("fenn", letters), "fenn");
  const people = peopleOf([], "fenn", pairs);
  assert.deepEqual(people.map((p) => [p.handle, p.last_word, p.last_id, p.last_at]), [
    ["hale", "theirs", "hale-t3", "2026-09-02"],
    ["gale", "theirs", "gale-t2", "2026-09-01T09:00:00.000Z"],
  ]);
  const c = correspondentsAll("fenn", letters);
  for (const p of people) assert.deepEqual([p.last_word, p.last_id], [c.get(p.handle).last_word, c.get(p.handle).last_letter_id], p.handle);
  // and the tie does not hang on the order the edges came in
  const flipped = peopleOf([], "fenn", correspondentPairsOf(deliveredFor("fenn", [...letters].reverse()), "fenn"));
  assert.deepEqual(flipped, people);
});

test("A QUEUED REPLY is said beside the person, not folded into their last delivered word", { skip: SKIP }, () => {
  const v = readFor("pena", PENA, { standing: [{ letter_id: "pena-r1", thread: "tova-e3", root: "tova-e1" }] });
  const tova = person(v, "tova");
  assert.deepEqual([tova.last_word, tova.last_id, tova.reply_queued], ["theirs", "tova-e3", 1],
    "the reply has not sailed: the last delivered word is still tova's, and the queued reply is counted beside it");
  assert.equal(v.conversations.find((c) => c.conversation === "tova-e1")?.queued_reply_id, "pena-r1", "its id is on the thread's conversations row");
  assert.equal(v.people_summary.reply_queued, 1);
});

test("A PERSON WITH A THREAD AND NO DELIVERED LETTER · a thread whose only letter came back has no last word, and is counted apart", () => {
  const row = { conversation: "came-back", attention_state: "bounced", latest_delivered_id: null, latest_delivered_from: null,
    latest_event: { ordinal: 4, date: "2026-09-01" }, others: ["ivo"], queued_reply_id: null };
  const people = peopleOf([row], "pena", new Map());
  assert.deepEqual(people, [{ handle: "ivo", last_word: null, last_id: null, last_at: null, threads: 1, bounced: 1 }]);
  assert.deepEqual(peopleSummaryOf(people), { people: 1, their_word_last: 0, your_word_last: 0, no_delivered_letter: 1, reply_queued: 0, bounced: 1 });
});

test("UNKNOWN · no letters read is unknown, never none: no person counted, no thread marked, the law's threads whole", { skip: SKIP }, () => {
  const law = lawFor("pena", PENA);
  assert.equal(peopleOf(law.conversations, "pena", null), null);
  const v = mailAwaitingOf(law, AS_OF, "pena", {});
  assert.deepEqual([v.people_summary, v.people_total, "people" in v], [null, null, false]);
  assert.match(v.people_note, /^the people could not be read just now/);
  const known = readFor("pena", PENA);
  assert.deepEqual(v.summary, known.summary, "the law's thread counts do not wait on the people");
  assert.deepEqual(v.threads, known.threads.map(({ person_last_word: _p, ...t }) => t), "the same threads, none marked");
  // an empty ledger read IS known: no one
  const none = mailAwaitingOf(law, AS_OF, "pena", { letters: [] });
  assert.equal(none.people_summary.people, Object.keys(Object.groupBy(law.conversations.flatMap((c) => c.others), (h) => h)).length,
    "known letters, none delivered: the law's people, each with no delivered letter");
  assert.equal(none.people_summary.no_delivered_letter, none.people_summary.people);
});

test("THE LEGACY NAME · new_inbound is said for what it is: first unanswered threads of any age, not new or unread mail", { skip: SKIP }, () => {
  const v = readFor("pena", PENA);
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

test("THE TWINS' MASK · the store-parity strip words back only the exact approved sentences; a sentence changed again stays to be seen", { skip: SKIP }, () => {
  const v = readFor("pena", PENA);
  assert.deepEqual([AWAITING_NOW.new_inbound_moved, AWAITING_NOW.order], [v.new_inbound_moved, v.conversations_order], "the mask's sentences are the view's own");
  const strip = (o) => JSON.parse(withoutPeople("t", JSON.stringify(o)).out);
  const approved = strip({ thread_field: "conversation", new_inbound_moved: v.new_inbound_moved, conversations_order: v.conversations_order });
  assert.deepEqual([approved.new_inbound_moved, approved.conversations_order], [AWAITING_RECORDED.new_inbound_moved, AWAITING_RECORDED.order]);
  const changed = { thread_field: "conversation", new_inbound_moved: `${v.new_inbound_moved}.`, conversations_order: v.conversations_order.replace("first unanswered", "new") };
  assert.deepEqual(strip(changed), changed, "a sentence that is not the approved one is left as it is, for the twin to show");
});

test("THE EMPTY PAGES · at, past and with no threads, the note names no rows; totals and cursors hold", { skip: SKIP }, () => {
  const total = readFor("pena", PENA).threads_total;
  assert.equal(total, 3);
  for (const offset of [total, total + 6]) {
    const v = readFor("pena", PENA, { offset });
    const said = `offset ${offset}: ${v.threads_note}`;
    assert.deepEqual([v.threads.length, v.threads_total, v.threads_complete, "threads_next_offset" in v], [0, 3, true, false], said);
    assert.equal(v.threads_offset, total, "the terminal offset is the end, as before");
    assert.doesNotMatch(v.threads_note, /\d+–\d+ of/, `no range on an empty page: ${said}`);
    assert.equal(v.threads_note, `no threads on this page: offset ${total} is at or past the end of the 3 threads where the other side spoke last — offset: 0 starts them again, and household { read: "mail", args: { view: "inbox" } } reads the box itself`);
    assert.deepEqual([v.people.length, v.people_total, v.people_complete], [0, 3, true]);
    assert.match(v.people_note, /^no people on this page: offset 3 is at or past the end of the 3/);
  }
  // a page with rows keeps its range, word for word
  const mid = readFor("pena", PENA, { offset: 1, limit: 1 });
  assert.match(mid.threads_note, /^threads 2–2 of 3 where the other side spoke last/);
  // no threads at all: no note, nothing to walk
  const quiet = readFor("sole", [L("sole-q1", "sole", "mosk", "2026-09-01")], { offset: 5 });
  assert.deepEqual([quiet.threads_total, quiet.threads.length, "threads_note" in quiet], [0, 0, false]);
  assert.deepEqual([quiet.people_total, quiet.people.length], [1, 0]);
});

test("THE CONCENTRATED CORRESPONDENCE · one person's 900 queued replies are a count the page hold bounds; every id is on its conversations row", { skip: SKIP }, () => {
  const law = lawFor("kai", KAI);
  assert.equal(law.conversations.length, 900, "control: 900 threads");
  assert.ok(law.conversations.every((c) => c.attention_state === "reply_queued" && c.queued_reply_id), "control: every one queued, by the law");
  const v = heldFor("kai", KAI);
  const bytes = textBytes(v);
  assert.ok(bytes <= PAGE_BYTES, `the held view is ${bytes} bytes as served, under the page's ${PAGE_BYTES}`);
  assert.deepEqual(v.people.map((p) => [p.handle, p.last_word, p.threads, p.reply_queued]), [["zed", "theirs", 900, 900]],
    "one person; their last delivered word is still theirs; the 900 queued replies are counted, not listed");
  assert.equal(v.people_summary.reply_queued, 1, "people_summary.reply_queued counts PEOPLE with a queued reply");
  assert.deepEqual([v.summary.reply_queued, v.conversations_total, v.outgoing_total], [900, 900, 900], "the law's thread counts are whole");
  assert.match(v.people_scope, /each one's id is its conversations row's queued_reply_id, and offset: walks them all/);
  assert.equal(v.conversations_complete, false, "the ledger says there is more");
  // the existing route recovers every id, each on a thread with zed, nothing clipped
  const { ids, last } = queuedByWalking((offset) => heldFor("kai", KAI, { offset }));
  assert.equal(ids.size, 900);
  assert.deepEqual(new Set(ids.keys()), new Set(KAI.filter((l) => l.box === "outbox").map((l) => l.id)));
  assert.ok([...ids.values()].every((others) => others.includes("zed")), "each id's row names the person");
  assert.equal(last.conversations_complete, true);
});

test("ALL 300 PEOPLE OVER 900 THREADS · every person once, by correspondents' own pair, on cursors of their own", { skip: SKIP }, () => {
  // three threads with each of 300 people, spread over the year; some answered, some answered and written again
  const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000 * 7).toISOString().slice(0, 10);
  const letters = [];
  for (let i = 0; i < 900; i++) {
    const other = `p${String(i % 300).padStart(3, "0")}`;
    const root = `${other}-${String(i).padStart(3, "0")}`;
    letters.push(L(root, other, "host", day(i)));
    if (i % 3 === 2) continue;
    letters.push(L(`host-${String(i).padStart(3, "0")}`, "host", other, day(i + 1), root));
    if (i % 5 === 0) letters.push(L(`${root}-again`, other, "host", day(i + 2), `host-${String(i).padStart(3, "0")}`));
  }
  letters.sort((a, b) => a.delivered_at.localeCompare(b.delivered_at));
  const law = lawFor("host", letters);
  assert.equal(law.conversations.length, 900, "control: the law reads 900 threads");
  const delivered = deliveredFor("host", letters);
  const first = mailAwaitingOf(law, AS_OF, "host", { letters: delivered, limit: 50 });
  assert.equal(first.people_total, 300);
  // walk the people's own cursor to the end
  const seen = [];
  let v = first;
  for (;;) {
    seen.push(...v.people);
    if (!("people_next_offset" in v)) break;
    v = mailAwaitingOf(law, AS_OF, "host", { letters: delivered, limit: 50, offset: v.people_next_offset });
  }
  assert.equal(seen.length, 300);
  assert.equal(new Set(seen.map((p) => p.handle)).size, 300, "every person once");
  assert.equal(v.people_complete, true);
  const c = correspondentsAll("host", letters);
  for (const p of seen) assert.deepEqual([p.last_word, p.last_id, p.last_at], [c.get(p.handle).last_word, c.get(p.handle).last_letter_id, c.get(p.handle).last_at], p.handle);
  const theirs = [...c.values()].filter((x) => x.last_word === "theirs").length;
  assert.deepEqual(first.people_summary, { people: 300, their_word_last: theirs, your_word_last: 300 - theirs, reply_queued: 0, bounced: 0 });
  // the collections walk on their own cursors: past the people, the threads (more of them) still answer rows
  assert.ok(first.threads_total > 300, `control: ${first.threads_total} threads where the other side spoke last`);
  const past = mailAwaitingOf(law, AS_OF, "host", { letters: delivered, limit: 50, offset: 300 });
  assert.deepEqual([past.people.length, past.people_complete, "people_next_offset" in past], [0, true, false]);
  assert.match(past.people_note, /^no people on this page: offset 300 is at or past the end of the 300/);
  assert.ok(past.threads.length > 0 && past.threads_offset === 300, "the threads' own page at 300 still has rows");
  // and held as served, the default page is under the page's cap
  const held = holdByLimit((limit) => mailAwaitingOf(law, AS_OF, "host", { letters: delivered, limit }), PAGE_DEFAULT);
  assert.ok(textBytes(held) <= PAGE_BYTES, `300 people held: ${textBytes(held)} bytes`);
});

// ── THE REAL DOOR ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// The same letters held in an embedded index store as the box holds them (letter rows, their edges as the ingest derives them,
// and each resident's mail_state, the law's answer), read through household-apex.mjs by a key that holds the residents.
const HOUSE = "pena-house";
const MEMBERS = ["pena", "bram", "cleo", "ivy", "kai"];
const KEY = { household: HOUSE, handles: new Set(MEMBERS) };
const ALL = [...PENA, ...BRAM, ...CLEO, ...IVY, ...KAI];
let IX = null, restore = null, owner = null, su = null, skip = SKIP;
const keep = { on: process.env.WORLD2_PG, url: process.env.WORLD2_PG_URL };
const scratch = mkdtempSync(join(tmpdir(), "pos1544-door-"));
const AS_OF_SHA = "pos1544fixture000000000000000000000000000";
before(async () => {
  if (skip) return;
  const t = emptyTown();
  putValues(t, "meta", ["as_of", AS_OF_SHA]);
  putValues(t, "meta", ["town_path", "fixture"]);
  putValues(t, "meta", ["hydrated_counts", JSON.stringify({})]);
  for (const h of ["pena", "bram", "cleo", "ivy", "kai", "zed", "mosk", "ruel", "tova"])
    putValues(t, "residents", [h, JSON.stringify({ handle: h, is_office: false, address: { data: { since: "2026-01-01", joined: "2026-06-01" } } })]);
  for (const l of ALL) {
    const owner = l.box === "inbox" ? l.to : l.from;
    put(t, "letters", { id: l.id, from_h: l.from, to_h: l.to, date: l.date, thread: l.thread, box: l.box, owner,
      path: l.path ?? `WHITE_PAGES/${owner}/${l.box}/${l.id}.md`,
      json: JSON.stringify({ id: l.id, from: l.from, to: l.to, ...(l.toList ? { toList: l.toList } : {}), date: l.date, thread: l.thread, box: l.box, body: "",
        ...(l.delivered_at ? { delivered_at: l.delivered_at } : {}) }),
      delivered_at: l.delivered_at });
  }
  withDiscovery(t);
  for (const h of MEMBERS) putValues(t, "mail_state", [h, JSON.stringify(lawFor(h, ALL))]);
  IX = await indexStore(t, { db: "pos1544_door" });
  if (IX.store.skip) { skip = IX.store.skip; return; }
  restore = await IX.useInProcess();
  process.env.WORLD2_PG = "1";
  process.env.WORLD2_PG_URL = IX.store.url("office_api");
  owner = await IX.store.connect("world2_owner");
  su = await IX.store.connect("postgres");
  await owner.query("TRUNCATE households, household_pins CASCADE");
  await owner.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, 0, 'Pena House', $2::text[], '2026-06-01', 'pena')", [HOUSE, MEMBERS]);
});
after(async () => {
  await owner?.end().catch(() => {});
  await su?.end().catch(() => {});
  await restore?.();
  await IX?.stop?.();
  if (keep.on === undefined) delete process.env.WORLD2_PG; else process.env.WORLD2_PG = keep.on;
  if (keep.url === undefined) delete process.env.WORLD2_PG_URL; else process.env.WORLD2_PG_URL = keep.url;
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
const ctxOf = (door) => ({ clone: scratch, asOf: AS_OF_SHA, odb: null, nowMs: Date.parse("2026-09-20T12:00:00Z"), door });
const lastWords = (people) => people?.map((p) => [p.handle, p.last_word, p.last_id]);
// what each resident's people must read, at every door: the pure answer above, over the same letters
const WANT = {
  pena: [["ruel", "theirs", "ruel-d1"], ["tova", "theirs", "tova-e3"], ["mosk", "yours", "pena-b1"]],
  bram: [["mosk", "theirs", "mosk-2026-09-05-news"]],
  cleo: [["mosk", "theirs", "mosk-f1"], ["ruel", "yours", "cleo-f2"]],
  ivy: [["cato", "theirs", "cato-h1"], ["eli", "theirs", "cato-h1"]],   // the co-recipient: two people, one writer
  kai: [["zed", "theirs", "zed-899"]],                                    // the concentrated correspondence: one person, 900 queued
};

test("THE REAL DOOR · the awaiting read, the doorstep and the house page read each person's latest shared letter, REST and MCP", async (t) => {
  if (skip) return t.skip(skip);
  const { householdApex } = await import("../src/household-apex.mjs");
  for (const door of ["rest", "mcp"]) {
    const ctx = ctxOf(door);
    for (const h of MEMBERS) {
      const v = await householdApex({ read: "mail", handle: h, args: { view: "awaiting" } }, KEY, ctx);
      assert.ok(v && !v.error, `${door} ${h}: ${JSON.stringify(v).slice(0, 300)}`);
      assert.deepEqual(lastWords(v.people), WANT[h], `${door} ${h}: the awaiting read`);
      assert.deepEqual(v.people, readFor(h, ALL).people, `${door} ${h}: the door's people are the pure answer's, field for field`);
      // the doorstep's prefetched path carries the same counts
      const d = await householdApex({ read: "doorstep", handle: h }, KEY, ctx);
      assert.ok(d && !d.error, `${door} ${h} doorstep: ${JSON.stringify(d).slice(0, 300)}`);
      const counts = JSON.stringify(d).match(/"people_summary":(\{[^}]*\})/)?.[1];
      assert.deepEqual(counts && JSON.parse(counts), v.people_summary, `${door} ${h}: the doorstep's people_summary is the awaiting read's`);
    }
    const pena = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting" } }, KEY, ctx);
    assert.deepEqual(pena.people_summary, { people: 3, their_word_last: 2, your_word_last: 1, reply_queued: 0, bounced: 0 }, door);
    assert.equal(pena.threads.find((x) => x.thread_of === "mosk-a1")?.person_last_word, "yours", door);
    assert.equal(pena.new_inbound_moved, NEW_INBOUND_NOTE, door);
    const past = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting", offset: 3 } }, KEY, ctx);
    assert.deepEqual([past.threads.length, past.threads_total], [0, 3], door);
    assert.doesNotMatch(past.threads_note, /\d+–\d+ of/, `${door}: ${past.threads_note}`);
    // the house page: the law's legacy count kept, the person count beside it
    const page = await householdApex({ read: "house", args: { household: HOUSE } }, KEY, ctx);
    const row = (h) => page.members?.find((m) => m.handle === h);
    assert.deepEqual(MEMBERS.map((h) => [row(h)?.they_spoke_last, row(h)?.new_inbound, row(h)?.their_word_last]),
      [[3, 2, 2], [1, 1, 1], [0, 0, 1], [1, 1, 2], [0, 0, 1]], `${door}: ${JSON.stringify(page.members).slice(0, 400)}`);
    // ivy's 2 is two people whose last shared letter came in, one writer (cato): the member row counts people, as its doc says
    const ivy = await householdApex({ read: "mail", handle: "ivy", args: { view: "awaiting" } }, KEY, ctx);
    assert.equal(ivy.people.find((p) => p.handle === "eli")?.last_from, "cato", door);
  }
});

test("THE REAL DOOR, CONCENTRATED · kai's 900 queued replies to one person: served under the cap at REST and MCP, every id recovered by offset", async (t) => {
  if (skip) return t.skip(skip);
  const { householdApex } = await import("../src/household-apex.mjs");
  const CONNECTOR_CAP = 10_000; // what the connector carries (Rivet's read: the unbounded row made 32,584 bytes)
  for (const door of ["rest", "mcp"]) {
    const ctx = ctxOf(door);
    const read = (offset) => householdApex({ read: "mail", handle: "kai", args: { view: "awaiting", ...(offset ? { offset } : {}) } }, KEY, ctx);
    const v = await read(0);
    assert.ok(v && !v.error, `${door}: ${JSON.stringify(v).slice(0, 300)}`);
    const bytes = textBytes(v);
    assert.ok(bytes <= CONNECTOR_CAP && bytes <= PAGE_BYTES, `${door}: the awaiting read is ${bytes} bytes as served`);
    assert.deepEqual(v.people.map((p) => [p.handle, p.reply_queued, p.threads]), [["zed", 900, 900]], door);
    assert.deepEqual([v.people_summary.reply_queued, v.summary.reply_queued, v.conversations_total], [1, 900, 900], door);
    // the doorstep's segment is held the same way
    const d = await householdApex({ read: "doorstep", handle: "kai" }, KEY, ctx);
    assert.ok(d && !d.error && textBytes(d.awaiting ?? d) <= PAGE_BYTES, `${door}: the doorstep's awaiting segment is held`);
    if (door !== "mcp") continue;
    // every id, by the existing route, through the apex
    const ids = new Map();
    for (let offset = 0, page = v; ; ) {
      for (const c of page.conversations) if (c.queued_reply_id) ids.set(c.queued_reply_id, c.others);
      if (page.conversations_complete) break;
      assert.ok(page.conversations_next_offset > offset, `${door}: the walk moves on from ${offset}`);
      offset = page.conversations_next_offset;
      page = await read(offset);
      assert.ok(textBytes(page) <= PAGE_BYTES, `${door}: page at ${offset} is held`);
    }
    assert.equal(ids.size, 900, `${door}: every queued id recovered, none clipped`);
    assert.ok([...ids.values()].every((o) => o.includes("zed")), door);
  }
});

test("THE REAL DOOR, UNKNOWN · a store whose letter edges do not answer reads no people, and says so; the law's counts stand", async (t) => {
  if (skip) return t.skip(skip);
  const { householdApex } = await import("../src/household-apex.mjs");
  await su.query("ALTER TABLE town_letter_edges RENAME TO town_letter_edges_away");
  try {
    for (const door of ["rest", "mcp"]) {
      const ctx = ctxOf(door);
      const v = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting" } }, KEY, ctx);
      assert.ok(v && !v.error, `${door}: ${JSON.stringify(v).slice(0, 300)}`);
      assert.deepEqual([v.people_summary, v.people_total, "people" in v], [null, null, false], door);
      assert.match(v.people_note, /^the people could not be read just now/, door);
      assert.deepEqual([v.summary.they_spoke_last, v.summary.new_inbound], [3, 2], `${door}: the law's thread counts stand`);
      assert.ok(v.threads.every((x) => !("person_last_word" in x)), `${door}: no thread marked`);
      const page = await householdApex({ read: "house", args: { household: HOUSE } }, KEY, ctx);
      const pena = page.members?.find((m) => m.handle === "pena");
      assert.deepEqual([pena?.they_spoke_last, pena?.new_inbound, pena?.their_word_last], [3, 2, null], `${door}: unknown is null, never 0`);
    }
  } finally { await su.query("ALTER TABLE town_letter_edges_away RENAME TO town_letter_edges"); }
  // the table there, its edges not derived yet (no generation, as discover reads it): an empty table is not a resident with no letters
  try {
    await su.query("DELETE FROM town_meta WHERE key = 'discovery_revision'");
    await su.query("DELETE FROM town_letter_edges");
    const v = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting" } }, KEY, ctxOf("mcp"));
    assert.deepEqual([v.people_summary, v.people_total], [null, null], "not built: unknown, never none");
  } finally { await IX.reseed(); } // the fixture's rows again, generation and edges
  const back = await householdApex({ read: "mail", handle: "pena", args: { view: "awaiting" } }, KEY, ctxOf("mcp"));
  assert.deepEqual(lastWords(back.people), WANT.pena, "built again: the people read again");
});
