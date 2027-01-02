// pos1675-conversion-notices.test.mjs — the idea conversion's author notices, sent by the town's own hand (POS-1675, under POS-854).
//
// The step (tools/send-idea-conversion-notices.mjs) is driven through its own main(), over the REAL pen road (src/earpiece-mail.mjs §
// penMailPort → send-at-door.mjs § sendAtDoor, as postmark-pen in the-town) into a scratch town clone, with the recipient check reading a real
// index store seeded from the fixture town (wright, limen, postmaster are residents; nobody else is). Flag-off is the outbox file the clone
// commits (the box's road today); flag-on is the town log on an in-memory paper (TOWN_SINGLE_LOG=1), as test/issue-5185-withdrawn-twice.test.mjs
// drives it. Nothing here reaches a live store, the operator's clone, a ferry or a resident.
//
// THE INPUT BOUNDARY: the apply receipt is built with the converter's OWN drafting (src/idea-mark-conversion.mjs § draftNotices) in exactly the
// keys tools/convert-idea-marks.mjs writes after a successful apply; the apply itself (a signed stake carry over a town ledger) is
// test/pos854-idea-marks-to-posts.test.mjs's, which pins that receipt's digest, notices_sent 0 and notices_drafted.
//
//   N1  the keeper's tick is refused, the operator's transient unit (INVOCATION_ID) is not; bare or wrong input stops before any pen work
//   N2  only an APPLIED receipt with the reviewed digest is sent from: a dry run's plan, a wrong digest, a sent receipt — nothing is sent
//   N3  the dry run (the default) writes and sends nothing
//   N4  flag-off: each author once, the drafted words as the letter's body and the subject as its title, the receipt naming each letter id;
//       a completed re-run sends nothing more
//   N5  a partial failure: the pen's refusal is counted failed (nothing written), never sent; a re-run retries it and resends no one else
//   N6  a crash after the letter and before its receipt, flag-off: the re-run holds it, never sends it again
//   N7  the same crash, flag-on: the re-run finds the letter by its nonce in the town log and records the pen's own id, once
//   N8  a lost state file: flag-off the pen's one-letter-a-day id holds it (409, held, not counted sent); flag-on the nonce returns the first
//       letter's receipt (one letter)
//   N9  two overlapping runs on one state: the second refuses before its pen is reached; the first completes, one letter per author
//   N10 a marker a crash left is refused, never taken over; the marker goes on every way out; the dry run owns nothing
//   N11 the pass stops at its first unclassified error, that author ambiguous and the rest unattempted
// THE FALSIFIERS: drop the `sending` write before the send and N6 goes red on its HOLD REASON (the same-day 409 still stops a second letter in
// this fixture) and N7 on its recovery; count a 409 as sent and N8 reds; skip the nonce and N7/N8 flag-on red; drop the ownership and N9 reds;
// continue past an unclassified error and N11 reds.

import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureTown, tempClone } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { draftNotices } from "../src/idea-mark-conversion.mjs";
import { PEN_HANDLE } from "../src/earpiece.mjs";
import { hotLetters } from "../src/town-mail.mjs";
import { PEN_KEY } from "../src/earpiece-mail.mjs";

delete process.env.TOWN_PUSH;
const IX = await indexStore(fixtureTown());
const RESTORE = await IX.useInProcess();
test.after(async () => { await RESTORE(); await IX.stop(); });

const T = await import("../tools/send-idea-conversion-notices.mjs");
const DIGEST = "ab".repeat(32);
const item = (by, mark, title, post) => ({ by, mark, title, post, date: "2026-11-10", stakes: [], place: null });
const ITEMS = [item("wright", "wright/m1", "A lantern on the quay", "wright/a-lantern-on-the-quay"), item("wright", "wright/m2", "Ring a bell", "wright/ring-a-bell"),
  item("limen", "limen/m3", "A bench by the water", "limen/a-bench-by-the-water")];
/** An apply's receipt, in the keys tools/convert-idea-marks.mjs writes after a successful apply, its notices the converter's own drafts. */
const appliedReceipt = (items = ITEMS, over = {}) => ({
  digest: DIGEST, date: "2026-11-10", ref: "HEAD", applied_at: "2026-12-16T12:00:00.000Z",
  posts: items.map((i) => ({ mark: i.mark, post: i.post, existed: false, act_id: 1 })), stakes: null,
  notices_drafted: draftNotices(items), notices_sent: 0, note: "the marks stand until the world half withdraws each, naming its post; the notices are drafted and unsent", ...over });

function bench(receipt = appliedReceipt()) {
  const dir = tempDir("pos1675-");
  const file = join(dir, "receipt.json");
  writeFileSync(file, JSON.stringify(receipt));
  return { dir, receipt: file, state: join(dir, "state.json"), clone: tempClone() };
}
const argsOf = (b, ...more) => ["--receipt", b.receipt, "--expect", DIGEST, "--state", b.state, ...more];
async function run(argv, { env = {}, pen = null } = {}) {
  const out = [], errs = [];
  const code = await T.main(argv, { env, pen, log: (s) => out.push(s), err: (s) => errs.push(s) });
  const text = out.join("\n");
  return { code, out: text, err: errs.join("\n"), json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
}
const outbox = (clone) => { const d = join(clone, "WHITE_PAGES", PEN_HANDLE, "outbox"); return existsSync(d) ? readdirSync(d).sort() : []; };
const stateOf = (b) => JSON.parse(readFileSync(b.state, "utf8"));
const NO_PEN = { port: async () => { throw new Error("the pen was reached"); }, spent: null };
const paper = () => { const d = new DatabaseSync(":memory:"); d.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)"); return d; };
const flagOn = async (fn) => { process.env.TOWN_SINGLE_LOG = "1"; try { return await fn(); } finally { delete process.env.TOWN_SINGLE_LOG; } };
/** The pen's port, but the process "dies" after the letter is written and before the step can record it. */
const dyingAfterTheLetter = (road) => ({ ...road, port: async (a) => { await road.port(a); throw new Error("the process died here"); } });

test("N1 · the keeper's tick is refused; the operator's transient unit is not; bare or wrong input stops before any pen work", async () => {
  const b = bench();
  try {
    const tick = await run(argsOf(b, "--send"), { env: { OFFICE_KEEP: "1" }, pen: NO_PEN });
    assert.equal(tick.code, 2);
    assert.match(tick.err, /OFFICE_KEEP is set, so this is the keeping tick/);
    // INVOCATION_ID is a transient unit's mark too, and the operator's own unit is allowed: the run reaches its argument check
    const unit = await run([], { env: { INVOCATION_ID: "abc" }, pen: NO_PEN });
    assert.equal(unit.code, 1);
    assert.match(unit.err, /--receipt <apply-receipt\.json> is required/);
    assert.equal((await run(["--receipt", b.receipt], { pen: NO_PEN })).code, 1, "no --expect");
    assert.equal((await run(["--receipt", b.receipt, "--expect", DIGEST], { pen: NO_PEN })).code, 1, "no --state");
    assert.equal((await run(["--receipt", join(b.dir, "absent.json"), "--expect", DIGEST, "--state", b.state], { pen: NO_PEN })).code, 1);
    assert.equal(existsSync(b.state), false, "no state written");
    assert.deepEqual(outbox(b.clone), [], "and nothing sent");
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N2 · only an APPLIED receipt with the reviewed digest is sent from: a dry run's plan, a wrong digest, a sent receipt — nothing sent", async () => {
  const plan = { digest: DIGEST, totals: {}, problems: [], items: [], proof: null, notices: draftNotices(ITEMS) };   // a dry run's --out
  for (const [what, receipt, expect, why] of [
    ["a dry run's plan", plan, DIGEST, /not an apply's receipt/],
    ["a wrong digest", appliedReceipt(), "cd".repeat(32), /not the plan that was applied and reviewed/],
    ["a receipt already sent from", appliedReceipt(ITEMS, { notices_sent: 3 }), DIGEST, /notices_sent 3, not 0/],
    ["two notices to one author", appliedReceipt(ITEMS, { notices_drafted: [...draftNotices(ITEMS), draftNotices(ITEMS)[0]] }), DIGEST, /two notices are to/],
  ]) {
    const b = bench(receipt);
    try {
      const r = await run(["--receipt", b.receipt, "--expect", expect, "--state", b.state, "--send"], { pen: NO_PEN });
      assert.equal(r.code, 1, what);
      assert.match(r.err, why, what);
      assert.equal(existsSync(b.state), false, `${what}: no state`);
    } finally { rmSync(b.clone, { recursive: true, force: true }); }
  }
  // a state file of another plan is refused too
  const b = bench();
  try {
    writeFileSync(b.state, JSON.stringify({ digest: "ef".repeat(32), authors: {} }));
    const r = await run(argsOf(b, "--send"), { pen: NO_PEN });
    assert.match(r.err, /the state of another plan/);
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N3 · the dry run (the default) writes and sends nothing, and says what it would send", async () => {
  const b = bench();
  try {
    const r = await run(argsOf(b), { pen: NO_PEN });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.dry_run, true);
    assert.deepEqual(r.json.would.unsent, ["limen", "wright"]);
    assert.equal(existsSync(b.state), false);
    assert.deepEqual(outbox(b.clone), []);
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N4 · flag-off: each author once, the drafted words as written, the receipt naming each letter id; a completed re-run sends nothing more", async () => {
  const b = bench();
  try {
    const pen = await T.penRoadOver({ clone: b.clone });
    const r = await run(argsOf(b, "--send"), { pen });
    assert.equal(r.code, 0, r.err);
    const files = outbox(b.clone);
    assert.equal(files.length, 2, `one letter each: ${files.join(", ")}`);
    const drafts = draftNotices(ITEMS);
    for (const d of drafts) {
      const text = readFileSync(join(b.clone, "WHITE_PAGES", PEN_HANDLE, "outbox", files.find((f) => f.includes(`-to-${d.to}-`))), "utf8");
      assert.match(text, /\nfrom: postmark-pen\n/);
      assert.match(text, new RegExp(`\\nto: ${d.to}\\n`));
      // the letter's title is the draft's subject: the pen writes it into the letter's id, as every letter's title is (write.mjs § the id)
      const slug = d.subject.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      assert.match(text, new RegExp(`\\nid: postmark-pen-\\d{4}-\\d{2}-\\d{2}-to-${d.to}-${slug}\\n`), "the draft's subject is the letter's title");
      assert.ok(text.includes(d.body.trim()), "the drafted body, as written");
    }
    // THE RECEIPT: each author and the letter id the pen handed back, which is the file it wrote
    assert.deepEqual(r.json.sent.map((s) => s.to), ["limen", "wright"]);
    for (const s of r.json.sent) assert.ok(files.includes(`letter-${s.letter_id.slice(`${PEN_HANDLE}-`.length)}.md`), `${s.letter_id} is the letter on file`);
    const state = stateOf(b);
    assert.deepEqual(Object.values(state.authors).map((a) => a.state), ["sent", "sent"]);
    // a completed re-run: nothing more
    const again = await run(argsOf(b, "--send"), { pen });
    assert.equal(again.code, 0);
    assert.deepEqual(outbox(b.clone), files, "no second letter");
    assert.deepEqual(again.json.sent, r.json.sent, "the same receipt");
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N5 · a partial failure: the pen's refusal is counted failed and wrote nothing; a re-run retries it and resends no one else", async () => {
  const b = bench(appliedReceipt([...ITEMS, item("nobody", "nobody/m9", "A gate", "nobody/a-gate")]));
  try {
    const pen = await T.penRoadOver({ clone: b.clone });
    const r = await run(argsOf(b, "--send"), { pen });
    assert.equal(r.code, 3, "not every author was sent to");
    assert.deepEqual(r.json.sent.map((s) => s.to), ["limen", "wright"]);
    assert.deepEqual(r.json.failed.map((f) => f.to), ["nobody"]);
    assert.match(r.json.failed[0].why, /the pen refused it, and wrote nothing: no resident "nobody"/);
    assert.equal(outbox(b.clone).length, 2, "never counted as sent, and nothing was written for it");
    const again = await run(argsOf(b, "--send"), { pen });
    assert.equal(again.code, 3);
    assert.deepEqual(again.json.failed.map((f) => f.to), ["nobody"], "retried, refused again");
    assert.equal(outbox(b.clone).length, 2, "and no one else sent twice");
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N6 · flag-off, a crash after the letter and before its receipt: the re-run HOLDS it, never sends it again", async () => {
  const b = bench(appliedReceipt([ITEMS[2]]));
  try {
    const pen = await T.penRoadOver({ clone: b.clone });
    const first = await run(argsOf(b, "--send"), { pen: dyingAfterTheLetter(pen) });
    assert.equal(first.code, 3);
    assert.deepEqual(first.json.interrupted.map((a) => a.to), ["limen"], "the outcome was never recorded");
    assert.equal(outbox(b.clone).length, 1, "the letter was written");
    const again = await run(argsOf(b, "--send"), { pen });
    assert.equal(again.code, 3);
    assert.deepEqual(again.json.held.map((a) => a.to), ["limen"]);
    assert.match(again.json.held[0].why, /keeps no town log to look it up by its nonce: not sent again/);
    assert.equal(outbox(b.clone).length, 1, "NOT sent a second time");
    const third = await run(argsOf(b, "--send"), { pen });
    assert.deepEqual(third.json.held.map((a) => a.to), ["limen"], "held stays held");
    assert.equal(outbox(b.clone).length, 1);
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N7 · flag-on, the same crash: the re-run finds the letter by its nonce in the town log and records the pen's own id — one letter", async () => {
  const b = bench(appliedReceipt([ITEMS[2]]));
  const odb = paper();
  try {
    await flagOn(async () => {
      const pen = await T.penRoadOver({ clone: b.clone, odb });
      const first = await run(argsOf(b, "--send"), { pen: dyingAfterTheLetter(pen) });
      assert.deepEqual(first.json.interrupted.map((a) => a.to), ["limen"]);
      const rows = await hotLetters(odb, PEN_KEY, { handle: PEN_HANDLE });
      assert.equal(rows.length, 1, "the letter stands in the town log");
      const again = await run(argsOf(b, "--send"), { pen });
      assert.equal(again.code, 0, again.err);
      assert.deepEqual(again.json.sent, [{ to: "limen", letter_id: rows[0].payload.id, recovered: true }], "its own id, found by its nonce");
      assert.equal((await hotLetters(odb, PEN_KEY, { handle: PEN_HANDLE })).length, 1, "and still ONE letter");
    });
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N8 · a lost state file: flag-off the pen's one-letter-a-day id HOLDS the author (not counted sent); flag-on the nonce gives back the first letter", async () => {
  const b = bench(appliedReceipt([ITEMS[2]]));
  try {
    const pen = await T.penRoadOver({ clone: b.clone });
    assert.equal((await run(argsOf(b, "--send"), { pen })).code, 0);
    unlinkSync(b.state);
    const lost = await run(argsOf(b, "--send"), { pen });
    assert.equal(lost.code, 3);
    assert.deepEqual(lost.json.sent, [], "a 409 is never counted as sent");
    assert.deepEqual(lost.json.held.map((a) => a.to), ["limen"]);
    assert.match(lost.json.held[0].why, /a letter with this id already exists today|that letter file already exists/);
    assert.equal(outbox(b.clone).length, 1, "one letter");
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
  const c = bench(appliedReceipt([ITEMS[2]]));
  const odb = paper();
  try {
    await flagOn(async () => {
      const pen = await T.penRoadOver({ clone: c.clone, odb });
      const first = await run(argsOf(c, "--send"), { pen });
      unlinkSync(c.state);
      const lost = await run(argsOf(c, "--send"), { pen });
      assert.equal(lost.code, 0, lost.err);
      assert.deepEqual(lost.json.sent, [{ to: "limen", letter_id: first.json.sent[0].letter_id, duplicate: true }], "the nonce hands back the first letter's receipt");
      assert.equal((await hotLetters(odb, PEN_KEY, { handle: PEN_HANDLE })).length, 1, "one letter");
    });
  } finally { rmSync(c.clone, { recursive: true, force: true }); }
});

// ── POS-1675 FIX (#1510's review): one run owns the state; the pass stops at its first unclassified error ──

test("N9 · TWO OVERLAPPING RUNS on one state: the second refuses before its pen is reached, and the first completes, one letter per author", async () => {
  const b = bench();
  try {
    const real = await T.penRoadOver({ clone: b.clone });
    let open, reached = 0;
    const gate = new Promise((r) => { open = r; });
    // the first run's pen: held mid-send, after its first author's letter is written and before the step can record it
    const gated = { ...real, port: async (a) => { const r = await real.port(a); reached++; if (reached === 1) await gate; return r; } };
    const first = run(argsOf(b, "--send"), { pen: gated });
    while (reached === 0) await new Promise((r) => setImmediate(r));
    assert.equal(existsSync(`${b.state}.lock`), true, "the first run owns the state");
    const second = await run(argsOf(b, "--send"), { pen: NO_PEN });   // NO_PEN throws if it is ever reached
    assert.equal(second.code, 1);
    assert.match(second.err, /\.lock exists \(pid \d+, started .*\): another send run owns this state/);
    assert.match(second.err, /Nothing read, nothing sent/);
    open();
    const done = await first;
    assert.equal(done.code, 0, done.err);
    assert.deepEqual(done.json.sent.map((s) => s.to), ["limen", "wright"]);
    assert.equal(outbox(b.clone).length, 2, "one letter per author: the overlap sent nothing");
    assert.deepEqual(Object.values(stateOf(b).authors).map((a) => a.state), ["sent", "sent"], "and the first run's receipt stands whole");
    assert.equal(existsSync(`${b.state}.lock`), false, "released after its last save");
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N10 · a marker a crash left is REFUSED, never taken over; the marker is removed on every way out of a run", async () => {
  const b = bench();
  try {
    writeFileSync(`${b.state}.lock`, "pid 4242, started 2026-12-16T00:00:00.000Z\n");
    const left = await run(argsOf(b, "--send"), { pen: NO_PEN });
    assert.equal(left.code, 1);
    assert.match(left.err, /\(pid 4242, started 2026-12-16T00:00:00\.000Z\): another send run owns this state, or one stopped without removing its marker/);
    assert.equal(existsSync(b.state), false, "the state was not read or written");
    assert.equal(readFileSync(`${b.state}.lock`, "utf8"), "pid 4242, started 2026-12-16T00:00:00.000Z\n", "and the marker is not taken over");
    unlinkSync(`${b.state}.lock`);   // the person's recovery
    // released on a refusal after ownership (another plan's state), on a pen that cannot open, and on a pen that throws
    writeFileSync(b.state, JSON.stringify({ digest: "ef".repeat(32), authors: {} }));
    assert.equal((await run(argsOf(b, "--send"), { pen: NO_PEN })).code, 1);
    assert.equal(existsSync(`${b.state}.lock`), false, "released after a refusal");
    unlinkSync(b.state);
    assert.match((await run(argsOf(b, "--send"), { pen: { refused: "no clone" } })).err, /no clone/);
    assert.equal(existsSync(`${b.state}.lock`), false, "released when the pen cannot open");
    const threw = await run(argsOf(b, "--send"), { pen: { port: async () => { throw new Error("the store went away"); }, spent: null } });
    assert.equal(threw.code, 3);
    assert.equal(existsSync(`${b.state}.lock`), false, "released after a pen that threw");
    // and a run that THROWS out from inside its ownership (here its own printout fails, after the sends) still releases it
    unlinkSync(b.state);
    await assert.rejects(() => T.main(argsOf(b, "--send"), { pen: { port: async (a) => ({ ok: true, letter_id: `id-${a.to}` }), spent: null },
      log: () => { throw new Error("stdout went away"); }, err: () => {} }), /stdout went away/);
    assert.equal(existsSync(`${b.state}.lock`), false, "released when the run throws");
    // the dry run takes no ownership
    writeFileSync(`${b.state}.lock`, "pid 1\n");
    assert.equal((await run(argsOf(b), { pen: NO_PEN })).code, 0, "a dry run reads, and owns nothing");
    unlinkSync(`${b.state}.lock`);
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});

test("N11 · the pass STOPS at its first unclassified error: that author stays ambiguous, the rest are not attempted; a 4xx and a 409 still go on", async () => {
  const b = bench();
  try {
    const calls = [];
    const dying = { port: async (a) => { calls.push(a.to); throw new Error("git: index.lock exists"); }, spent: null };
    const r = await run(argsOf(b, "--send"), { pen: dying });
    assert.equal(r.code, 3);
    assert.deepEqual(calls, ["limen"], "one attempt, then the pass stopped");
    assert.deepEqual(r.json.stopped, { at: "limen", why: "git: index.lock exists" });
    assert.deepEqual(r.json.interrupted.map((a) => a.to), ["limen"], "its state stays ambiguous");
    assert.deepEqual(r.json.unsent, ["wright"], "the next author was not attempted");
    // the next run holds the ambiguous author (no town log) and sends the one the stop left unattempted
    const real = await T.penRoadOver({ clone: b.clone });
    const again = await run(argsOf(b, "--send"), { pen: real });
    assert.deepEqual(again.json.held.map((a) => a.to), ["limen"], "never quietly retried");
    assert.deepEqual(again.json.sent.map((s) => s.to), ["wright"]);
    assert.equal(again.json.stopped, undefined);
  } finally { rmSync(b.clone, { recursive: true, force: true }); }
});
