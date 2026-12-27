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
  // a resident who moves house on the day: the town's key for the day is the new house's, so the town has the two share one five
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
  "a resident moves in on the day of the rename and the split": { alone: 10, pays: 7, each: [5, 2], greeters: ["alice", "bob", "dana"], day: { 3: (t) => t.renameHouse("ah", "new", D), 6: (t) => { split(t); t.move("dana", "new", D); } }, then: repair, n: 24 },
  "a resident moves out on the day of the rename and the split": { alone: 10, pays: 8, each: [5, 3], greeters: ["alice", "bob"], day: { 3: (t) => t.renameHouse("ah", "new", D), 6: split, 8: (t) => t.move("bob", "bh", D) }, then: repair, n: 24 },
  "a house that joins another, renamed and split, on the day": { alone: 10, pays: 7, each: [5, 2], greeters: ["alice", "carol", "bob"], n: 18, day: { 3: (t) => t.renameHouse("ah", "new", D), 5: split, 9: (t) => t.move("carol", "new", D) }, then: repair },
  "a resident moves into a house split that day": { alone: 10, pays: 7, each: [5, 2], greeters: ["alice", "dana", "bob"], n: 18, day: { 4: split, 9: (t) => t.move("dana", "ah", D) }, then: repair },
  "a house takes the name another gave up that day": { alone: 10, pays: 10, each: [5, 5], greeters: ["alice", "carol"], day: { 4: (t) => t.renameHouse("ah", "new", D), 6: (t) => t.renameHouse("ch", "ah", D) } },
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
  const handle = (say) => appendFileSync(refused, `{"handled":"${say}","by":"a person","why":"not to be paid"}\n`);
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
  appendFileSync(refused, `{"handled":"${first},"by":"a person","why":"not to be paid"}`);
  assert.deepEqual(await waits(), [4, `say ${first}, line 2, which doesn't read`]);
  // the next day's refusal isn't swallowed by it
  await say(at(24 * 60));
  const tomorrow = NEXT_TICK + 24 * 3600_000;
  await waits(tomorrow);
  const second = JSON.parse(readFileSync(refused, "utf8").trim().split("\n").at(-1)).say;
  assert.deepEqual(await waits(tomorrow), [4, `say ${first}, line 2, which doesn't read, say ${second}`]);
  // the mark made again, and the broken line marked by its number: the real one still waits, alone
  appendFileSync(refused, `{"handled":"${first}","by":"a person"}\n{"handled":"line 2","by":"a person","why":"a quote was missing"}\n`);
  assert.deepEqual(await waits(tomorrow), [4, `say ${second}`]);
  // or the line is corrected in place
  const lines = readFileSync(refused, "utf8").split("\n");
  lines[1] = `{"handled":"${second}","by":"a person"}`;
  writeFileSync(refused, lines.join("\n"));
  assert.deepEqual(await waits(tomorrow), [0, ""]);
});

// ── a person approves a line, and the next pass pays it on the same road ────
//
// `left` is a town and a day the pass has been over once, with one line left for a person, and what that person writes under it.
const dayOfTick = (ms) => new Date(ms).toISOString().slice(0, 10);
const answer = (file, row) => appendFileSync(file, JSON.stringify(row) + "\n");
const linesOf = (file) => readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const refusals = () => { const refused = join(tempDir("greet-refused-"), "greet-refused.jsonl"); return { refused, argv: ["--refused", refused] }; };

test("an approved greeting is paid by the next pass, though its day is done, and once", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const { refused, argv } = refusals();
  const hers = await record.greeted("alice", "hh:ah", NOON), other = await record.greeted("carol", "hh:ch", at(5));
  assert.equal((await pay(t, { argv })).code, 4);
  assert.deepEqual(paidSays(t), [other]);
  const [{ say }] = linesOf(refused);
  for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER);
  answer(refused, { approve: say, by: "a person" });
  answer(refused, { handled: `day ${D}`, by: "a person" });
  await record.greeted("carol", "hh:ch", at(40)); // one that turns up after its day was paid is still not due
  // long after the days a pass looks back over
  const r = await pay(t, { argv, now: NEXT_TICK + 9 * 24 * 3600_000 });
  assert.deepEqual([r.code, r.err, paidSays(t)], [0, "", [other, hers]], r.out);
  await green(t);
  assert.deepEqual([(await pay(t, { argv, now: NEXT_TICK + 9 * 24 * 3600_000 })).mints.length, linesOf(refused).length], [0, 4]);
});

/** A house whose record is split (bob keyed apart), and `n` greetings alice and bob gave in turn: the pass has been over the day once and the town declined them all. `repair` puts the record right. */
async function declinedByTheTown(n = 1) {
  const t = greetTown({ houses: { ah: ["alice", "bob"], bh: ["dana"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const { refused, argv } = refusals(), visitors = [], first = t.ledger();
  for (let i = 0; i < n; i++) visitors.push(await record.greeted(i % 2 ? "bob" : "alice", "hh:ah", at(i * 2)));
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, paidSays(t), t.ledger()], [4, [], first]);
  const says = linesOf(refused).map((l) => l.say);
  assert.equal(says.length, n);
  return { t, refused, argv, visitors, says,
    repair: () => { for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER); },
    approve: (...them) => { for (const say of them) answer(refused, { approve: say, by: "a person" }); } };
}

// CAN AN APPROVAL MAKE A SIXTH? Seven of one house, declined and then approved. The town's own count would pay all seven: alice's four under one
// key, bob's three under another. Whatever changes after the house has its five, the last two are its sixth and seventh.
for (const [what, since] of Object.entries({
  "nothing has changed": () => {},
  "the house has another name": (t) => t.renameHouse("ah", "new", "2026-12-12"),
  "the house was folded into another": (t) => { t.move("alice", "bh", "2026-12-12"); t.move("bob", "bh", "2026-12-12"); },
  "the greeters moved apart": (t) => { t.move("alice", "bh", "2026-12-12"); t.move("bob", "ch", "2026-12-12"); },
  "a greeter has another handle": (t) => { t.rename("alice", "alicia", "2026-12-12"); t.rekey("alicia", "hh:ah", "2026-12-12"); },
  "another house has its name": (t) => { t.renameHouse("ah", "new", "2026-12-12"); t.renameHouse("ch", "ah", "2026-12-12"); },
  "a greeter had another handle before any was paid": null,
}))
  test(`approved greetings of a house at its five, where ${what}: five, never six`, async () => {
    const { t, refused, argv, visitors, says, repair, approve } = await declinedByTheTown(7);
    repair();
    if (!since) { t.rename("alice", "alicia", LATER); t.rekey("alicia", "hh:ah", LATER); }
    approve(...says.slice(0, 5));
    await pay(t, { argv });
    assert.deepEqual(paidSays(t), visitors.slice(0, 5));
    since?.(t);
    approve(...says.slice(5));
    const r = await pay(t, { argv, now: NEXT_TICK + 2 * 24 * 3600_000 });
    assert.deepEqual([r.code, r.mints.length, paidSays(t)], [0, 0, visitors.slice(0, 5)], r.out);
    // a limit closes the line, and says so there
    assert.deepEqual(linesOf(refused).slice(-2).map(({ handled, by }) => [handled, by]), says.slice(5).map((s) => [s, "greet-pass"]));
    assert.match(linesOf(refused).at(-1).why, /already has its 5 for the day/);
    await green(t);
  });

test("seven approved at once are five, also after a pass whose landing was lost; a limit closes a line only on stamps that have landed", async () => {
  const { t, refused, argv, visitors, says, repair, approve } = await declinedByTheTown(7);
  repair();
  approve(...says);
  const before = t.ledger(), lines = linesOf(refused).length;
  for (let i = 0; i < 2; i++) {
    writeFileSync(join(t.repo, LEDGER), before);                                     // the landing is lost
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, paidSays(t), linesOf(refused).length], [4, visitors.slice(0, 5), lines], "not closed by the pass that paid the five");
  }
  const next = await pay(t, { argv });
  assert.deepEqual([next.code, linesOf(refused).length], [0, lines + 2]);
  await green(t);
});

test("a stamp the day already has counts for the house it was said in, never for one its key names", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], bh: ["dana", "erin"] } });
  const { refused, argv } = refusals();
  t.rekey("bob", "gh:777", D);
  for (let i = 0; i < 3; i++) await record.greeted("dana", "hh:bh", at(i));
  t.move("dana", "ah", D); // the town's key for the whole of dana's day is now hh:ah
  for (let i = 3; i < 5; i++) await record.greeted("alice", "hh:ah", at(i));
  const his = await record.greeted("bob", "hh:ah", at(9));
  t.rekey("bob", "hh:ah", LATER);
  t.houses.ah.residents = ["alice", "dana"]; t.print(); // bob is off the roll at the first pass, and back by the next
  await pay(t, { argv });
  assert.equal(t.greets().length, 5);
  t.houses.ah.residents.push("bob"); t.print();
  answer(refused, { approve: linesOf(refused)[0].say, by: "a person" });
  const r = await pay(t, { argv });
  assert.equal(paidSays(t).at(-1), his, r.out); // three said in bh, three in ah
  await green(t);
});

test("a greeter who answered one visitor from two houses, under two handles, uses a place in both: no sixth can be approved for either", async () => {
  const t = greetTown({ houses: { ah: ["alice", "erin"], bh: ["dana", "gail"] } });
  const { refused, argv } = refusals();
  for (let i = 0; i < 5; i++) await record.greeted("dana", "hh:bh", at(i));
  for (let i = 5; i < 9; i++) await record.greeted("alice", "hh:ah", at(i));
  t.rekey("erin", "gh:777", D); t.rekey("erin", "hh:ah", LATER); // the town would count hers apart
  const hers = await record.greeted("erin", "hh:ah", at(20));
  const shared = await record.greeted("gail", "hh:bh", at(10)); // bh has its five
  t.rename("gail", "gaila", D); t.move("gaila", "ah", LATER);
  await record.say("gaila", at(12), { answers: shared, house: "hh:ah" });
  t.houses.ah.residents = ["alice", "gaila"]; t.print(); // erin is off the roll at the first pass
  await pay(t, { argv });
  assert.equal(paidSays(t).length, 10);
  t.houses.ah.residents.push("erin"); t.print();
  answer(refused, { approve: linesOf(refused)[0].say, by: "a person" });
  const r = await pay(t, { argv });
  assert.ok(!paidSays(t).includes(hers), r.out);
  assert.match(r.out, /over a limit: say \d+ by erin/);
  await green(t);
});

// CAN AN APPROVAL PAY A VISITOR TWICE? The ground a say was spoken on can be moved by its owner, so which say was the visitor's first at the quay
// can change between passes, and change back.
for (const later of [0, 2])
  test(`a visitor paid for by one of their says${later ? ", spoken two days later," : ""} isn't paid for again by another, though the ground under the first was moved away and back`, async () => {
    const ground = (x, y) => record.c.query("UPDATE marks SET geometry = $2 WHERE slug = $1", [INLAND, JSON.stringify({ at: { x, y } })]);
    const then = later * 24 * 60, now = NEXT_TICK + then * 60_000;
    try {
      await ground(190, -145);
      const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
      const { refused, argv } = refusals();
      await record.board("once", at(-9));
      const one = await record.say("berth-once", at(-2), { anchor: INLAND }), two = await record.say("berth-once", at(then - 1));
      await record.say("alice", at(0), { answers: one, house: "hh:ah" });
      await record.say("carol", at(then + 1), { answers: two, house: "hh:ch" });
      await pay(t, { argv });
      assert.deepEqual([paidSays(t), linesOf(refused).map((l) => l.visitor)], [[], [one]]);
      await ground(5000, 5000);
      await pay(t, { argv, now });
      assert.deepEqual(paidSays(t), [two]);
      await ground(190, -145);
      for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", dayOfTick(now));
      answer(refused, { approve: linesOf(refused)[0].say, by: "a person" });
      const r = await pay(t, { argv, now });
      assert.deepEqual([r.code, r.mints.length, paidSays(t)], [0, 0, [two]], r.out);
      assert.match(linesOf(refused).at(-1).why, /the visitor was already greeted for pay/);
    } finally { await ground(5000, 5000); }
  });

test("a berth name boarded again is another visitor: one paid for doesn't stop an approval for the visitor before them", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const { refused, argv } = refusals();
  await record.board("again~1765378000", at(-9)); // the earlier visit's row, kept under its archive name
  const before = await record.say("berth-again", at(-1));
  await record.say("alice", at(0), { answers: before, house: "hh:ah" });
  const next = await record.greeted("carol", "hh:ch", at(60), { berth: "again" });
  await pay(t, { argv });
  assert.deepEqual(paidSays(t), [next]);
  for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER);
  answer(refused, { approve: linesOf(refused)[0].say, by: "a person" });
  assert.deepEqual([(await pay(t, { argv })).code, paidSays(t)], [0, [next, before]]);
  await green(t);
});

// What a person can approve: what the town declined, once it is put right. `how` is the greeting, `then` what changes before the approval.
const splitTown = { sealed: false, accounts: { bob: 777 } }, unread = { exact: false };
for (const [what, { town = {}, how = {}, house = "hh:ah", at_ = () => {}, then = () => {}, why }] of Object.entries({
  "a greeting of a house whose record was split, put right since": { town: splitTown, then: (t) => { for (const h of ["alice", "bob"]) t.rekey(h, "hh:ah", LATER); } },
  "a greeting of a house whose record is still split": { town: splitTown, why: /the town declined it: household ah mints under 2 keys/ },
  "a greeter who was off the roll and is back": { at_: (t) => { t.houses.ah.residents = ["bob"]; t.print(); }, then: (t) => { t.houses.ah.residents.push("alice"); t.print(); } },
  "a greeter still off the roll": { at_: (t) => { t.houses.ah.residents = ["bob"]; t.print(); }, why: /alice is not on the town's roll now/ },
  "a greeter who is a meep now": { town: splitTown, then: (t) => t.mint("--declare-rules", "stamps-v2", "--meeps", "alice", "--date", LATER), why: /alice is a meep/ },
  "a greeting whose house wasn't read": { how: unread, why: /the greeter's house was not read as the greeting was written/ },
  "a greeting with no house recorded": { how: unread, house: null, why: /the greeter's house was not read as the greeting was written/ },
  "a greeting whose place is lost": { how: { anchor: "gone/from-the-record" }, why: /does not say where one of the two says was spoken/ },
}))
  test(`approving ${what}: ${why ? "it still waits, and the log says why" : "paid"}`, async () => {
    const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, ...town });
    const { refused, argv } = refusals();
    const left = await record.greeted("alice", house, NOON, how);
    at_(t);
    assert.equal((await pay(t, { argv })).code, 4);
    then(t);
    const [{ say }] = linesOf(refused);
    answer(refused, { approve: say, by: "a person", house: "hh:ch" }); // a house a person writes counts for nothing
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, paidSays(t)], why ? [4, []] : [0, [left]], r.out);
    if (why) { assert.match(r.out, /NOT PAID, for a person to look at: approved, and still not paid/); assert.match(r.out, why); }
    assert.equal(linesOf(refused).length, 2, "and the pass adds no second line for it");
    answer(refused, { handled: say, by: "a person" });
    assert.equal((await pay(t, { argv })).code, 0);
    await green(t);
  });

// A GREETING WHOSE HOUSE WASN'T READ CAN'T BE PAID LATER. In each of these its house already had its five and nothing on the record said so (the
// review of fc1e243c, each run to six): gail's greeting says bh, by a name a minute old, or by one another house has taken in since.
for (const [what, move] of Object.entries({
  "the move's push failed, and she was moved back": () => {},
  "she was keyed to the new house before she moved, then moved back": (t) => { t.rekey("gail", "hh:ah", "2026-12-05"); t.rekey("gail", "hh:bh", LATER); },
  "nobody moved: the house was renamed and split, and folded into another later": (t) => {
    t.renameHouse("bh", "new", D); t.rekey("dana", "gh:777", D); t.rekey("dana", "hh:new", LATER);
    t.move("gail", "ch", "2026-12-12"); t.move("dana", "ch", "2026-12-12");
  },
}))
  test(`a greeting whose house wasn't read can't be approved, though ${what}: five, never six`, async () => {
    const folded = what.startsWith("nobody");
    const t = greetTown({ houses: { ah: ["alice"], bh: ["dana", "gail"], ch: ["carol"] } });
    const { refused, argv } = refusals(), five = [];
    const full = folded ? t.stands("dana") : t.stands("alice");
    for (let i = 0; i < 5; i++) five.push(await record.greeted(folded ? "dana" : "alice", folded ? "hh:new" : full.house, at(i), { houseId: full.houseId }));
    await record.greeted("gail", "hh:bh", at(9), unread);
    move(t);
    const now = NEXT_TICK + 2 * 24 * 3600_000;
    await pay(t, { argv, now });
    assert.deepEqual(paidSays(t), five);
    answer(refused, { approve: linesOf(refused)[0].say, by: "a person" });
    const r = await pay(t, { argv, now });
    assert.deepEqual([r.code, r.mints.length, paidSays(t)], [4, 0, five], r.out);
    assert.match(r.out, /approved, and still not paid: say \d+ by gail .*the greeter's house was not read as the greeting was written/);
    await green(t);
  });

test("an approval that names nobody pays nothing: it waits by its number, alone, until it is corrected", async () => {
  const { t, refused, argv, visitors, says: [a, b], repair, approve } = await declinedByTheTown(2);
  repair();
  const nobody = [{}, { by: "" }, { by: "  " }, { by: null }, { by: false }, { by: 0 }, { by: 7 }, { by: true }, { by: {} }, { by: ["a person"] }];
  for (const by of nobody) answer(refused, { approve: a, ...by });
  approve(b);
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, paidSays(t)], [4, [visitors[1]]], r.out);
  const waits = nobody.map((_, i) => `line ${i + 3}, which approves say ${a} and names nobody in "by"`);
  assert.ok(r.err.includes(`11 greeting(s) left unpaid wait for a person (say ${a}, ${waits.join(", ")})`), r.err);
  const lines = readFileSync(refused, "utf8").split("\n");
  lines.splice(2, nobody.length, JSON.stringify({ approve: a, by: "a person" }));
  writeFileSync(refused, lines.join("\n"));
  assert.deepEqual([(await pay(t, { argv })).code, paidSays(t)], [0, [visitors[1], visitors[0]]]);
});

test("a line marked handled by nobody still waits, and so does the mark, by its number", async () => {
  const { t, refused, argv, says: [a] } = await declinedByTheTown();
  answer(refused, { handled: a });
  const r = await pay(t, { argv });
  assert.equal(r.code, 4);
  assert.ok(r.err.includes(`(say ${a}, line 2, which marks ${a} handled and names nobody in "by")`), r.err);
  writeFileSync(refused, readFileSync(refused, "utf8").replace(`{"handled":"${a}"}`, `{"handled":"${a}","by":"a person"}`));
  assert.deepEqual([(await pay(t, { argv })).code, t.greets().length], [0, 0]);
});

for (const [when, min] of [["two minutes later", 7], ["an hour later, as no greeting at all", 65]])
  test(`a paid greeter speaks to the visitor again ${when}, and that reading fails: another house's approved greeting is paid all the same`, async () => {
    const { t, argv, visitors: [hers], says, repair, approve } = await declinedByTheTown();
    const carols = await record.greeted("carol", "hh:ch", at(5));
    await record.say("carol", at(min), { answers: carols, house: "hh:ch", exact: false });
    repair();
    await pay(t, { argv });
    assert.deepEqual(paidSays(t), [carols]);
    approve(...says);
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, paidSays(t)], [0, [carols, hers]], r.out);
    await green(t);
  });

// This pass never pays an unread greeting, so a stamp for one was minted by hand, and the greeter's other answer, from another house, can't
// speak for it. Counted for ch it would leave ah, whose greeting it was, room for five more.
for (const [form, { lives, first, second }] of Object.entries({
  "her first answer is the unread greeting, and her second was read": { lives: "ah", first: unread, second: {} },
  "her first answer was read but too far off to be a greeting, and her second is the unread one": { lives: "ch", first: { dx: 61 }, second: unread },
}))
  test(`a stamp minted by hand for an unread greeting holds its day, though the greeter answered that visitor from another house too: ${form}`, async () => {
    const homes = { ah: ["alice", "bob"], ch: ["carol"] }, other = lives === "ah" ? "ch" : "ah";
    homes[lives].push("gail");
    const t = greetTown({ houses: homes, sealed: false, accounts: { bob: 777 } });
    const { refused, argv } = refusals();
    const hers = await record.greeted("gail", `hh:${lives}`, NOON, first);
    t.move("gail", other, D);
    await record.say("gail", at(2), { answers: hers, house: `hh:${other}`, ...second });
    for (let i = 0; i < 6; i++) await record.greeted(i % 2 ? "bob" : "alice", "hh:ah", at(5 + i));
    await pay(t, { argv });
    assert.deepEqual([paidSays(t), linesOf(refused).length], [[], 7]);
    for (const [h, key] of [["alice", "hh:ah"], ["bob", "hh:ah"], ["carol", "hh:ch"]]) t.rekey(h, key, LATER);
    t.mint("--greet-mint", "gail", "--household", `hh:${other}`, "--visitor", hers, "--greeted-at", NOON, "--date", LATER);
    for (const l of linesOf(refused)) if (l.greeter !== "gail") answer(refused, { approve: l.say, by: "a person" });
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, r.mints.length, paidSays(t)], [4, 0, [hers]], r.out);
    assert.match(r.out, /approved, and still not paid: .*a stamp already paid for that day can't be matched to its house/);
    await green(t);
  });

test("an approval of a say that has no line does nothing, and the log says it matched nothing", async () => {
  const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"] } });
  const { refused, argv } = refusals();
  await record.greeted("alice", "hh:ah", NOON);
  answer(refused, { approve: "999999", by: "a person" });
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, t.greets().length], [0, 1]);
  assert.match(r.out, /an approval of say 999999 matches no line, so it does nothing/);
});

test("one visitor who spoke twice, with no boarding or no first place on record: approving both lines pays nothing", async () => {
  for (const lost of ["boarding", "place"]) {
    await record.clear();
    const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"] } });
    const { refused, argv } = refusals();
    if (lost === "place") await record.board("twice", at(-9));
    const one = await record.say("berth-twice", at(-2), lost === "place" ? { anchor: "gone/from-the-record" } : {}), two = await record.say("berth-twice", at(-1));
    await record.say("alice", at(0), { answers: one, house: "hh:ah" });
    await record.say("carol", at(1), { answers: two, house: "hh:ch" });
    await pay(t, { argv });
    const left = linesOf(refused);
    assert.deepEqual(left.map((l) => l.visitor), [one, two], lost);
    for (const l of left) answer(refused, { approve: l.say, by: "a person" });
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, r.mints.length, paidSays(t)], [4, 0, []], lost);
  }
});

test("an approved line whose day is no day, or hasn't ended, is refused alone, and says so", async () => {
  for (const day of ["2026-13-45", "2026-11-31", undefined, 7, "2026-12-11"]) {
    await record.clear();
    const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"] } });
    const { refused, argv } = refusals();
    const today = await record.greeted("alice", "hh:ah", "2026-12-11T05:01:00Z");
    const say = String(Number(today) + 1); // alice's answer, on the day still running
    answer(refused, { day, say, visitor: today });
    answer(refused, { approve: say, by: "a person" });
    const hers = await record.greeted("carol", "hh:ch", NOON);
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, paidSays(t)], [4, [hers]], `${day}: ${r.err}`);
    assert.match(r.out, new RegExp(`approved, and still not paid: say ${say}: the record holds no such greeting on a day that has ended`));
  }
});

test("a house renamed between two answers to one visitor is one house: one line for a person", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, sealed: false, accounts: { bob: 777 } });
  const { refused, argv } = refusals();
  const { house, houseId } = t.stands("alice");
  const first = await record.greeted("alice", house, NOON, { houseId });
  t.renameHouse("ah", "new", D);
  await record.say("bob", at(2), { answers: first, ...t.stands("bob") });
  assert.equal((await pay(t, { argv })).code, 4);
  assert.equal(linesOf(refused).length, 1);
});

test("two approved greetings of one visitor are one stamp; an approval the record doesn't bear out waits, and says so", async () => {
  const t = greetTown({ houses: { ah: ["alice"], ch: ["carol"], bh: ["dana"] } });
  const { refused, argv } = refusals();
  const first = await record.greeted("alice", "hh:ah", NOON);
  await record.say("carol", at(2), { answers: first, house: "hh:ch" });
  const houses = structuredClone(t.houses);
  delete t.houses.ah; delete t.houses.ch; t.print(); // both off the roll at the first pass, and back by the next
  await pay(t, { argv });
  Object.assign(t.houses, houses); t.print();
  const two = linesOf(refused);
  assert.equal(two.length, 2);
  for (const l of two) answer(refused, { approve: l.say, by: "a person" });
  answer(refused, { ...two[0], visitor: "999998", say: "999999" });
  answer(refused, { approve: "999999", by: "a person" });
  const r = await pay(t, { argv });
  assert.deepEqual(paidSays(t), [first]);
  assert.match(r.out, /approved, and still not paid: say 999999: the record holds no such greeting on a day that has ended/);
  assert.match(r.err, /1 greeting\(s\) left unpaid wait for a person \(say 999999\)/);
  await green(t);
});

test("an approval waits out a mail crossing, and a verb that dies on it leaves the ledger and the file as they were", async () => {
  const { t, refused, argv, visitors, says, repair, approve } = await declinedByTheTown();
  const crossing = join(tempDir("greet-crossing-"), "commit");
  repair();
  approve(...says);
  const before = [t.ledger(), readFileSync(refused, "utf8")], now_ = () => [t.ledger(), readFileSync(refused, "utf8")];
  writeFileSync(crossing, "a snapshot's commit\n");
  assert.equal((await pay(t, { argv: [...argv, "--crossing", crossing] })).code, 3);
  assert.deepEqual(now_(), before);
  const dies = (town) => { appendFileSync(join(town, LEDGER), "- half a line"); return { status: null, signal: "SIGKILL", stderr: "" }; };
  assert.equal((await pay(t, { argv, spawn: dies })).code, 1);
  assert.deepEqual(now_(), before);
  assert.equal((await pay(t, { argv })).code, 0);
  assert.deepEqual(paidSays(t), visitors);
});

test("a stamp minted outside this pass costs its day's other greetings theirs, and the pass leaves one line that says so", async () => {
  const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] } });
  const { refused, argv } = refusals();
  const outside = await record.greeted("alice", "hh:ah", NOON), lost = [];
  for (let i = 1; i <= 3; i++) { const v = await record.greeted("carol", "hh:ch", at(i), i === 3 ? { exact: false } : {}); lost.push(String(Number(v) + 1)); }
  t.mint("--greet-mint", "alice", "--household", "hh:ah", "--visitor", outside, "--greeted-at", NOON, "--date", LATER);
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, r.mints.length, paidSays(t)], [4, 0, [outside]]);
  assert.deepEqual(linesOf(refused).map(({ day, say, unpaid }) => [day, say, unpaid]), [[D, `day ${D}`, lost]]);
  assert.match(r.out, new RegExp(`NOT PAID, for a person to look at: day ${D}: .*say ${lost.join(", say ")}`));
  assert.match(r.err, /1 greeting\(s\) left unpaid wait for a person \(day 2026-12-10\)/);
  // once: and it can't be approved, only marked handled
  answer(refused, { approve: `day ${D}`, by: "a person" });
  assert.deepEqual([(await pay(t, { argv })).code, linesOf(refused).length, t.greets().length], [4, 2, 1]);
  answer(refused, { handled: `day ${D}`, by: "a person" });
  assert.deepEqual([(await pay(t, { argv })).code, linesOf(refused).length], [0, 3]);
});

test("a day this pass paid itself never gets that line: not for a house at its five, by the office's count or the town's, nor a meep", async () => {
  const t = greetTown({ houses: { ah: ["alice"], bh: ["bob"], town: ["ferry"] }, meeps: ["ferry"] });
  const { refused, argv } = refusals();
  for (let i = 0; i < 4; i++) await record.greeted("alice", "hh:ah", at(i));
  t.houses.bh.residents.push("alice"); delete t.houses.ah; t.print(); t.rekey("alice", "hh:bh", D); // the two are one key for the day
  for (let i = 4; i < 7; i++) await record.greeted("bob", "hh:bh", at(i));
  await record.greeted("ferry", "hh:town", at(8));
  assert.match((await pay(t, { argv })).out, /5 paid, 2 over a limit, 0 for a person/);
  const again = await pay(t, { argv });
  assert.deepEqual([again.code, again.mints.length, existsSync(refused)], [0, 0, false], again.out);
});

test("a stamp whose greeting isn't on the record counts for no house, so nothing more is paid for its day by guess", async () => {
  const { t, argv, says, repair, approve } = await declinedByTheTown();
  const hers = await record.greeted("carol", "hh:ch", at(5));
  repair();
  t.mint("--greet-mint", "bob", "--household", "gh:777", "--visitor", hers, "--greeted-at", NOON, "--date", LATER); // bob never greeted them
  approve(...says);
  const r = await pay(t, { argv });
  assert.deepEqual([r.code, paidSays(t)], [4, [hers]]);
  assert.match(r.out, /approved, and still not paid: .*a stamp already paid for that day can't be matched to its house/);
});

test("a housemate paid for the visit leaves no line, whichever of them the office couldn't read; and with neither paid there is one", async () => {
  for (const paid of [true, false]) {
    await record.clear();
    const t = greetTown({ houses: { ah: ["alice", "bob"], ch: ["carol"] }, ...(paid ? {} : { sealed: false, accounts: { bob: 777 } }) });
    const { refused, argv } = refusals();
    const first = await record.greeted("alice", "hh:ah", NOON, { exact: false });
    await record.say("bob", at(2), { answers: first, house: "hh:ah" });
    const r = await pay(t, { argv });
    assert.deepEqual([r.code, paidSays(t), existsSync(refused) ? linesOf(refused).length : 0], paid ? [0, [first], 0] : [4, [], 1], r.out);
    if (paid) assert.doesNotMatch(r.out, /NOT PAID/);
  }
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
