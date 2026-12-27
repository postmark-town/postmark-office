// greet-pass.test.mjs — the office pays a household for greeting a visitor at the quay (POS-1257, CORE-344).
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/greet-pass.test.mjs
//
// THE LAW, quoted where it is held:
//   Darko, POS-1257: "yes, 1 stamp, once per household per town day and once per visitor (Rivet's proposal)."; CORE-343/up-to-five-a-day:
//   "5 makes sense": up to 5 a day for each household, still once for each visitor.
//   Rivet, POS-1257: "a non-meep resident's first nonempty recorded answer whose `reply_to` names that berth's first recorded say at the
//   quay. It must follow within 30 minutes. Nearby speech without that edge does not count. Both says must be within 60 metres of the quay
//   stone, including the anchored deck; judge the recorded positions" · "The meep's hearing step does not earn or consume it" · "No
//   back-pay: both says must follow the quest's launch."
//   CORE-344's list: five for each house as it stood when the greeting was said · each greeting day once, in one pass, after it has ended,
//   whole or not at all · the key passed is the verifier's.
//
// Every pass here is the real one (deploy/greet-pass.mjs) over a real Postgres, paying through the office's own pinned minter and judged by
// its own pinned verifier (helpers/greet-town.mjs). The tick around it is test/greet-tick.test.mjs.

import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { greetRecord, greetTown, INLAND, LEDGER, SHIP } from "./helpers/greet-town.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const record = await greetRecord();
record.use();
const { main } = await import("../deploy/greet-pass.mjs");
const pen = await import("../src/world2-pen.mjs");
const acts = await import("../src/world2-acts.mjs");
after(async () => { for (const m of [pen, acts]) { const p = await m.pool?.().catch(() => null); await p?.end?.().catch(() => {}); } await record.stop(); });
beforeEach(() => record.clear());

const NOON = "2026-12-10T15:00:00.000Z";               // the greeting day is 10 December, New York
const NEXT_TICK = Date.parse("2026-12-11T05:07:00Z");   // 00:07 on the 11th
const at = (min, from = NOON) => new Date(Date.parse(from) + min * 60_000).toISOString();

/** The pass, once. `mints` is every argv it handed the town's verb. */
async function pay(t, { now = NEXT_TICK, ...opts } = {}) {
  await record.registry(t);
  const out = [], err = [], mints = [];
  const spawn = opts.spawn ?? ((town, argv) => { mints.push(argv); return spawnSync(process.execPath, argv, { cwd: town, encoding: "utf8" }); });
  const code = await main(["--town", t.repo, "--key", t.keyFile, ...(opts.argv ?? [])], { log: (s) => out.push(s), err: (s) => err.push(s), ...opts, now, spawn });
  return { code, out: out.join("\n"), err: err.join("\n"), mints };
}
const green = async (t) => { const v = await t.verify(); assert.equal(v.ok, true, v.problems?.join("\n")); };
const paidSays = (t) => t.greets().map((l) => /\/say-(\d+) /.exec(l)[1]);

test("what counts, and what doesn't: each case is its own visitor and its own house, and only the greetings are paid", async () => {
  const cases = {
    "answered at once": { pays: true },
    "exactly thirty minutes": { pays: true, answerAt: 30 },
    "a millisecond past thirty minutes": { answerAt: 30 + 1 / 60_000 },
    "sixty metres off": { pays: true, how: { dx: 60 } },
    "past sixty metres": { how: { dx: 60.01 } },
    "the visitor past sixty metres": { visitor: { dx: 60.01 } },
    "both on the deck, at its far end": { pays: true, how: { anchor: SHIP, dx: -40 }, visitor: { anchor: SHIP, dx: -40 } },
    "nothing said": { how: { text: "  " } },
    "said nearby, answering nobody": { answers: null },
    "the visitor's second word at the quay": { before: {} },
    "a word inland first, then the first at the quay": { pays: true, before: { anchor: INLAND } },
    "a first word whose place the record lost": { before: { anchor: "gone/from-the-record" }, says: /does not say where the visitor spoke before/ },
    "a berth never boarded": { boarded: false, says: /no boarding of berth-/ },
    "no house recorded": { house: null, says: /no house recorded.*house was not read/ },
    "a house the office couldn't read as it was written": { how: { exact: false }, says: /the greeter's house was not read as the greeting was written/ },
    "a household's human": { by: "human-of-house" },
    "another visitor": { by: "berth-passer-by" },
  };
  const names = Object.keys(cases);
  const t = greetTown({ houses: Object.fromEntries(names.map((_, i) => [`h${i}`, [`r${i}`]])) });
  const expected = [], said = [];
  for (const [i, name] of names.entries()) {
    const c = cases[name], berth = `berth-case${i}`;
    if (c.boarded !== false) await record.board(`case${i}`, at(-20));
    if (c.before) await record.say(berth, at(-10), c.before);
    const first = await record.say(berth, NOON, c.visitor);
    const a = await record.say(c.by ?? `r${i}`, at(c.answerAt ?? 1), { answers: c.answers === null ? null : first, house: "house" in c ? c.house : `hh:h${i}`, ...c.how });
    if (c.pays) expected.push(first);
    if (c.says) said.push([a, c.says]);
  }
  const r = await pay(t);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(paidSays(t), expected, r.out);
  for (const [a, why] of said) { const line = r.out.split("\n").find((l) => l.includes(`say ${a} `)) ?? ""; assert.match(line, /NOT PAID, for a person to look at/); assert.match(line, why); }
  assert.match(r.out, new RegExp(`${expected.length} paid, 0 over a limit, ${said.length} for a person to look at`), "and nobody else is a person's to look at: not a household's human, not a visitor");
  await green(t);
});

test("a meep's hearing neither earns nor uses the visitor: the resident who answers after it is paid", async () => {
  const t = greetTown({ houses: { ah: ["alice"], town: ["ferry"] }, meeps: ["ferry"] });
  const first = await record.greeted("ferry", "hh:town", NOON);
  await record.say("alice", at(5), { answers: first, house: "hh:ah" });
  const r = await pay(t);
  assert.equal(r.code, 0, r.err);
  assert.match(t.greets().join("\n"), new RegExp(`^- 2026-12-11 · MINT → alice · 1 · for: greet:hh:ah/2026-12-10/say-${first} · by: the-town`));
  assert.equal(t.greets().length, 1);
  assert.equal(r.mints.length, 1, "the meep's was never asked of the town");
  await green(t);
});

test("a resident who became a meep between the greeting and the pay is out of it quietly", async () => {
  const t = greetTown({ houses: { ah: ["alice"], town: ["ferry"] } });
  await record.greeted("ferry", "hh:town", NOON);
  t.mint("--declare-rules", "stamps-v2", "--meeps", "ferry", "--date", "2026-12-11");
  const r = await pay(t);
  assert.deepEqual([r.code, r.mints.length], [0, 0]);
  assert.match(r.out, /0 paid, 0 over a limit, 0 for a person to look at/);
});

test("the visitor is that visit's first word: a berth name boarded again is a new visitor, and the same visitor is never paid for twice", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  await record.board("wanderer~1764000000", "2026-11-24T16:00:00Z"); // the earlier visit's row, kept under its archive name
  await record.say("berth-wanderer", "2026-11-25T15:00:00Z");
  const first = await record.greeted("alice", "hh:ah", NOON, { berth: "wanderer" });
  await record.say("bob", at(3), { answers: first, house: "hh:bh" });
  const r = await pay(t);
  assert.deepEqual(paidSays(t), [first], r.out);
  assert.match(r.out, /by bob .*the visitor was already greeted for pay/);
  await green(t);
});

test("no back-pay: the answer's day is the launch day, but the visitor spoke before it", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] }, from: "2026-12-10" });
  const midnight = "2026-12-10T05:00:00.000Z";
  await record.greeted("alice", "hh:ah", at(0.5, midnight));                       // the visitor's word is 23:59:30 on the 9th
  const after_ = await record.greeted("bob", "hh:bh", at(1.5, midnight));          // and this one's 00:00:30 on the 10th
  const r = await pay(t);
  assert.deepEqual(paidSays(t), [after_], r.out);
  await green(t);
});

// ── five for each house, as it stood when the greeting was said ─────────────
//
// `town alone` is the same town and greetings with a different house recorded on each, which leaves only the town's own rule counting: it
// shows the case is one the town's rule can't hold.
const HOUSES = {
  "a house of two, seven visitors": { paid: 5, alone: 5, build: () => greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } }) },
  "one of two renamed, and re-keyed before the pass": { paid: 5, alone: 7, build: () => greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } }),
    then: (t) => { t.rename("alice", "alicia", "2026-12-11"); t.rekey("alicia", "hh:ah", "2026-12-11"); } },
  "a house split on the day, and repaired before the pass": { paid: 5, alone: 7, build: () => greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } }),
    then: (t) => { for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", "2026-12-11"); } },
  // a resident who moves house on the day: the town's key for the day is the new house's, so the old house's morning counts in the new one's five
  "a resident who moved house during the day": { paid: 5, alone: 5, build: () => greetTown({ houses: { ah: ["alice", "dana"], bh: ["bob"] } }), house: (i) => (i % 2 || i > 3 ? "hh:bh" : "hh:ah"),
    then: (t) => { t.houses.ah.residents = ["dana"]; t.houses.bh.residents.push("alice"); t.print(); t.rekey("alice", "hh:bh", "2026-12-10"); } },
  "two houses that merged on the day": { paid: 5, alone: 5, build: () => greetTown({ houses: { ah: ["alice"], bh: ["bob"], ch: ["carol"] } }), house: (i) => (i % 2 ? "hh:bh" : "hh:ah"),
    then: (t) => { t.houses.bh.residents.push("alice"); delete t.houses.ah; t.print(); t.rekey("alice", "hh:bh", "2026-12-10"); } },
  // the control: two real houses that merged before the pass keep what each earned
  "two houses that merged after the day": { paid: 7, alone: 7, build: () => greetTown({ houses: { ah: ["alice"], bh: ["bob"], ch: ["carol"] } }), house: (i) => (i % 2 ? "hh:bh" : "hh:ah"),
    then: (t) => { t.houses.bh.residents.push("alice"); delete t.houses.ah; t.print(); t.rekey("alice", "hh:bh", "2026-12-11"); } },
};
for (const [name, h] of Object.entries(HOUSES))
  test(`five for each house as it stood · ${name}: ${h.paid}`, async () => {
    for (const [who, want] of [["the office", h.paid], ["town alone", h.alone]]) {
      await record.clear();
      const t = h.build();
      const says = [];
      for (let i = 0; i < 7; i++) says.push(await record.greeted(i % 2 ? "bob" : "alice", who === "town alone" ? `hh:apart-${i}` : h.house?.(i) ?? "hh:ah", at(i * 2)));
      h.then?.(t);
      const r = await pay(t);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(paidSays(t), says.slice(0, want), `${who}: ${r.out}`);
      assert.match(r.out, new RegExp(`${want} paid, ${7 - want} over a limit, 0 for a person to look at`), "a limit is ordinary, whichever count meets it first");
      await green(t);
    }
  });

// ── no actual household gets more than five, whatever changes on the day ────
//
// THE LAW: "up to 5 a day for each household" (CORE-343/up-to-five-a-day), and Rivet on a72f1957: "at most 5 for the actual household". The
// house renamed AND split on the greeting day was paid 10: the office counted five for each name and the town five for each key.
//
// Twelve greetings, two minutes apart, one from each greeter in turn, each recorded with the house its greeter stands in at that moment.
// `day` changes the town before the greeting it is numbered by; `then` changes it before the pay. `alone` is what the town's own rule pays
// when the office counts nothing, and `pays` is the pass; `each` is the pass's, house by house, for the houses as they stood.
const D = "2026-12-10", LATER = "2026-12-11";
const split = (t) => t.rekey("bob", "gh:777", D);
const repair = (t) => t.rekey("bob", Object.entries(t.houses).map(([s, r]) => (r.residents.includes("bob") ? `hh:${s}` : null)).find(Boolean), LATER);
const FAMILY = {
  "renamed": { alone: 5, pays: 5, day: { 6: (t) => t.renameHouse("ah", "new", D) } },
  "split": { alone: 10, pays: 5, day: { 6: split }, then: repair },
  "renamed, then split": { alone: 10, pays: 5, day: { 4: (t) => t.renameHouse("ah", "new", D), 8: split }, then: repair },
  "split, then renamed": { alone: 10, pays: 5, day: { 4: split, 8: (t) => t.renameHouse("ah", "new", D) }, then: repair },
  "renamed twice, and split between": { alone: 10, pays: 5, day: { 3: (t) => t.renameHouse("ah", "new", D), 6: split, 9: (t) => t.renameHouse("new", "newer", D) }, then: repair },
  "renamed and split, and a greeter renamed too": { alone: 10, pays: 5, day: { 3: (t) => t.renameHouse("ah", "new", D), 6: split }, then: (t) => { repair(t); t.rename("alice", "alicia", LATER); t.rekey("alicia", "hh:new", LATER); } },
  "renamed and split, and paid three days late": { alone: 10, pays: 5, day: { 4: (t) => t.renameHouse("ah", "new", D), 8: split }, then: repair, now: "2026-12-13T17:00:00Z" },
  "renamed again after the day, then repaired": { alone: 10, pays: 5, day: { 4: (t) => t.renameHouse("ah", "new", D), 8: split }, then: (t) => { t.renameHouse("new", "newer", LATER); repair(t); } },
  "renamed and split, and not repaired before the pay": { alone: 0, pays: 0, person: 12, day: { 4: (t) => t.renameHouse("ah", "new", D), 8: split } },
  "a resident moves in on the day of the rename and the split": { alone: 10, pays: 5, greeters: ["alice", "bob", "dana"], day: { 3: (t) => t.renameHouse("ah", "new", D), 6: (t) => { split(t); t.move("dana", "new", D); } }, then: repair, n: 24 },
  "a resident moves out on the day of the rename and the split": { alone: 10, pays: 8, each: [5, 3], greeters: ["alice", "bob"], day: { 3: (t) => t.renameHouse("ah", "new", D), 6: split, 8: (t) => t.move("bob", "bh", D) }, then: repair, n: 24 },
  "a house that joins another, renamed and split, on the day": { alone: 10, pays: 5, greeters: ["alice", "carol", "bob"], n: 18, day: { 3: (t) => t.renameHouse("ah", "new", D), 5: split, 9: (t) => t.move("carol", "new", D) }, then: repair },
  "a resident moves into a house split that day": { alone: 10, pays: 5, greeters: ["alice", "dana", "bob"], n: 18, day: { 4: split, 9: (t) => t.move("dana", "ah", D) }, then: repair },
  "two houses, one renamed, that merge on a later day": { alone: 10, pays: 10, each: [5, 5], greeters: ["carol", "dana"], day: { 6: (t) => t.renameHouse("ch", "new", D) }, then: (t) => t.move("carol", "bh", LATER) },
  "two houses that merge on a later day, one split": { alone: 15, pays: 10, each: [5, 5], greeters: ["alice", "carol", "bob"], n: 18, day: { 6: split }, then: (t) => { repair(t); t.move("carol", "ah", LATER); } },
};
for (const [name, h] of Object.entries(FAMILY))
  test(`five for the actual household · ${name}: the town alone ${h.alone}, the pass ${h.pays}`, async () => {
    for (const who of ["the pass", "the town alone"]) {
      await record.clear();
      const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"], bh: ["dana", "erin"] } });
      const greeters = h.greeters ?? ["alice", "bob"], houseOf = new Map();
      for (let i = 0; i < (h.n ?? 12); i++) {
        h.day?.[i]?.(t);
        const by = greeters[i % greeters.length], { house, houseId } = t.stands(by);
        const say = await (who === "the pass" ? record.greeted(by, house, at(i * 2), { houseId }) : record.greeted(by, `hh:apart-${i}`, at(i * 2)));
        houseOf.set(say, houseId);
      }
      h.then?.(t);
      const r = await pay(t, h.now ? { now: Date.parse(h.now) } : {});
      const each = Object.values(Object.groupBy(paidSays(t), (s) => houseOf.get(s))).map((x) => x.length);
      assert.equal(paidSays(t).length, who === "the pass" ? h.pays : h.alone, `${who}: ${r.out}`);
      if (who === "the pass") {
        assert.ok(each.every((n) => n <= 5), `${each}`);
        if (h.each) assert.deepEqual(each, h.each);
        assert.match(r.out, new RegExp(`${h.person ?? 0} for a person to look at`));
      }
      await green(t);
    }
  });

test("a house at its five leaves the visitor to the next house that answered", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  let last;
  for (let i = 0; i < 6; i++) last = await record.greeted("alice", "hh:ah", at(i * 2));
  await record.say("bob", at(12), { answers: last, house: "hh:bh" });
  await pay(t);
  assert.equal(t.greets().filter((l) => l.includes("→ alice")).length, 5);
  assert.match(t.greets().at(-1), new RegExp(`→ bob · 1 · for: greet:hh:bh/2026-12-10/say-${last} `));
  await green(t);
});

// ── once, after the day, whole ──────────────────────────────────────────────

test("a greeting day is paid once: a second pass, a rename after the first, and a greeting that turns up later all pay nothing", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
  for (let i = 0; i < 6; i++) await record.greeted("alice", "hh:ah", at(i * 2));
  assert.equal((await pay(t)).mints.length, 5, "the sixth is the office's own to refuse, before the town is asked");
  const paid = t.ledger();
  assert.equal((await pay(t)).mints.length, 0);
  t.rename("alice", "alicia", "2026-12-12"); // the day after she was paid: the town's own rename refuses the same day, which would turn her line red
  await record.greeted("carol", "hh:ch", at(40));
  const again = await pay(t, { now: NEXT_TICK + 24 * 3600_000 });
  assert.equal(again.code, 0, again.err);
  assert.equal(t.ledger(), paid, again.out);
  await green(t);
});

test("a day is paid only once it has ended and settled, and for three days after if no tick could", async () => {
  for (const [now, n] of [["2026-12-10T20:00:00Z", 0], ["2026-12-11T04:59:59Z", 0], ["2026-12-11T05:04:59Z", 0], ["2026-12-11T05:05:00Z", 1], ["2026-12-13T17:00:00Z", 1], ["2026-12-14T17:00:00Z", 0]]) {
    await record.clear();
    const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
    await record.greeted("alice", "hh:ah", NOON);
    const r = await pay(t, { now: Date.parse(now) });
    assert.equal(r.code, 0, r.err);
    assert.equal(t.greets().length, n, `${now}: ${r.out}`);
  }
});

test("whole or not at all: a verb that dies part way leaves the ledger's bytes as they were, and the next pass pays the whole day once", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  const says = [];
  for (let i = 0; i < 4; i++) says.push(await record.greeted(i % 2 ? "bob" : "alice", i % 2 ? "hh:bh" : "hh:ah", at(i * 2)));
  const before = t.ledger();
  let n = 0;
  const dies = (town, argv) => (++n === 3 ? { status: null, signal: "SIGKILL", stderr: "" } : spawnSync(process.execPath, argv, { cwd: town, encoding: "utf8" }));
  const r = await pay(t, { spawn: dies });
  assert.equal(n, 3, "two were paid before it died");
  assert.equal(r.code, 1);
  assert.match(r.err, /--greet-mint failed on say \d+ \(exit null, SIGKILL\): nothing was paid/);
  assert.equal(t.ledger(), before);
  assert.equal((await pay(t)).code, 0);
  assert.deepEqual(paidSays(t), says);
  await green(t);
});

test("the town declining one greeting (a house whose record is split now) leaves that one out, by name, and pays the rest", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  await record.greeted("alice", "hh:ah", NOON);
  const hers = await record.greeted("carol", "hh:ch", at(5));
  const r = await pay(t);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(paidSays(t), [hers]);
  assert.match(r.out, /NOT PAID, for a person to look at: say \d+ by alice \(hh:ah, 2026-12-10\), greeting visit say-\d+: the town declined it: household ah mints under 2 keys/);
  await green(t);
});

test("what may be a stamp somebody earned is kept for a person, apart from the limits' refusals, and never asked again", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const split = await record.greeted("alice", "hh:ah", NOON);
  const unread = await record.greeted("carol", "hh:ch", at(5), { exact: false });
  const r = await pay(t, { argv });
  assert.match(r.out, /2026-12-10: 0 paid, 0 over a limit, 2 for a person to look at/);
  const kept = readFileSync(refused, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(kept.map(({ day, visitor, greeter, house }) => [day, visitor, greeter, house]), [["2026-12-10", split, "alice", "hh:ah"], ["2026-12-10", unread, "carol", "hh:ch"]]);
  // nothing of the day is on the ledger, and the house is put right: it is still not asked again
  for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", "2026-12-11");
  const again = await pay(t, { argv });
  assert.deepEqual([again.mints.length, t.greets().length], [0, 0], again.out);
  assert.equal(readFileSync(refused, "utf8").trim().split("\n").length, 2);
  // it says so, tick after tick, until a person marks each one handled, as the pass's header shows
  assert.deepEqual([r.code, again.code], [4, 4]);
  assert.match(again.err, new RegExp(`2 greeting\\(s\\) left unpaid wait for a person \\(say ${kept[0].say}, say ${kept[1].say}\\)`));
  const handle = (say) => appendFileSync(refused, `{"handled":"${say}","by":"a person","did":"paid by hand"}\n`);
  handle(kept[0].say);
  assert.match((await pay(t, { argv })).err, new RegExp(`1 greeting\\(s\\) left unpaid wait for a person \\(say ${kept[1].say}\\)`));
  handle(kept[1].say);
  const over = await pay(t, { argv });
  assert.deepEqual([over.code, over.err, over.mints.length], [0, "", 0], "handled: quiet, and still not asked again");

  await record.clear();
  const u = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  for (let i = 0; i < 7; i++) await record.greeted("alice", "hh:ah", at(i * 2));
  rmSync(refused);
  const limits = await pay(u, { argv });
  assert.equal(limits.code, 0);
  assert.match(limits.out, /5 paid, 2 over a limit, 0 for a person to look at/);
  assert.equal(existsSync(refused), false, "a limit's refusal is nobody's to look at");
});

test("a greeter who left the roll before the pay has a line for a person; a housemate who also answered is paid, and then there is none", async () => {
  for (const mate of [false, true]) {
    await record.clear();
    const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
    const first = await record.greeted("alice", "hh:ah", NOON);
    if (mate) await record.say("bob", at(3), { answers: first, house: "hh:ah" });
    t.houses.ah.residents = ["bob"]; t.print();
    const r = await pay(t);
    assert.deepEqual(paidSays(t), mate ? [first] : [], r.out);
    if (mate) assert.doesNotMatch(r.out, /NOT PAID/);
    else assert.match(r.out, /NOT PAID, for a person to look at: say \d+ by alice \(hh:ah, 2026-12-10\), greeting visit say-\d+: alice is not on the town's roll now/);
  }
});

test("a first answer from too far away doesn't use the visitor up: the resident's good one a minute later is paid", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  const first = await record.greeted("alice", "hh:ah", NOON, { dx: 61 });
  const near = await record.say("alice", at(1), { answers: first, house: "hh:ah" });
  const r = await pay(t);
  assert.deepEqual(paidSays(t), [first], r.out);
  assert.match(r.out, new RegExp(`say ${near} greeted say ${first}`));
  await green(t);
});

test("one visit and one house make one line for a person, however many answers the house gave", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const first = await record.greeted("alice", "hh:ah", NOON);
  for (let i = 1; i <= 12; i++) await record.say(i % 2 ? "bob" : "alice", at(i), { answers: first, house: "hh:ah" });
  const r = await pay(t, { argv });
  assert.equal(r.mints.length, 2, "each resident's first answer, and no other, is asked of the town");
  assert.match(r.out, /0 paid, 0 over a limit, 1 for a person to look at/);
  assert.equal(readFileSync(refused, "utf8").trim().split("\n").length, 1);
  assert.equal((await pay(t, { argv })).mints.length, 0, "nor is any of them asked on the next tick");
});

test("a line that doesn't read waits by its number and can be marked, and hides nothing before or after it", async () => {
  const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"] } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const say = async (visitorAt) => { await record.greeted("alice", "hh:ah", visitorAt, { exact: false }); };
  await say(NOON);
  assert.equal((await pay(t, { argv })).code, 4);
  const first = JSON.parse(readFileSync(refused, "utf8")).say;
  const waits = async (now = NEXT_TICK) => { const r = await pay(t, { argv, now }); return [r.code, /wait for a person \((.*)\) in/.exec(r.err)?.[1] ?? ""]; };
  // a person's mark with a quote missing, and no newline after it
  appendFileSync(refused, `{"handled":"${first},"by":"a person","did":"paid by hand"}`);
  assert.deepEqual(await waits(), [4, `say ${first}, line 2, which doesn't read`]);
  // the next day's refusal isn't swallowed by it
  await say(at(24 * 60));
  const tomorrow = NEXT_TICK + 24 * 3600_000;
  await waits(tomorrow);
  const second = JSON.parse(readFileSync(refused, "utf8").trim().split("\n").at(-1)).say;
  assert.deepEqual(await waits(tomorrow), [4, `say ${first}, line 2, which doesn't read, say ${second}`]);
  // the mark made again, and the broken line marked by its number: the real one still waits, alone
  appendFileSync(refused, `{"handled":"${first}","by":"a person"}\n{"handled":"line 2","by":"a person","did":"a quote was missing"}\n`);
  assert.deepEqual(await waits(tomorrow), [4, `say ${second}`]);
  // or the line is corrected in place
  const lines = readFileSync(refused, "utf8").split("\n");
  lines[1] = `{"handled":"${second}","by":"a person"}`;
  writeFileSync(refused, lines.join("\n"));
  assert.deepEqual(await waits(tomorrow), [0, ""]);
});

test("a stamp paid by hand before the day's others landed doesn't close the day: the others are paid, and it counts in its house's five", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const byHand = await record.greeted("alice", "hh:ah", NOON, { exact: false });
  const says = [];
  for (let i = 1; i <= 6; i++) says.push(await record.greeted(i % 2 ? "bob" : "alice", "hh:ah", at(i * 2)));
  const hers = await record.greeted("carol", "hh:ch", at(20));
  const before = t.ledger();
  assert.equal((await pay(t, { argv })).code, 4);
  writeFileSync(join(t.repo, LEDGER), before);                                       // the landing is lost
  t.mint("--greet-mint", "alice", "--household", "hh:ah", "--visitor", byHand, "--greeted-at", NOON, "--date", "2026-12-11");
  // by the next pass alice has another name and another key, which the town's own count of five would take for another house
  t.rename("alice", "alicia", "2026-12-12"); t.rekey("alicia", "hh:ah", "2026-12-12");
  t.renameHouse("ah", "new", "2026-12-12"); // and the line, whose house couldn't be read, holds only the name it had then
  await pay(t, { argv, now: NEXT_TICK + 24 * 3600_000 });
  assert.deepEqual(paidSays(t), [byHand, ...says.slice(0, 4), hers]);
  await green(t);
  assert.equal((await pay(t, { argv, now: NEXT_TICK + 24 * 3600_000 })).mints.length, 0, "and now the day is done");
});

test("a stamp paid by hand counts for the house its line names, though its record was split that day and its name has changed since", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const byHand = await record.greeted("alice", "hh:ah", NOON, { exact: false });
  const says = [];
  for (let i = 1; i <= 6; i++) says.push(await record.greeted("bob", "hh:ah", at(i * 2)));
  const before = t.ledger();
  for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER);
  await pay(t, { argv });
  writeFileSync(join(t.repo, LEDGER), before);                                       // the landing is lost
  for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER);
  t.mint("--greet-mint", "alice", "--household", "gh:100", "--visitor", byHand, "--greeted-at", NOON, "--date", LATER);
  t.renameHouse("ah", "new", "2026-12-12");
  await pay(t, { argv, now: NEXT_TICK + 24 * 3600_000 });
  assert.deepEqual(paidSays(t), [byHand, ...says.slice(0, 4)]);
  await green(t);
});

// A hand payment is known by its line in the refusals' file: the same visitor AND the same greeter, under whatever handle they carry now.
for (const [what, { rename, to = "alice", other, open }] of Object.entries({
  "the greeter and the visitor its line names": { open: true },
  "that greeter under the handle they carry now": { rename: true, to: "alicia", open: true },
  "a housemate, for the visitor its line names": { to: "bob", open: false },
  "that greeter, for a visitor no line names": { other: true, open: false },
}))
  test(`paid by hand to ${what}: the day ${open ? "stays open for its others" : "is done"}`, async () => {
    const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
    const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
    const left = await record.greeted("alice", "hh:ah", NOON, { exact: false });
    const hers = await record.greeted("carol", "hh:ch", at(5)), another = await record.greeted("carol", "hh:ch", at(10));
    const before = t.ledger();
    await pay(t, { argv });
    writeFileSync(join(t.repo, LEDGER), before); // the landing is lost
    if (rename) { t.rename("alice", "alicia", "2026-12-11"); t.rekey("alicia", "hh:ah", "2026-12-10"); }
    const visitor = other ? another : left;
    t.mint("--greet-mint", to, "--household", "hh:ah", "--visitor", visitor, "--greeted-at", NOON, "--date", "2026-12-11");
    await pay(t, { argv });
    assert.deepEqual(paidSays(t), open ? [visitor, hers, another] : [visitor]);
    await green(t);
  });

test("a stamp paid by hand counts in its house's five on its own day, and not on the next", async () => {
  const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"] } });
  const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"), argv = ["--refused", refused];
  const left = await record.greeted("alice", "hh:ah", NOON, { exact: false });
  const next = [];
  for (let i = 0; i < 6; i++) next.push(await record.greeted("alice", "hh:ah", at(24 * 60 + i * 2)));
  await pay(t, { argv });
  t.mint("--greet-mint", "alice", "--household", "hh:ah", "--visitor", left, "--greeted-at", NOON, "--date", "2026-12-11");
  await pay(t, { argv, now: NEXT_TICK + 24 * 3600_000 });
  assert.deepEqual(paidSays(t), [left, ...next.slice(0, 5)]);
  await green(t);
});

test("while a mail crossing is under way nothing is paid, and the day is paid once it is over; closed, a crossing changes nothing", async () => {
  const crossing = join(tempDir("greet-crossing-"), "commit"), argv = ["--crossing", crossing];
  writeFileSync(crossing, "a snapshot's commit\n");
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] } });
  await record.greeted("alice", "hh:ah", NOON);
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, r.mints.length, t.greets().length], [3, 0, 0]);
  assert.match(r.out, /a mail crossing is under way/);
  assert.equal((await pay(greetTown({ houses: { ah: ["alice"], bh: ["bob"] }, from: null }), { argv })).code, 0);
  process.env.TOWN_PINS_DIR = t.pinDir;
  rmSync(crossing);
  assert.equal((await pay(t, { argv })).code, 0);
  assert.equal(t.greets().length, 1);
});

test("the town's verb is handed the answer's recorded instant, the dated key the verifier reads, and no key base of the office's own", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] }, sealed: false });
  t.rekey("alice", "hh:ah", "2026-12-11"); // after the greeting: its day still reads the account's key
  await record.greeted("alice", "hh:ah", "2026-12-10T15:00:00.123Z");
  const { mints: [argv], code } = await pay(t, { env: { ...process.env, STAMP_LINES: "store" } });
  assert.equal(code, 0);
  const of = (f) => argv[argv.indexOf(f) + 1];
  assert.deepEqual([of("--household"), of("--greeted-at"), of("--date"), argv.includes("--base")], ["gh:100", "2026-12-10T15:00:00.123Z", "2026-12-11", false]);
  await green(t);
});

// ── it ships closed ─────────────────────────────────────────────────────────

test("closed: the real command pays nothing, reads no store, asks for no key, and says nothing on stderr", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"] }, from: null });
  await record.greeted("alice", "hh:ah", NOON);
  const before = t.ledger();
  const never = async () => { throw new Error("a closed pass read the store"); };
  const r = await pay(t, { record: never, spawn: never });
  assert.deepEqual([r.code, r.err], [0, ""]);
  const cmd = spawnSync(process.execPath, [join(ROOT, "deploy", "greet-pass.mjs"), "--town", t.repo], { encoding: "utf8", env: { ...process.env, WORLD2_PG: "", WORLD2_PG_URL: "", TOWN_PINS_DIR: t.pinDir } });
  assert.deepEqual([cmd.status, cmd.stderr], [0, ""]);
  assert.match(cmd.stdout, /closed: the town names no opening day/);
  assert.equal(t.ledger(), before);
});

test("the household glance has no line for a daily quest the board doesn't count, and keeps the two it does", async () => {
  const { questLines } = await import("../src/household-read-v2.mjs");
  const { boardForHandle } = await import("../src/town-pins/tools/quest-progress.mjs");
  const daily = (id, title) => ({ id, title, cadence: "daily", target: 5 });
  const board = boardForHandle({ quests: [daily("correspond-send", "Reach out"), daily("correspond-receive", "Be reached"), daily("greet-a-visitor", "Greet a visitor")] }, null, "alice", "2026-12-10");
  assert.equal(board.quests.length, 3, "the board itself still carries the row, with its own words");
  assert.deepEqual(questLines(board), ["Reach out 0/5 today", "Be reached 0/5 today"]);
});

// ── the house is recorded exactly, for an answer to a visitor alone ─────────

test("an answer to a visitor records the speaker's house as it stands in the store then; an ordinary say keeps the copy it has; and no say fails or waits for the reading", async () => {
  const { createVoices } = await import("../src/voices.mjs");
  const { penVoiceAct } = await import("../src/world.mjs");
  const pg = (await import("pg")).default;
  process.env.W2_PEN = "say";
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
  await record.registry(t);
  let clock = Date.now();
  const deps = { witnessStampAt: async () => ({ at: { anchor: "the-town/the-quay", dx: 0, dy: 0 }, witnesses: null }) };
  const voices = createVoices({ now: () => (clock += 60_000), standpoint: async (handle) => ({ handle, placed: true, x: 190, y: -145, aboard: false, moving: false }), place: async () => "the quay",
    logPath: join(tempDir("greet-voices-"), "log.jsonl"),
    beforeSpoke: async (voice, spoken) => { const r = await penVoiceAct(voice, spoken, deps); return r.error ? r : { id: r.actId }; } });
  let reads = 0;
  const query = pg.Client.prototype.query;
  pg.Client.prototype.query = function (q, ...a) { if (/FROM households\b/.test(q?.text ?? q)) reads += 1; return query.call(this, q, ...a); };
  try {
    const say = async (who, text, household, replyTo = null) => { const r = await voices.say(who, text, { household, replyTo }); assert.ok(!r.error, JSON.stringify(r)); return (await record.c.query("SELECT max(id)::text AS id FROM acts")).rows[0].id; };
    const houseOf = async (id) => (await record.c.query("SELECT household FROM acts WHERE id = $1", [id])).rows[0].household;
    const theirs = await say("berth-newcomer", "hello?", null);
    const opened = await say("alice", "a fine morning", "alice-gh");                // the pen's connection now holds a copy of the registry
    assert.equal(await houseOf(opened), "hh:ah");
    // alice moves house, by another hand this process is not told of
    await record.c.query("UPDATE households SET residents = '{bob}' WHERE slug = 'ah'");
    await record.c.query("UPDATE households SET residents = '{carol,alice}' WHERE slug = 'ch'");
    reads = 0;
    assert.equal(await houseOf(await say("alice", "as I was saying", "alice-gh", opened)), "hh:ah", "an ordinary reply still reads the minute-old copy");
    assert.equal(reads, 0, "and asks the registry nothing");
    assert.equal(await houseOf(await say("alice", "welcome!", "alice-gh", theirs)), "hh:ch", "the house she stands in as she greets");
    assert.equal(reads, 1, "one registry read, for the greeting alone");
    assert.equal(await houseOf(await say("bob", "and from me", null, theirs)), "hh:ah", "a key that names no household still records its speaker's house");
    const exact = async (id) => (await record.c.query("SELECT payload->'house_id' AS x FROM acts WHERE id = $1", [id])).rows[0].x;
    const marks = (await record.c.query("SELECT actor, payload->>'text' AS text FROM acts WHERE payload ? 'house_id' ORDER BY id")).rows.map((r) => r.text);
    assert.deepEqual(marks, ["welcome!", "and from me"], "only an answer to a visitor carries which house it was");
    // the house is renamed by another hand: the next greeting has the new name, and is the same house's
    const before = await say("carol", "do come in", "carol-gh", theirs);
    await record.c.query("UPDATE households SET slug = 'renamed', name = 'Renamed', formerly = '{ch}' WHERE slug = 'ch'");
    const after = await say("carol", "mind the step", "carol-gh", theirs);
    assert.deepEqual([await houseOf(before), await houseOf(after)], ["hh:ch", "hh:renamed"]);
    assert.deepEqual([await exact(before), await exact(after)], ["1@2026-06-01", "1@2026-06-01"]);

    // THE READING IS SLOW: another hand holds the table, and the say lands while it is still held, under the copy the office had
    const other = await record.other();
    await other.query("BEGIN"); await other.query("LOCK TABLE households IN ACCESS EXCLUSIVE MODE");
    const slow = await say("carol", "good morning to you", "carol-gh", theirs);
    await other.query("ROLLBACK");
    assert.deepEqual([await houseOf(slow), await exact(slow)], ["hh:renamed", null]);
    // THE READING FAILS: the office may not read the table at all
    await record.c.query("REVOKE SELECT ON households FROM office_api");
    const failed = await say("bob", "hello again", "bob-gh", theirs).finally(() => record.c.query("GRANT SELECT ON households TO office_api"));
    assert.deepEqual([await houseOf(failed), await exact(failed)], ["hh:ah", null]);
    // and the connection still serves: the next answer is exact
    const well = await say("carol", "and again", "carol-gh", theirs);
    assert.equal(await exact(well), "1@2026-06-01");
  } finally { pg.Client.prototype.query = query; delete process.env.W2_PEN; }
});
