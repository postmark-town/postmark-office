// quiet-place.test.mjs — A CONVERSATION THAT HAS GONE QUIET STILL SAYS WHOSE PLACE IT WAS (POS-2146).
//
//   node --test test/quiet-place.test.mjs
//
// Crimson Lace, testing week 54, 31 December 2026: "Expected heading: 'the Porch, Gael (Mama / the Lighthouse), the Town Centre'. Actual
// heading: 'the Porch, the Town Centre' … does not tell me whose Porch it is." The same conversation said whose while it was live
// (POS-1839) and stopped when it closed.
//
// THE WALL, and most of this file: the heading tells where the talk WAS, so it must never name a household that wasn't there then. A
// place that has moved, left or changed hands since, or that the record can't tell about, keeps the words the conversation was spoken with.
//
// Every mark, household and voice is invented. The World's record of its settlements is handed in (world.mjs §
// __setSettlementRecordForTest); the reader of the real one is held to a real git repository, further down.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NO_WORLD } from "./fixture-paths.mjs";
import { installActsPen, uninstallActsPen, withRecordOn } from "./acts-pen-stub.mjs";
import { CHANGES_KEPT, SERVED_LAG_MS, placeHistory, settlementRecord } from "../src/place-history.mjs";

const world = NO_WORLD ? null : await import("../src/world.mjs");
const skip = NO_WORLD || false;

const HOUR = 3_600_000, S1 = Date.parse("2026-12-01T06:00:00Z"), S2 = S1 + 12 * HOUR, S3 = S1 + 24 * HOUR;
const PORCH = { x: 10_000, y: 0 }, OTHER = { x: 10_300, y: 0 }, FAR = { x: 40_000, y: 0 };
const FRAME = { id: "the-town/let-there-be-light", kind: "sited", by: "the-town", at: { x: 0, y: 0 }, extent: { w: 320_000, h: 320_000 } };
const place = (id, { x, y }, size, name, house, kind = "sited") => [
  { id, kind, by: id.split("/")[0], tier: "market", at: { x, y }, extent: { w: size, h: size }, body: id, declared_household: house ? `hh:${house}` : `solo:${id.split("/")[0]}` },
  { id: `${id.split("/")[0]}/name-${id.split("/")[1]}`, kind: "naming", parent: id, value: name },
];
const SQUARE = place("the-town/the-square", PORCH, 2_000, "the Square", null);
const GAELS = place("gael/the-porch", PORCH, 20, "the Porch", "gaels-house"), BRICKS = place("brick/the-porch", OTHER, 20, "the Porch", "brick-row");
const TOWN = [FRAME, ...SQUARE, ...GAELS, ...BRICKS];
const with_ = (id, change) => TOWN.map((m) => (m.id === id ? { ...m, ...change } : m)), without = (...ids) => TOWN.filter((m) => !ids.includes(m.id));
const HOUSES = [{ slug: "gaels-house", ord: 1, name: "Gael (Mama / the Lighthouse)", residents: ["gael"] }, { slug: "brick-row", ord: 2, name: "Brick Row", residents: ["brick"] }];
const BARE = "the Porch, the Square", WHOLE = "the Porch, Gael (Mama / the Lighthouse), the Square";

/** The World's record: `worlds[i]` is what settlement i + 1 published. `asked` counts what was read of it. */
function recordOf(worlds, times = [S1, S2, S3]) {
  const asked = { list: 0, marks: [] };
  return { asked, async list() { asked.list += 1; return worlds.map((_, i) => ({ n: i + 1, at: times[i] })); }, async marks(n) { asked.marks.push(n); return structuredClone(worlds[n - 1]); } };
}
/** Headings as the page's read gives them, over the World published now, its record, and the registry the office holds. */
async function headings(threads, { now, record, houses = HOUSES, ready = null }) {
  world.__setWorldForTest({ marks: now }); world.__setSettlementRecordForTest(record); installActsPen({ households: houses });
  try { return await withRecordOn(() => ask(threads, ready)); } finally { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); }
}
async function ask(threads, ready = null) {
  const latest = new Map(threads.map((t, i) => [`t${i}`, { ...PORCH, ...t.p, aboard: Boolean(t.aboard) }]));
  const body = { live: [], closed: [] };
  threads.forEach((t, i) => (t.live ? body.live : body.closed).push({ id: `t${i}`, live: Boolean(t.live), place: t.place ?? BARE, latest: t.at == null ? undefined : new Date(t.at).toISOString() }));
  await world.withCurrentPlaces(body, latest, ready);
  const all = new Map([...body.live, ...body.closed].map((t) => [t.id, t.place]));
  return threads.map((_, i) => all.get(`t${i}`));
}
const THEN = S1 + 2 * HOUR;   // well after the first settlement's tag, before the second's

test("the same conversation reads the same just before and just after it goes quiet", { skip }, async () => {
  assert.deepEqual(await headings([{ live: true, at: THEN }, { at: THEN }, { at: THEN, p: OTHER }, { at: THEN, aboard: true }], { now: TOWN, record: recordOf([TOWN, TOWN]) }),
    [WHOLE, WHOLE, "the Porch, Brick Row, the Square", BARE]);
});

test("only the household a place was declared for: not the one its maker has joined since; the town's own ground is the town's", { skip }, async () => {
  const hers = [FRAME, ...SQUARE, ...place("gael/the-porch", PORCH, 20, "the Porch", null), ...BRICKS], both = [{ live: true, at: THEN }, { at: THEN }];
  assert.deepEqual(await headings(both, { now: hers, record: recordOf([hers]) }), [WHOLE, BARE], "she lived alone when it was published; which house she was in when they spoke, the record can't tell");
  const towns = [FRAME, ...place("the-town/the-porch", FAR, 20, "the Porch", null), ...BRICKS], there = both.map((t) => ({ ...t, p: FAR, place: "the Porch" }));
  assert.deepEqual(await headings(there, { now: towns, record: recordOf([towns]), houses: [...HOUSES, { slug: "the-town", ord: 3, name: "The Town Hall", residents: ["arbiter"] }] }), ["the Porch, The Town Hall", "the Porch, The Town Hall"]);
});

test("a place that has moved, left, been renamed or changed hands since keeps the words the conversation was spoken with", { skip }, async () => {
  const gone = {
    "it moved, and another household's Porch stands there now": { then: TOWN, now: [...without("gael/the-porch", "gael/name-the-porch", "brick/the-porch", "brick/name-the-porch"), ...place("gael/the-porch", OTHER, 20, "the Porch", "gaels-house"), ...place("brick/the-porch", PORCH, 20, "the Porch", "brick-row")] },
    "it left, and another household's Porch was built there": { then: TOWN, now: [...without("gael/the-porch", "gael/name-the-porch"), ...place("brick/a-new-porch", PORCH, 20, "the Porch", "brick-row")] },
    "it left, and a wider Porch that was already around it names the spot now": { then: [...TOWN, ...place("brick/the-long-porch", PORCH, 60, "the Porch", "brick-row")], now: [...without("gael/the-porch", "gael/name-the-porch"), ...place("brick/the-long-porch", PORCH, 60, "the Porch", "brick-row")] },
    "a smaller Porch that stood on it has moved off": { then: [...TOWN, ...place("brick/a-small-porch", PORCH, 6, "the Porch", "brick-row")], now: [...TOWN, ...place("brick/a-small-porch", FAR, 6, "the Porch", "brick-row")] },
    "it changed hands": { then: with_("gael/the-porch", { declared_household: "hh:brick-row" }), now: TOWN },
    "it stood in no household then": { then: with_("gael/the-porch", { declared_household: "solo:gael" }), now: TOWN },
    "it was moved a little": { then: with_("gael/the-porch", { at: { x: PORCH.x + 3, y: 0 } }), now: TOWN },
    "it had another shape": { then: with_("gael/the-porch", { extent: { w: 30, h: 20 } }), now: TOWN },
    "it had another name": { then: with_("gael/name-the-porch", { value: "the Veranda" }), now: TOWN },
  };
  for (const [why, { then, now }] of Object.entries(gone)) assert.deepEqual(await headings([{ at: THEN }], { now, record: recordOf([then, now]) }), [BARE], why);
  // the same Worlds, and a talk once the older one can't have been served any more, a settlement later: it is today's place, and says so
  for (const [why, { then, now }] of Object.entries(gone)) {
    assert.deepEqual(await headings([{ at: S2 + 2 * HOUR }], { now, record: recordOf([then, now]) }), [BARE], `${why}: this office may still have been on the older World`);
    assert.notEqual((await headings([{ at: S3 + 2 * HOUR }], { now, record: recordOf([then, now, now]) }))[0], BARE, `${why}: a talk since then says whose`);
  }
  // gone from the World altogether: nothing there to name
  assert.deepEqual(await headings([{ at: THEN }], { now: without("gael/the-porch", "gael/name-the-porch"), record: recordOf([TOWN, TOWN]) }), [BARE]);
});

test("what else has changed in the town doesn't matter: a bench built on the Porch's square, a new wing round it, the words on its own mark", { skip }, async () => {
  const now = [...with_("gael/the-porch", { body: "new words", stamps: 9 }), ...place("brick/the-bench", FAR, 5, "the Bench", "brick-row"), ...place("brick/the-wing", PORCH, 200, "the Wing", "brick-row")];
  assert.deepEqual(await headings([{ at: THEN }], { now, record: recordOf([TOWN, now]) }), [WHOLE]);
  const wider = with_(FRAME.id, { extent: { w: 640_000, h: 640_000 } });
  assert.deepEqual(await headings([{ at: THEN }], { now: wider, record: recordOf([TOWN, wider]) }), [WHOLE], "the World itself grew");
  // but where what came since is what names the spot, the talk wasn't there
  const inner = [...TOWN, ...place("brick/a-small-porch", PORCH, 6, "the Porch", "brick-row")];
  assert.deepEqual(await headings([{ at: THEN }], { now: inner, record: recordOf([TOWN, inner]) }), [BARE]);
});

test("near a place, on open ground: the nearest is still the nearest, and nothing nearer has gone", { skip }, async () => {
  const p = { x: FAR.x + 100, y: 0 }, held = "near the Porch", yard = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS];
  const says = (then, now) => headings([{ at: THEN, p, place: held }], { now, record: recordOf([then, now]) });
  assert.deepEqual(await says(yard, yard), ["near the Porch, Gael (Mama / the Lighthouse)"]);
  assert.deepEqual(await says([...yard, ...place("brick/a-shed", { x: p.x + 40, y: 0 }, 5, "the Porch", "brick-row")], yard), [held], "a nearer one has left");
  assert.deepEqual(await says([FRAME, ...BRICKS], yard), [held], "the nearest came since");
});

test("open ground just after a settlement: one that put another household's Porch nearer may not have been served yet, so the spot names nobody", { skip }, async () => {
  // Rivet, reading this on 31 December 2026: nothing old has moved or gone, both Worlds say "near the Porch", and the household isn't the same
  const p = { x: FAR.x + 100, y: 0 }, held = "near the Porch", yard = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS];
  const nearer = place("brick/a-new-porch", { x: p.x + 50, y: 0 }, 20, "the Porch", "brick-row"), now = [...yard, ...nearer], soon = S2 + 1;
  const says = (then, at) => headings([{ at, p, place: held }], { now, record: recordOf([then, now, now]) });
  assert.deepEqual(await says(yard, soon), [held]);
  assert.deepEqual(await says(yard, S3 + 1), ["near the Porch, Brick Row"], "once the older World can't have been served any more");
  assert.deepEqual(await says(now, soon), ["near the Porch, Brick Row"], "nothing new at that settlement");
  // the older World said other words here, or none: the recorded ones can only be the new one's
  const bench = place("gael/the-bench", { x: p.x - 60, y: 0 }, 5, "the Bench", "gaels-house");
  assert.deepEqual(await headings([{ at: soon, p, place: held }], { now: [...now, ...bench], record: recordOf([[...yard, ...bench], [...now, ...bench]]) }), ["near the Porch, Brick Row"]);
  assert.deepEqual(await says([FRAME, ...BRICKS, ...yard.slice(1, 3).map((m) => (m.at ? { ...m, id: "gael/far-porch", at: { x: FAR.x + 5_000, y: 0 } } : { ...m, parent: "gael/far-porch" }))], soon), ["near the Porch, Brick Row"]);
});

test("what the record can't tell keeps the recorded words: no settlement by then, none at all, no time, a tag still on its way", { skip }, async () => {
  const moved = with_("gael/the-porch", { declared_household: "hh:brick-row" });
  assert.deepEqual(await headings([{ at: S1 - HOUR }, { at: null }], { now: TOWN, record: recordOf([TOWN]) }), [BARE, BARE]);
  assert.deepEqual(await headings([{ at: THEN }], { now: TOWN, record: recordOf([]) }), [BARE]);
  // after a tag this office may still have served the World before it: that one must agree as well
  const soon = S2 + 60_000, later = S3 + 60_000, talks = [{ at: soon }, { at: later }];
  assert.deepEqual(await headings(talks, { now: TOWN, record: recordOf([moved, TOWN, TOWN]) }), [BARE, WHOLE]);
  assert.deepEqual(await headings([{ at: soon }], { now: TOWN, record: recordOf([without("gael/the-porch", "gael/name-the-porch"), TOWN]) }), [WHOLE], "a place new at that settlement can only have been the new one");
  // unless other marks gave the spot these same words before: that settlement put Gael's Porch inside Brick Row's wider one, or Brick Row's around Gael's
  const wide = (at) => place("brick/the-long-porch", at, 60, "the Porch", "brick-row"), both = [...TOWN, ...wide(PORCH)];
  assert.deepEqual(await headings(talks, { now: both, record: recordOf([[...without("gael/the-porch", "gael/name-the-porch"), ...wide(PORCH)], both, both]) }), [BARE, WHOLE]);
  const alone = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS], around = [...alone, ...wide(FAR)], there = { p: FAR, place: "the Porch" };
  assert.deepEqual(await headings([{ at: soon, ...there }, { at: later, ...there }], { now: around, record: recordOf([alone, around, around]) }), ["the Porch", "the Porch, Brick Row"]);
  // the first settlement on record has none before it: minutes after it, what was served is on no record
  assert.deepEqual(await headings([{ at: S1 + 60_000 }, { at: S1 + SERVED_LAG_MS }], { now: TOWN, record: recordOf([TOWN]) }), [BARE, WHOLE]);
});

test("which World this office was serving is never on record, so every one it can have been must agree: two settlements before one fetch, and a fetch that didn't come for hours", { skip }, async () => {
  const p = { x: FAR.x + 100, y: 0 }, held = "near the Porch", named = "near the Porch, Brick Row";
  const yard = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS], now = [...yard, ...place("brick/a-new-porch", { x: p.x + 50, y: 0 }, 20, "the Porch", "brick-row")];
  const says = (at, worlds, times) => headings([{ at, p, place: held }], { now, record: recordOf(worlds, times) });
  // Rivet, 31 December 2026: the second puts Brick Row's Porch nearer, the third comes ten minutes after and changes nothing here
  const close = [S1, S2, S2 + HOUR / 6, S3];
  for (const at of [close[2] + 1, close[2] + 5 * HOUR]) assert.deepEqual(await says(at, [yard, now, now], close), [held]);
  assert.deepEqual(await says(close[2] + 1, [now, now, now], close), [named], "control: three that agree");
  assert.deepEqual(await says(S3 + 1, [yard, now, now, now], close), [named], "the next settlement, hours on: the oldest it can have served is one of the two");
  // the clone's tick stood still: hours after the tag this office was still on the World before
  assert.deepEqual(await says(S2 + 4 * HOUR, [yard, now]), [held]);
});

test("a record that can't be read just now costs the page nothing and is asked again; a household renamed since goes by its name of today", { skip }, async () => {
  const good = recordOf([TOWN]); let down = true;
  const record = { list: () => good.list(), marks: async (n) => { if (down) throw new Error("git is away"); return good.marks(n); } };
  world.__setWorldForTest({ marks: TOWN }); world.__setSettlementRecordForTest(record);
  try {
    installActsPen({ households: HOUSES });
    await withRecordOn(async () => {
      assert.deepEqual(await ask([{ live: true, at: THEN }, { at: THEN }]), [WHOLE, BARE]);
      down = false;
      assert.deepEqual(await ask([{ at: THEN }]), [WHOLE]);
    });
    uninstallActsPen(); installActsPen({ households: [{ ...HOUSES[0], name: "The Lighthouse" }, HOUSES[1]] });
    await withRecordOn(async () => assert.deepEqual(await ask([{ at: THEN }]), ["the Porch, The Lighthouse, the Square"]));
  } finally { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); }
});

test("the World a page was made from is the one that answers: a settlement landing meanwhile names nobody new, and a read that fails meanwhile isn't kept", { skip }, async () => {
  // "near the Porch" always goes the long way round (world.mjs § plainPlaceFrom can't tell), which used to read the World again
  const p = { x: FAR.x + 100, y: 0 }, near = { at: THEN, p, place: "near the Porch" }, gaels = "near the Porch, Gael (Mama / the Lighthouse)";
  const yard = (house) => [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", house), ...BRICKS];
  installActsPen({ households: HOUSES });
  try {
    await withRecordOn(async () => {
      for (const later of [{ marks: yard("brick-row") }, { get marks() { throw new Error("the World can't be read just now"); } }]) {
        world.__setWorldForTest({ marks: yard("gaels-house") }); world.__setSettlementRecordForTest(recordOf([yard("gaels-house")]));
        const ready = await world.currentPlacesReady();
        world.__setWorldForTest(later);
        assert.deepEqual(await ask([near], Promise.resolve(ready)), [gaels]);
        assert.deepEqual(await ask([near], Promise.resolve(ready)), [gaels], "and the next page the same");
      }
    });
  } finally { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); }
});

test("a talk at a dungeon says no more than it did: neither a room inside nor a change to one shows", { skip }, async () => {
  const fort = (room, house) => [...TOWN, ...place("gael/the-fort", FAR, 200, "the Fort", "gaels-house", "dungeon"), ...place(`${house === "brick-row" ? "brick" : "gael"}/${room}`, FAR, 20, "the Porch", house),
    ...place("brick/the-fort", { x: 60_000, y: 0 }, 200, "the Fort", "brick-row", "dungeon")];
  const threads = [{ at: THEN, p: FAR, place: "the Fort" }, { at: THEN, p: FAR, place: "the Porch, the Fort" }];
  const same = await headings(threads, { now: fort("a-room", "brick-row"), record: recordOf([fort("a-room", "brick-row")]) });
  assert.deepEqual(same, ["the Fort, Gael (Mama / the Lighthouse)", "the Porch, the Fort"], "the fort says whose, as it does live; words that named a room are left as they were");
  assert.deepEqual(await headings(threads, { now: fort("a-room", "brick-row"), record: recordOf([fort("another-room", "gaels-house")]) }), same, "a room that changed inside doesn't show outside");
});

test("a page full of quiet conversations: each settlement is read once, and the next page looks nothing up", { skip }, async () => {
  const record = recordOf([TOWN, TOWN, TOWN]), threads = Array.from({ length: 100 }, (_, i) => ({ at: S1 + 2 * HOUR + (i % 3) * 12 * HOUR, p: i % 2 ? PORCH : OTHER }));
  world.__setWorldForTest({ marks: TOWN }); world.__setSettlementRecordForTest(record); installActsPen({ households: HOUSES });
  try {
    await withRecordOn(async () => {
      const [nameOf, prepared] = await world.currentPlacesReady(); let looks = 0;
      const counted = { ...prepared, verbs: { ...prepared.verbs, pointWithinMark: (...a) => { looks += 1; return prepared.verbs.pointWithinMark(...a); } } };
      const first = await ask(threads, Promise.resolve([nameOf, counted]));
      assert.ok(first.every((w, i) => w === (i % 2 ? WHOLE : "the Porch, Brick Row, the Square")));
      assert.deepEqual([record.asked.list, record.asked.marks.sort()], [1, [1, 2, 3]], "a hundred headings, three settlements");
      assert.ok(looks > 0); looks = 0;
      assert.deepEqual(await ask(threads, Promise.resolve([nameOf, counted])), first);
      assert.deepEqual([looks, record.asked.list, record.asked.marks.length], [0, 1, 3], "and the next read asks neither the ground nor the record");
    });
  } finally { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); }
});

test("the office's own memory hands back its quiet conversations' last voices too, and a covered word stays covered", { skip }, async (t) => {
  const { createHash } = await import("node:crypto"), { createVoices } = await import("../src/voices.mjs"), { __forgetCoveredWords } = await import("../src/covered-words.mjs");
  const dir = mkdtempSync(join(tmpdir(), "quiet-place-")), log = join(dir, "voices.jsonl"), list = join(dir, "covered.json"), line = "Quillonia, sit down";
  writeFileSync(log, JSON.stringify({ at: new Date(THEN).toISOString(), handle: "gael", text: line, ...PORCH, place: BARE, aboard: false, id: 900700 }) + "\n");
  writeFileSync(list, JSON.stringify([{ act: "900700", start: 0, length: 9, instead: "[a name]", sha256: createHash("sha256").update("Quillonia").digest("hex") }]));
  process.env.COVERED_WORDS_FILE = list; __forgetCoveredWords();
  world.__setWorldForTest({ marks: TOWN }); world.__setSettlementRecordForTest(recordOf([TOWN, TOWN])); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); delete process.env.COVERED_WORDS_FILE; __forgetCoveredWords(); });
  // the page's read as it was minutes before the settlement, in the hour after it, and once that hour is over
  for (const [when, live] of [[S2 - 60_000, true], [S2 + HOUR / 2, true], [S2 + 2 * HOUR, false]]) {
    const latest = new Map(), body = createVoices({ standpoint: async () => ({ placed: false }), logPath: log, now: () => when, settlements: () => [S1, S2] }).conversations({ latestOut: latest });
    await withRecordOn(() => world.withCurrentPlaces(body, latest));
    assert.deepEqual([body.live.length, body.closed.length], live ? [1, 0] : [0, 1]);
    const [thread] = [...body.live, ...body.closed];
    assert.equal(thread.place, WHOLE, live ? "live" : "quiet");
    assert.equal(thread.voices[0].said, "[a name], sit down");
  }
});

test("the record's pages say it too: a page behind a cursor, and one conversation asked for by its id", { skip }, async (t) => {
  const was = [process.env.WORLD2_PG, process.env.WORLD2_PG_URL]; process.env.WORLD2_PG = "1"; process.env.WORLD2_PG_URL = "postgres://quiet-place-test/none";
  const { world2Serve } = await import("../src/world2-serve.mjs"), when = S2 + 2 * HOUR;
  const say = (id, actor, p) => ({ id, at: new Date(THEN + id * 1000), actor, action: "say", at_anchor: "world", at_dx: p.x, at_dy: p.y, payload: { text: `${actor} speaks`, place: BARE, aboard: false } });
  const p = { query: async (sql) => ({ rows: /FROM acts/i.test(sql) ? [say(1, "gael", PORCH), say(2, "brick", OTHER)] : [] }) };
  world.__setWorldForTest({ marks: TOWN }); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setSettlementRecordForTest(null); world.__setWorldForTest(null); ["WORLD2_PG", "WORLD2_PG_URL"].forEach((k, i) => { if (was[i] == null) delete process.env[k]; else process.env[k] = was[i]; }); });
  const read = async (query, record) => {
    world.__setSettlementRecordForTest(record); world.__setWorldForTest({ marks: TOWN });
    const latest = new Map(), r = await world2Serve("/world2/conversations", new URLSearchParams(`at=${new Date(when).toISOString()}&${query}`), { p, settlements: () => [S1, S2], hearingWindow: () => ({ since: S2 }), latestOut: latest });
    assert.equal(r.code, 200, JSON.stringify(r.body).slice(0, 300));
    return withRecordOn(() => world.withCurrentPlaces(world.worldConversations(null, r.body), latest));
  };
  const same = recordOf([TOWN, TOWN]), other = recordOf([with_("gael/the-porch", { declared_household: "hh:brick-row" }), TOWN]);
  const page = await read(`before=${when}`, same), room = page.closed.find((c) => c.participants.includes("gael"));
  assert.deepEqual(page.closed.map((c) => c.place).sort(), ["the Porch, Brick Row, the Square", WHOLE]);
  assert.equal((await read(`room=${room.id}`, same)).find.room.place, WHOLE);
  assert.equal((await read(`room=${room.id}`, other)).find.room.place, BARE, "and a place that has changed hands keeps its words here as well");
});

test("the World's own record: settlements in the order they were tagged, and the marks each one published", async () => {
  const repo = mkdtempSync(join(tmpdir(), "quiet-record-")), git = (args, at) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe", env: { ...process.env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at } });
  git(["init", "-q"]); mkdirSync(join(repo, "WORLD"));
  for (const [n, tagged] of [[9, S1], [10, S2]]) {
    writeFileSync(join(repo, "WORLD", "world-state.json"), JSON.stringify({ marks: [{ id: `ada/${n}` }] }));
    git(["add", "."]); git(["commit", "-qm", `S${n}`], new Date(tagged - HOUR).toISOString());   // the tag comes later than what it blesses
    git(["tag", "-am", "blessed", `settlement/S${n}`], new Date(tagged).toISOString());
  }
  git(["tag", "settlement/next"]);
  const record = settlementRecord(repo);
  assert.deepEqual(await record.list(), [{ n: 9, at: S1 }, { n: 10, at: S2 }]);
  assert.deepEqual(await record.marks(9), [{ id: "ada/9" }]);
  await assert.rejects(record.marks(11));
});

test("a crawl through every settlement there has been keeps only the newest asked for", async () => {
  let read = 0; const many = CHANGES_KEPT + 10, empty = { ground: [], nameById: new Map() };
  const history = placeHistory({ now: empty, prepare: () => empty, record: { list: async () => Array.from({ length: many }, (_, i) => ({ n: i, at: i * HOUR })), marks: async () => { read += 1; return []; } } });
  const at = (n) => history.at(n * HOUR + SERVED_LAG_MS);
  for (let n = 0; n < many; n += 1) await at(n);
  await at(many - 1); assert.equal(read, many);
  await at(0); assert.equal(read, many + 1);
});
