// pos1925-say-receipt.test.mjs — POS-1925: a say asked for `receipt: "minimal"` answers with only `{ id, stamp, listener_count }`.
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/pos1925-say-receipt.test.mjs
//
// The voices door itself (src/voices.mjs, createVoices with a pen that answers act numbers, as the flipped say lane's does, and a presence
// seam that stands a crowd in earshot). No world, store or clone: the doors' serialized replies are test/world-apex.test.mjs § POS-1925.
//
// What is held: the three values are this say's own (its act number, the instant it landed, the uncapped audience `heard_by` counts, never
// a capped list's length or the room's `latest`); hearing and the full answer are unchanged; a retry never speaks twice and never makes up
// an id or a count; a refusal is a refusal. Invented handles throughout.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const { createVoices } = await import("../src/voices.mjs");

const T = Date.parse("2026-12-31T20:00:00Z");
const DIR = mkdtempSync(join(tmpdir(), "pos1925-"));
const THREE = ["id", "stamp", "listener_count"];
let n = 0;
// a crowd: `crowd` other residents within earshot by presence, beside the speaker and one listener who will be asked what they heard
function door({ crowd = 0, pen = true, spentNonce = null } = {}) {
  const clock = { t: T };
  const path = join(DIR, `voices-${++n}.jsonl`);
  let next = 90001;
  const penned = [];
  const people = Array.from({ length: crowd }, (_, i) => `guest-${String(i).padStart(3, "0")}`);
  const store = createVoices({
    standpoint: async (handle) => ({ handle, placed: true, x: 0, y: 0, aboard: false, moving: false }),
    place: async () => "the Snug",
    logPath: path,
    now: () => clock.t,
    hearingWindow: () => ({ since: T - 3_600_000, source: "the bench", disclosure: null }),
    nearby: async () => ["host", "listener", ...people],
    beforeSpoke: pen ? async (voice) => { penned.push({ ...voice }); return { id: next++ }; } : null,
    ...(spentNonce ? { spentNonce } : {}),
  });
  return { store, clock, path, penned, tick: (ms = 16_000) => { clock.t += ms; } };
}
// the voices log, each line's instant as the record's millisecond clock (`at_ms`, which the receipt's stamp is on)
const lines = (path) => { try { return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((l) => ({ ...l, at: Date.parse(l.at) })); } catch { return []; } };

test("THE RECEIPT · exactly the say's id, the instant it landed and its uncapped audience — in a room of two and a room of ninety", async () => {
  for (const crowd of [1, 90]) {
    const a = door({ crowd });
    const minimal = await a.store.say("host", "welcome, everyone", { receipt: "minimal" });
    assert.deepEqual(Object.keys(minimal), THREE, JSON.stringify(minimal));
    const [line] = lines(a.path);
    assert.deepEqual([minimal.id, minimal.stamp], [line.id, line.at], "the act number and the instant of the line it wrote");
    // the same say, the same room, the full answer: the count is its heard_by, whatever its capped lists show
    const b = door({ crowd });
    const full = await b.store.say("host", "welcome, everyone");
    assert.equal(minimal.listener_count, full.heard_by);
    assert.equal(minimal.listener_count, crowd + 1, "everyone in earshot but the speaker");
    if (crowd === 90) assert.ok(full.listeners.length < minimal.listener_count && full.listeners_total === minimal.listener_count, "the list is capped; the count is not");
    assert.ok(Buffer.byteLength(JSON.stringify(minimal, null, 1)) < 100, "a few dozen bytes, whoever is listening");
  }
});

test("the stamp is the instant of this say's own line, not another line's", async () => {
  const a = door({ crowd: 2 });
  await a.store.say("listener", "an earlier line");
  a.tick();
  const r = await a.store.say("host", "my line", { receipt: "minimal" });
  assert.equal(r.stamp, lines(a.path).at(-1).at);
  assert.notEqual(r.stamp, lines(a.path)[0].at);
});

test("hearing is unchanged: a listener hears a minimal say exactly as they hear a full one", async () => {
  const heardAfter = async (opts) => {
    const d = door({ crowd: 3 });
    await d.store.say("host", "the same words", opts);
    d.tick(1000);
    const h = await d.store.hear("listener");
    return h.voices.map(({ ago, ...v }) => v);
  };
  assert.deepEqual(await heardAfter({ receipt: "minimal" }), await heardAfter({}));
});

test("THE RETRY · a minimal retry is the first say's own three values, said once; and from a full first say, that say's own count", async () => {
  const a = door({ crowd: 4 });
  const first = await a.store.say("host", "once only", { nonce: "k1", receipt: "minimal" });
  const again = await a.store.say("host", "once only", { nonce: "k1", receipt: "minimal" });
  assert.deepEqual(again, { ...first, duplicate: true });
  assert.equal(a.penned.length, 1, "nothing was said a second time");
  assert.equal(lines(a.path).length, 1);
  // a full first say, retried minimal: its id, its instant, its heard_by, not the room now
  const b = door({ crowd: 4 });
  const full = await b.store.say("host", "the long one", { nonce: "k2" });
  b.tick();
  const short = await b.store.say("host", "the long one", { nonce: "k2", receipt: "minimal" });
  assert.deepEqual(short, { id: full.said.id, stamp: lines(b.path)[0].at, listener_count: full.heard_by, duplicate: true });
  // and a full retry is the full duplicate it always was
  const fullAgain = await b.store.say("host", "the long one", { nonce: "k2" });
  assert.equal(fullAgain.duplicate, true);
  assert.ok("spoken_at" in fullAgain && "note" in fullAgain);
});

test("two calls with one nonce at once: one voice, and both answers are its receipt", async () => {
  const a = door({ crowd: 2 });
  const [x, y] = await Promise.all([a.store.say("host", "at once", { nonce: "k3", receipt: "minimal" }), a.store.say("host", "at once", { nonce: "k3", receipt: "minimal" })]);
  assert.equal(a.penned.length, 1);
  const [one, two] = [x, y].sort((p, q) => Number(Boolean(p.duplicate)) - Number(Boolean(q.duplicate)));
  assert.deepEqual(two, { ...one, duplicate: true });
});

test("one nonce at once, mixed receipts: a minimal first and a full or plain second make one voice, and each caller gets the answer it asked for", async () => {
  for (const second of [{ receipt: "full" }, {}]) {
    const a = door({ crowd: 3 });
    const [minimal, full] = await Promise.all([
      a.store.say("host", "at once, mixed", { nonce: "k5", receipt: "minimal" }),
      a.store.say("host", "at once, mixed", { nonce: "k5", ...second }),
    ]);
    assert.equal(a.penned.length, 1, "one voice");
    assert.equal(lines(a.path).length, 1);
    assert.deepEqual(Object.keys(minimal), THREE, `the minimal caller: ${JSON.stringify(minimal)}`);
    assert.equal(full.spoke, true, `the ${JSON.stringify(second)} caller gets the full answer: ${JSON.stringify(full).slice(0, 200)}`);
    assert.equal(full.duplicate, true);
    assert.ok(Array.isArray(full.listeners) && "latest" in full, "the room, as a full answer carries it");
    assert.equal(full.spoken_at, new Date(minimal.stamp).toISOString(), "and it is the first say's receipt: the instant that voice landed");
    assert.ok(!("listener_count" in full), "never the minimal shape");
  }
  // and the other way round: a full first, a minimal second — the full answer for the first, that voice's own three values for the second
  const b = door({ crowd: 3 });
  const [full, minimal] = await Promise.all([
    b.store.say("host", "at once, the other way", { nonce: "k6" }),
    b.store.say("host", "at once, the other way", { nonce: "k6", receipt: "minimal" }),
  ]);
  assert.equal(b.penned.length, 1);
  assert.equal(full.spoke, true);
  assert.ok(!full.duplicate, "the first caller's own say");
  assert.deepEqual(minimal, { id: full.said.id, stamp: lines(b.path)[0].at, listener_count: full.heard_by, duplicate: true });
});

test("after a restart the record keeps the instant but not the count: a minimal retry says so, and makes up no id or count", async () => {
  const spentAt = T - 60_000;
  const a = door({ crowd: 5, spentNonce: async () => spentAt });
  const r = await a.store.say("host", "said before the restart", { nonce: "k4", receipt: "minimal" });
  assert.equal(r.duplicate, true);
  assert.equal(r.stamp, spentAt);
  assert.ok(!("id" in r) && !("listener_count" in r), JSON.stringify(r));
  assert.match(r.unavailable, /NOTHING WAS SAID A SECOND TIME/);
  assert.equal(a.penned.length, 0, "and nothing was spoken");
});

test("after a restart, a nonce the record proved spent stays spent for the callers waiting on it, even when the next lookup fails", async () => {
  const spentAt = T - 60_000;
  // the record answers the first lookup and is down for every one after it
  const flaky = () => { let calls = 0; return { lookups: () => calls, spentNonce: async () => { calls += 1; if (calls === 1) return spentAt; throw new Error("the store went away"); } }; };
  for (const [name, first, second] of [
    ["minimal, then minimal", { receipt: "minimal" }, { receipt: "minimal" }],
    ["full, then minimal", {}, { receipt: "minimal" }],
    ["minimal, then full", { receipt: "minimal" }, {}],
  ]) {
    const record = flaky();
    const a = door({ crowd: 2, spentNonce: record.spentNonce });
    const answers = await Promise.all([
      a.store.say("host", "said before the restart", { nonce: "k7", ...first }),
      a.store.say("host", "said before the restart", { nonce: "k7", ...second }),
    ]);
    assert.equal(a.penned.length, 0, `${name}: nobody speaks a spent nonce again`);
    assert.equal(lines(a.path).length, 0);
    assert.equal(record.lookups(), 1, `${name}: the second caller answers from what the first proved, not from a second lookup`);
    for (const [r, asked] of [[answers[0], first], [answers[1], second]]) {
      assert.equal(r.duplicate, true, `${name}: ${JSON.stringify(r).slice(0, 200)}`);
      if (asked.receipt === "minimal") assert.deepEqual(r, { duplicate: true, stamp: spentAt, unavailable: r.unavailable }, `${name}: the honest unavailable, no id or count`);
      else assert.ok(r.spoke === true && r.spoken_at === new Date(spentAt).toISOString(), `${name}: the full duplicate, as always`);
    }
  }
});

test("a refusal is a refusal, never a receipt; and a say the record gave no number names its id null", async () => {
  const a = door({ crowd: 2 });
  await a.store.say("host", "first", { receipt: "minimal" });
  const tooSoon = await a.store.say("host", "second", { receipt: "minimal" });
  assert.equal(tooSoon.error, "bounce");
  assert.match(tooSoon.defect, /you just spoke/);
  assert.ok(!("listener_count" in tooSoon));
  const refusedByPen = createVoices({
    standpoint: async (handle) => ({ handle, placed: true, x: 0, y: 0, aboard: false, moving: false }), place: async () => "the Snug",
    logPath: join(DIR, `voices-${++n}.jsonl`), now: () => T, hearingWindow: () => ({ since: T - 3_600_000, source: "the bench", disclosure: null }),
    beforeSpoke: async () => ({ error: "bounce", code: 409, defect: "the pen refused", hint: "invented" }),
  });
  const pen = await refusedByPen.say("host", "refused", { receipt: "minimal" });
  assert.deepEqual([pen.error, pen.defect], ["bounce", "the pen refused"]);
  const noPen = door({ crowd: 1, pen: false });
  const r = await noPen.store.say("host", "no act number here", { receipt: "minimal" });
  assert.deepEqual(Object.keys(r), THREE);
  assert.equal(r.id, null);
});
