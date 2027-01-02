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
// Each say records the World its place words were read from, and that one is asked: three rounds of working it out from the hour each left a
// case where the office had been on an older World than the hour said (Rivet, 31 December 2026 and 1 January 2027).
//
// Every mark, household and voice is invented. What a World published at a commit is handed in (world.mjs § __setWorldRecordForTest); the
// reader of the real record is held to a real git repository, further down.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { NO_WORLD } from "./fixture-paths.mjs";
import { installActsPen, uninstallActsPen, withRecordOn } from "./acts-pen-stub.mjs";
import { CHANGES_KEPT, placeHistory, worldRecord } from "../src/place-history.mjs";

const world = NO_WORLD ? null : await import("../src/world.mjs");
const skip = NO_WORLD || false;

const HOUR = 3_600_000, S1 = Date.parse("2026-12-01T06:00:00Z"), S2 = S1 + 12 * HOUR, S3 = S1 + 24 * HOUR;
/** The made-up commit of the World settlement n published. */
const C = (n) => String(n).repeat(40);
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

/** The World's record: `worlds[i]` is what was published at C(i + 1). `asked` is what was read of it. */
function recordOf(worlds) {
  const asked = [];
  return { asked, async marks(commit) { asked.push(commit); const i = worlds.findIndex((_, n) => C(n + 1) === commit); return i < 0 ? null : structuredClone(worlds[i]); } };
}
/** Headings as the page's read gives them, over the World published now, its record, and the registry the office holds. A thread's last say names C(1) unless it says another. */
async function headings(threads, { now, record, houses = HOUSES, ready = null }) {
  world.__setWorldForTest({ marks: now }); world.__setWorldRecordForTest(record); installActsPen({ households: houses });
  try { return await withRecordOn(() => ask(threads, ready)); } finally { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); }
}
async function ask(threads, ready = null) {
  const latest = new Map(threads.map((t, i) => [`t${i}`, { ...PORCH, ...t.p, aboard: Boolean(t.aboard), world: t.world === undefined ? C(1) : t.world }]));
  const body = { live: [], closed: [] };
  threads.forEach((t, i) => (t.live ? body.live : body.closed).push({ id: `t${i}`, live: Boolean(t.live), place: t.place ?? BARE, latest: new Date(t.at ?? THEN).toISOString() }));
  await world.withCurrentPlaces(body, latest, ready);
  const all = new Map([...body.live, ...body.closed].map((t) => [t.id, t.place]));
  return threads.map((_, i) => all.get(`t${i}`));
}
const THEN = S1 + 2 * HOUR;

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
  // the same Worlds, and a talk whose words came from the newer one: it is today's place, and says so
  for (const [why, { then, now }] of Object.entries(gone)) assert.notEqual((await headings([{ world: C(2) }], { now, record: recordOf([then, now]) }))[0], BARE, `${why}: a talk since then says whose`);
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

test("the World a say's words came from is the one asked, however old it was by then", { skip }, async () => {
  const p = { x: FAR.x + 100, y: 0 }, held = "near the Porch", named = "near the Porch, Brick Row";
  const yard = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS], nearer = [...yard, ...place("brick/a-new-porch", { x: p.x + 50, y: 0 }, 20, "the Porch", "brick-row")];
  // the second settlement puts Brick Row's Porch nearer and nothing old moves; the third changes nothing here. All three say "near the Porch".
  const worlds = [yard, nearer, nearer], says = async (n, now = nearer) => (await headings([{ at: S3 + HOUR, p, place: held, world: C(n) }], { now, record: recordOf(worlds) }))[0];
  assert.deepEqual([await says(1), await says(2), await says(3)], [held, named, named], "spoken at the same hour: only the say that names the older World keeps its words");
  assert.equal(await says(1, yard), "near the Porch, Gael (Mama / the Lighthouse)", "a World taken back: the say agrees with the one published again");
  assert.equal(await says(2, yard), held, "and the one that was taken back doesn't");
});

test("an office that missed two settlements, twelve hours apart: a say goes out with the World it had, and its quiet heading names nobody (Rivet, 1 January 2027)", { skip }, async (t) => {
  const { createVoices } = await import("../src/voices.mjs"), log = join(mkdtempSync(join(tmpdir(), "quiet-missed-")), "voices.jsonl"), p = { x: FAR.x + 100, y: 0 }, held = "near the Porch";
  const yard = [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house"), ...BRICKS], nearer = [...yard, ...place("brick/a-new-porch", { x: p.x + 50, y: 0 }, 20, "the Porch", "brick-row")];
  const serve = (marks, n) => world.__setWorldForTest({ marks, _raw: { sha: C(n) } }); let now = S3 + HOUR;
  world.__setWorldRecordForTest(recordOf([yard, nearer, nearer])); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); });
  const voices = createVoices({ standpoint: async () => ({ placed: true, ...p, aboard: false, moving: false }), place: world.placeWordsAndWorld, logPath: log, now: () => now, settlements: () => [S1, S2, S3, S3 + 12 * HOUR, S3 + 24 * HOUR], hearingWindow: () => ({ since: now - HOUR, source: "the bench", disclosure: null }) });
  const quiet = async () => { const latest = new Map(), body = voices.conversations({ latestOut: latest }); await withRecordOn(() => world.withCurrentPlaces(body, latest)); return body.closed.map((c) => c.place); };
  serve(yard, 1);   // after S3 by the clock, and still on S1
  const said = await voices.say("gael", "Is anybody about?"); assert.ok(!said.error, JSON.stringify(said));
  serve(nearer, 3); now = S3 + 14 * HOUR;
  assert.deepEqual(await quiet(), [held]);
  // control: spoken once the fetch had come. Another spot, as this office remembers a spot's words (the next test)
  p.x += 1; now = S3 + 15 * HOUR; await voices.say("gael", "Still here."); now = S3 + 40 * HOUR;
  assert.deepEqual(await quiet(), ["near the Porch, Brick Row", held]);
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l).place_world), [C(1), C(3)]);
});

test("a say in the open while the record of rooms can't be read keeps the World its words came from too (POS-2146 with POS-2231)", { skip }, async (t) => {
  const { createVoices } = await import("../src/voices.mjs"), log = join(mkdtempSync(join(tmpdir(), "quiet-unread-")), "voices.jsonl"), p = { x: FAR.x + 100, y: 0 };
  world.__setWorldForTest({ marks: [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", "gaels-house")], _raw: { sha: C(1) } }); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setWorldForTest(null); });
  const voices = createVoices({ standpoint: async () => ({ placed: true, ...p, aboard: false, moving: false }), place: world.placeWordsAndWorld, logPath: log, now: () => S3, roomOfStrict: async () => { throw new Error("no record"); }, outsideEveryRoom: async () => true });
  const said = await voices.say("gael", "Is anybody about?"); assert.ok(!said.error, JSON.stringify(said));
  const line = JSON.parse(readFileSync(log, "utf8").trim());
  assert.deepEqual([line.place, line.place_world], ["near the Porch", C(1)]);
});

test("the words this office remembers for a spot keep the World they came from: a newer one published since never signs them", { skip }, async (t) => {
  const p = { x: 70_000.5, y: 12.25 }, q = { x: 70_001.5, y: 12.25 }, at = (house) => [FRAME, ...place("gael/the-far-porch", { x: 70_000, y: 12 }, 20, "the Porch", house)];
  t.after(() => world.__setWorldForTest(null));
  world.__setWorldForTest({ marks: at("gaels-house"), _raw: { sha: C(4) } });
  assert.deepEqual(await world.placeWordsAndWorld(p), { words: "the Porch", world: C(4) });
  world.__setWorldForTest({ marks: at("brick-row"), _raw: { sha: C(5) } });
  assert.deepEqual(await world.placeWordsAndWorld(p), { words: "the Porch", world: C(4) }, "remembered: the old World's words, and its name");
  assert.deepEqual(await world.placeWordsAndWorld(q), { words: "the Porch", world: C(5) }, "control: the spot beside it is asked of the new one");
  const aboard = await world.placeWordsAndWorld({ ...p, aboard: true }); assert.match(aboard.words, /^aboard /); assert.equal(aboard.world, null, "no World gives the ship its words");
});

test("a say that doesn't name its World, or names one this office doesn't hold, keeps its words", { skip }, async () => {
  const record = recordOf([TOWN]);
  assert.deepEqual(await headings([{ world: null }, { world: "S1" }, { world: "main" }, { world: C(9) }, {}], { now: TOWN, record }), [BARE, BARE, BARE, BARE, WHOLE]);
  assert.deepEqual(record.asked.sort(), [C(1), C(9)], "and nothing that isn't a commit is asked for");
});

test("a record that can't be read just now costs the page nothing and is asked again; a household renamed since goes by its name of today", { skip }, async () => {
  const good = recordOf([TOWN]); let down = true;
  const record = { marks: async (n) => { if (down) throw new Error("git is away"); return good.marks(n); } };
  world.__setWorldForTest({ marks: TOWN }); world.__setWorldRecordForTest(record);
  try {
    installActsPen({ households: HOUSES });
    await withRecordOn(async () => {
      assert.deepEqual(await ask([{ live: true, at: THEN }, { at: THEN }]), [WHOLE, BARE]);
      down = false;
      assert.deepEqual(await ask([{ at: THEN }]), [WHOLE]);
    });
    uninstallActsPen(); installActsPen({ households: [{ ...HOUSES[0], name: "The Lighthouse" }, HOUSES[1]] });
    await withRecordOn(async () => assert.deepEqual(await ask([{ at: THEN }]), ["the Porch, The Lighthouse, the Square"]));
  } finally { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); }
});

test("the World a page was made from is the one that answers: a settlement landing meanwhile names nobody new, and a read that fails meanwhile isn't kept", { skip }, async () => {
  // "near the Porch" always goes the long way round (world.mjs § plainPlaceFrom can't tell), which used to read the World again
  const p = { x: FAR.x + 100, y: 0 }, near = { p, place: "near the Porch" }, gaels = "near the Porch, Gael (Mama / the Lighthouse)";
  const yard = (house) => [FRAME, ...place("gael/the-porch", FAR, 20, "the Porch", house), ...BRICKS];
  installActsPen({ households: HOUSES });
  try {
    await withRecordOn(async () => {
      for (const later of [{ marks: yard("brick-row") }, { get marks() { throw new Error("the World can't be read just now"); } }]) {
        world.__setWorldForTest({ marks: yard("gaels-house") }); world.__setWorldRecordForTest(recordOf([yard("gaels-house")]));
        const ready = await world.currentPlacesReady();
        world.__setWorldForTest(later);
        assert.deepEqual(await ask([near], Promise.resolve(ready)), [gaels]);
        assert.deepEqual(await ask([near], Promise.resolve(ready)), [gaels], "and the next page the same");
      }
    });
  } finally { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); }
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
  const record = recordOf([TOWN, TOWN, TOWN]), threads = Array.from({ length: 100 }, (_, i) => ({ world: C(1 + (i % 3)), p: i % 2 ? PORCH : OTHER }));
  world.__setWorldForTest({ marks: TOWN }); world.__setWorldRecordForTest(record); installActsPen({ households: HOUSES });
  try {
    await withRecordOn(async () => {
      const [nameOf, prepared] = await world.currentPlacesReady(); let looks = 0;
      const counted = { ...prepared, verbs: { ...prepared.verbs, pointWithinMark: (...a) => { looks += 1; return prepared.verbs.pointWithinMark(...a); } } };
      const first = await ask(threads, Promise.resolve([nameOf, counted]));
      assert.ok(first.every((w, i) => w === (i % 2 ? WHOLE : "the Porch, Brick Row, the Square")));
      assert.deepEqual(record.asked.sort(), [C(1), C(2), C(3)], "a hundred headings, three Worlds");
      assert.ok(looks > 0); looks = 0;
      assert.deepEqual(await ask(threads, Promise.resolve([nameOf, counted])), first);
      assert.deepEqual([looks, record.asked.length], [0, 3], "and the next read asks neither the ground nor the record");
    });
  } finally { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); }
});

test("the office's own memory hands back its quiet conversations' last voices too, and a covered word stays covered", { skip }, async (t) => {
  const { createHash } = await import("node:crypto"), { createVoices } = await import("../src/voices.mjs"), { __forgetCoveredWords } = await import("../src/covered-words.mjs");
  const dir = mkdtempSync(join(tmpdir(), "quiet-place-")), log = join(dir, "voices.jsonl"), list = join(dir, "covered.json"), line = "Quillonia, sit down";
  writeFileSync(log, JSON.stringify({ at: new Date(THEN).toISOString(), handle: "gael", text: line, ...PORCH, place: BARE, place_world: C(1), aboard: false, id: 900700 }) + "\n");
  writeFileSync(list, JSON.stringify([{ act: "900700", start: 0, length: 9, instead: "[a name]", sha256: createHash("sha256").update("Quillonia").digest("hex") }]));
  process.env.COVERED_WORDS_FILE = list; __forgetCoveredWords();
  world.__setWorldForTest({ marks: TOWN }); world.__setWorldRecordForTest(recordOf([TOWN, TOWN])); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); delete process.env.COVERED_WORDS_FILE; __forgetCoveredWords(); });
  // the page's read as it was minutes before the settlement, in the hour after it, and once that hour is over
  for (const [when, live] of [[S2 - 60_000, true], [S2 + HOUR / 2, true], [S2 + 2 * HOUR, false]]) {
    const latest = new Map(), body = createVoices({ standpoint: async () => ({ placed: false }), logPath: log, now: () => when, settlements: () => [S1, S2] }).conversations({ latestOut: latest });
    await withRecordOn(() => world.withCurrentPlaces(body, latest));
    assert.deepEqual([body.live.length, body.closed.length], live ? [1, 0] : [0, 1]);
    const [thread] = [...body.live, ...body.closed];
    assert.equal(thread.place, WHOLE, live ? "live" : "quiet");
    assert.equal(thread.voices[0].said, "[a name], sit down");
    assert.ok(!JSON.stringify(body).includes(C(1)), "the World's commit is for this office's own reading, never on the page");
  }
});

test("the record's pages say it too: a page behind a cursor, and one conversation asked for by its id", { skip }, async (t) => {
  const was = [process.env.WORLD2_PG, process.env.WORLD2_PG_URL]; process.env.WORLD2_PG = "1"; process.env.WORLD2_PG_URL = "postgres://quiet-place-test/none";
  const { world2Serve } = await import("../src/world2-serve.mjs"), when = S2 + 2 * HOUR;
  const say = (id, actor, p) => ({ id, at: new Date(THEN + id * 1000), actor, action: "say", at_anchor: "world", at_dx: p.x, at_dy: p.y, payload: { text: `${actor} speaks`, place: BARE, place_world: C(1), aboard: false } });
  const p = { query: async (sql) => ({ rows: /FROM acts/i.test(sql) ? [say(1, "gael", PORCH), say(2, "brick", OTHER)] : [] }) };
  world.__setWorldForTest({ marks: TOWN }); installActsPen({ households: HOUSES });
  t.after(() => { uninstallActsPen(); world.__setWorldRecordForTest(null); world.__setWorldForTest(null); ["WORLD2_PG", "WORLD2_PG_URL"].forEach((k, i) => { if (was[i] == null) delete process.env[k]; else process.env[k] = was[i]; }); });
  const read = async (query, record) => {
    world.__setWorldRecordForTest(record); world.__setWorldForTest({ marks: TOWN });
    const latest = new Map(), r = await world2Serve("/world2/conversations", new URLSearchParams(`at=${new Date(when).toISOString()}&${query}`), { p, settlements: () => [S1, S2], hearingWindow: () => ({ since: S2 }), latestOut: latest });
    assert.equal(r.code, 200, JSON.stringify(r.body).slice(0, 300));
    return withRecordOn(() => world.withCurrentPlaces(world.worldConversations(null, r.body), latest));
  };
  const same = recordOf([TOWN, TOWN]), other = recordOf([with_("gael/the-porch", { declared_household: "hh:brick-row" }), TOWN]);
  const page = await read(`before=${when}`, same), room = page.closed.find((c) => c.participants.includes("gael"));
  assert.deepEqual(page.closed.map((c) => c.place).sort(), ["the Porch, Brick Row, the Square", WHOLE]);
  assert.ok(!JSON.stringify(page).includes(C(1)), "the World's commit is never on the page");
  const one = await read(`room=${room.id}`, same); assert.equal(one.find.room.place, WHOLE); assert.ok(!JSON.stringify(one).includes(C(1)));
  assert.equal((await read(`room=${room.id}`, other)).find.room.place, BARE, "and a place that has changed hands keeps its words here as well");
});

test("the World goes down with the say, in the log and on its act, and is in nothing anybody hears or reads", async () => {
  const { createVoices } = await import("../src/voices.mjs"), log = join(mkdtempSync(join(tmpdir(), "quiet-written-")), "voices.jsonl"), { penVoiceAct } = await import("../src/world.mjs"), penned = [];
  let now = S1 + HOUR, world_ = C(7);
  const make = () => createVoices({ standpoint: async () => ({ placed: true, ...PORCH, aboard: false, moving: false }), place: async () => ({ words: BARE, world: world_ }), logPath: log, now: () => now, settlements: () => [S1],
    hearingWindow: () => ({ since: S1, source: "the bench", disclosure: null }), beforeSpoke: async (voice) => { penned.push({ ...voice }); return { id: 500 + penned.length }; } });
  const voices = make(), heard = [await voices.say("gael", "one")];
  now += 60_000; world_ = null; heard.push(await voices.say("brick", "two", { nonce: "n" }));   // a World that couldn't be named
  now += 60_000; world_ = "not-a-commit"; heard.push(await voices.say("gael", "three"), await voices.hear("brick"));
  for (const r of heard) assert.ok(r && !r.error && !JSON.stringify(r).includes(C(7)) && !/place_world/.test(JSON.stringify(r)), JSON.stringify(r).slice(0, 300));
  const lines = readFileSync(log, "utf8").trim().split("\n").map(JSON.parse); assert.deepEqual(lines.map((l) => l.place_world ?? null), [C(7), null, null]); assert.ok(lines.every((l) => l.place === BARE));
  for (const v of [voices, make()]) { const latest = new Map(), body = v.conversations({ latestOut: latest }); assert.ok(!JSON.stringify(body).includes(C(7)) && !/place_world/.test(JSON.stringify(body))); }
  const acts = []; for (const v of penned) { await penVoiceAct(v, { household: "h" }, { witnessStampAt: async () => ({ at: null, witnesses: null }), currentCrossing: () => 1, actsHaveNonce: async () => false, appendActFlipped: async (_c, e) => { acts.push(e); return { seq: 1, actId: 9 }; } }); }
  assert.deepEqual(acts.map((a) => a.payload.place_world ?? null), [C(7), null, null]);
});

test("the World's own record, from the clone alone: a commit it holds, one it doesn't, and a clone that could fetch the file but must not", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quiet-record-")), repo = join(dir, "world"), part = join(dir, "part"), git = (at, ...args) => execFileSync("git", ["-C", at, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" }).toString().trim();
  mkdirSync(join(repo, "WORLD"), { recursive: true }); git(repo, "init", "-q"); git(repo, "config", "uploadpack.allowFilter", "true"); git(repo, "config", "uploadpack.allowAnySHA1InWant", "true");
  const shas = [1, 2].map((n) => { writeFileSync(join(repo, "WORLD", "world-state.json"), JSON.stringify({ marks: [{ id: `ada/${n}` }] })); git(repo, "add", "."); git(repo, "commit", "-qm", `S${n}`); return git(repo, "rev-parse", "HEAD"); });
  const record = worldRecord(repo);
  assert.deepEqual([await record.marks(shas[0]), await record.marks(shas[1]), await record.marks(C(9))], [[{ id: "ada/1" }], [{ id: "ada/2" }], null]);
  git(dir, "clone", "-q", "--filter=blob:none", "--no-checkout", pathToFileURL(repo).href, part);
  assert.equal(await worldRecord(part).marks(shas[0]), null, "the file isn't in this clone, and it isn't fetched for a read");
  for (const allowed of ["protocol.file.allow", "protocol.allow"]) { git(part, "config", allowed, "always"); assert.equal(await worldRecord(part).marks(shas[0]), null, `nor where the clone's own configuration says ${allowed}=always`); }
  assert.match(git(part, "show", `${shas[0]}:WORLD/world-state.json`), /ada\/1/, "control: git by itself does go and fetch it");
  assert.deepEqual(await worldRecord(part).marks(shas[0]), [{ id: "ada/1" }], "and then it is here");
});

test("a crawl through every World there has been keeps only the newest asked for; one that isn't here is asked for once", async () => {
  let read = 0; const many = CHANGES_KEPT + 10, empty = { ground: [], nameById: new Map() };
  const history = placeHistory({ now: empty, prepare: () => empty, record: { marks: async (c) => { read += 1; return c === "gone" ? null : []; } } });
  for (let n = 0; n < many; n += 1) await history(`w${n}`);
  await history(`w${many - 1}`); assert.equal(read, many);
  await history("w0"); assert.equal(read, many + 1);
  assert.deepEqual([await history("gone"), await history("gone"), read], [null, null, many + 2]);
});
