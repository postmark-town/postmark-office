// pos2168-only-what-the-page-shows.test.mjs — the house's doorstep part asks the World for the three parts it shows, and they are the whole view's own (POS-2168).
//
//   node --test --import ./test/helpers/sparse-guard.mjs test/pos2168-only-what-the-page-shows.test.mjs
//
// The real engine (copied from the pinned world clone) over an invented ground, through the real door, as outsider-lens-says-why.test.mjs does. For each place
// (at home, in the open, in a closed place, outside one, beside an event, beside a creature, in the Mists) and for each reader (the resident's own household, another household,
// nobody signed in, the outsider's lens) the three parts alone must equal the whole view's to the byte. A resident inside a closed place stays hidden from those outside.
// Aboard the Post Office: wld-11-within-lists-the-passenger.test.mjs, whose rig has the timetable.

import test, { after, before, mock } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_WORLD, worldClone, worldModuleUrl } from "./fixture-paths.mjs";

const REAL = worldClone();
const SKIP = REAL && existsSync(join(REAL, "tools", "portals.mjs")) ? false : NO_WORLD || "the world clone has no tools/portals.mjs";
const repo = join(tempDir("pos2168-here-"), "world");
const put = (p, t) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); };
const NOW = Date.parse("2026-10-30T18:00:00Z");

const parcel = (by, x, y) => ({ id: `${by}/parcel`, by, household: by, kind: "parcel", tier: "market", at: { x, y }, extent: { w: 25, h: 25 }, date: "2026-08-01T00:00:00Z", body: `${by}'s ground` });
const sited = (id, x, y, w, h, extra = {}) => ({ id, by: id.split("/")[0], kind: "sited", tier: "market", at: { x, y }, extent: { w, h }, date: "2026-08-02T00:00:00Z", body: `${id}.`, ...extra });
const MARKS = [
  parcel("ann", 0, 0), sited("ann/the-annex", 30, 0, 20, 20),
  parcel("bo", 60, 0),                                        // ann's neighbour
  sited("mason/the-tower", 1200, 0, 60, 60, { class: "dungeon" }), sited("mason/the-hall", 1200, 0, 40, 40), sited("mason/the-lamp", 1205, 5, 2, 2),
  parcel("cy", 1190, 0), parcel("dee", 1240, 0),             // cy has entered the tower, dee stands beside it and has not
  sited("fay/the-green", 400, 400, 60, 60), parcel("fay", 400, 400),
];
const ENTERS = ["- 2026-10-30T12:00:00.000Z · cy · enters mason/the-tower · ferry 270.0000 · word neutral"];
const EVENT = { id: "an-evening", title: "An evening on the green", phase: "underway", ends: new Date(NOW + 3600_000).toISOString(), cancelled: false };
const calendarWith = (place) => async () => ({ now: [{ ...EVENT, place }], coming: [], ended: [] });

const ENV = { WORLD_CLONE: repo, WORLD_APEX: "1", WORLD_PRESENCE: "1", WORLD_EMISSIONS: undefined, WORLD_MOVEMENT_V2: undefined, WORLD_POSITIONS: "1", WORLD2_PG: "1", WORLD2_PG_URL: "postgres://pos2168-here/none" };
const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
for (const [k, v] of Object.entries(ENV)) setEnv(k, v);

let sameHere, worldApex, acts, pen, creatures;
/** Each asked resident's newest act: bo spoke four minutes ago, and everybody else has been quiet for days. */
const newest = (handles) => handles.filter((h) => h === "bo").map((handle) => ({ handle, action: "say", at: new Date(NOW - 4 * 60_000) }));
before(async () => {
  if (SKIP) return;
  cpSync(join(REAL, "tools"), join(repo, "tools"), { recursive: true });
  const elevation = JSON.parse(readFileSync(join(REAL, "WORLD", "skeleton.json"), "utf8")).elevation;
  put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks: MARKS, parcels: MARKS.filter((m) => m.kind === "parcel"), households: {}, determined: {}, vague: [], rivalries: [], portfolios: {}, terrain_weight: {}, errors: [] }));
  put("WORLD/skeleton.json", JSON.stringify({ features: [], physics_registry: {}, elevation: { ...elevation, fog_ceiling_m: 22 }, light: { dawn_pole_m: { x: 5000, y: -5000 }, dark_pole_m: { x: -5000, y: 5000 } }, far_features: [],
    mists: { border_m: { minX: -5000, minY: -5000, maxX: 5000, maxY: 2000 }, fringe_m: 200, wall_sight_m: 20, density: { from: 0, to: 0 }, schedule: [{ crossing: 0, front_m: 0, veil: 0 }] } }));
  put("WORLD/walk-ledger.md", "# Walk ledger\n");
  put("WORLD/enter-exit-ledger-frozen.md", `${ENTERS.join("\n")}\n`);
  put("seeding/manifest.json", JSON.stringify({ homes: [] }));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main"); git("add", "-A"); git("-c", "user.name=f", "-c", "user.email=f@t.invalid", "commit", "-q", "-m", "fixture pos2168");
  acts = await import("../src/world2-acts.mjs");
  pen = await import("../src/world2-pen.mjs");
  pen.__setPoolForTest({ connect: async () => { throw Object.assign(new Error("connect ECONNREFUSED: this file keeps no pen store"), { code: "ECONNREFUSED" }); }, on() {}, options: { max: 1 } });
  acts.__setPoolForTest({ async query(sql, params) {
    const text = String(sql?.text ?? sql).replace(/\s+/g, " ");
    if (/CROSS JOIN LATERAL \(SELECT action, at FROM acts/.test(text)) return { rows: newest(params[0]) };
    if (/max\(id\) AS hw, count\(\*\) AS n FROM acts/.test(text)) return { rows: [{ hw: null, n: "0" }] };
    return { rows: [] };
  } });
  creatures = await import("../src/creatures-hook.mjs");
  ({ worldApex } = await import("../src/world-apex.mjs"));
  ({ sameHere } = await import("./helpers/here-parts.mjs"));
  mock.timers.enable({ apis: ["Date"], now: NOW });
});
after(() => {
  mock.timers.reset();
  creatures?.__setCreaturesForTest(null);
  acts?.__setPoolForTest(null); pen?.__setPoolForTest(null);
  for (const [k, v] of Object.entries(saved)) setEnv(k, v);
});

const own = (h) => ({ household: h, handles: new Set([h]) });
const STRANGER = own("zed");

test("at home, in a closed place and outside one, for the household itself, another and the lens", { skip: SKIP }, async () => {
  const got = {};
  for (const h of ["ann", "bo", "cy", "dee", "fay"]) {
    got[h] = await sameHere({ handle: h }, own(h), {}, `${h}, their own household`);
    await sameHere({ handle: h }, STRANGER, {}, `${h}, another household's key`);
    await sameHere({ handle: h }, null, {}, `${h}, nobody signed in`);
    await sameHere({ handle: h, lens: "outsider" }, own(h), {}, `${h}, as a stranger sees it`);
  }
  // the places are what they are meant to be, so equal is not two empty answers
  const active = (r) => (r.who?.active ?? []).map((x) => x.handle);
  assert.ok(got.ann.you.here && got.ann.you.within.some((m) => m.id === "ann/parcel"), JSON.stringify(got.ann.you));
  assert.deepEqual(active(got.ann), ["bo"], "her neighbour, who just spoke");
  assert.ok(got.bo.who.around_but_quiet?.count >= 1, "and ann, quiet for days, is counted beside him");
  assert.ok(!JSON.stringify(got.dee.who).includes('"cy"'), "cy, inside the closed place, is hidden from dee outside it");
});

test("at a bare point, for nobody signed in and for a household: in the open, near a place, at the edge of the Mists and in them", { skip: SKIP }, async () => {
  const seen = [];
  for (const [x, y] of [[0, 0], [45, 15], [700, 700], [1200, 0], [0, 1900], [0, 2500]]) for (const key of [null, own("ann")]) seen.push(await sameHere({ x, y }, key, {}, `${x},${y} ${key ? "signed in" : "nobody"}`));
  assert.ok(seen.some((r) => r.you?.near?.id), "one of them is near a place");
  assert.ok(seen.some((r) => (r.happening_here ?? []).some((h) => h.kind === "emission")), "one of them is in the Mists");
});

test("an event here, by its place and by its point; and one too far to be here", { skip: SKIP }, async () => {
  const shown = async (h, place) => ((await sameHere({ handle: h }, own(h), { calendar: calendarWith(place) }, `${h}, an event at ${JSON.stringify(place)}`)).happening_here ?? []).filter((x) => x.kind === "event");
  assert.equal((await shown("fay", { mark: "fay/the-green", name: "the green", x: 400, y: 400 })).length, 1);
  assert.equal((await shown("bo", { mark: "ann/the-annex", name: "the annex" })).length, 1, "found by the marks in sight, which the three parts alone must still read");
  assert.equal((await shown("ann", { name: "a clearing", x: 100, y: 0 })).length, 1);
  assert.equal((await shown("ann", { name: "far away", x: 4000, y: 0 })).length, 0);
});

test("a creature near: among who is near, and in what is happening", { skip: SKIP }, async () => {
  const { LivingSet, loadCreatureLaw } = await import("../src/creatures.mjs");
  const { parseRecord } = await import(worldModuleUrl("tools", "marks-fold.mjs"));
  const DIR = "WORLD/marks/let-there-be-light/the-town-centre/the-keeping-works/postmark-node/entity/creature", root = join(REAL, DIR);
  const law = await loadCreatureLaw({ ref: "the pinned clone", importTool: (f) => import(worldModuleUrl("tools", f)), readText: (p) => readFileSync(join(REAL, p), "utf8"),
    lawRecords: async () => readdirSync(root, { recursive: true }).map(String).filter((p) => /(^|[\\/])mark\.md$/.test(p)).map((p) => parseRecord(readFileSync(join(root, p), "utf8"), `${DIR}/${p}`)) });
  const living = new LivingSet({ law }).fold([{ id: "1", at: new Date(NOW - 3600_000).toISOString(), actor: "the-town", action: "spawn", object: "creature:wolf-1",
    payload: { kind: "wolf", at: new Date(NOW - 3600_000).toISOString(), fades_at: new Date(NOW + 12 * 3600_000).toISOString(), x: 12, y: 8 } }]);
  for (const c of living.byId.values()) c.room = null;
  creatures.__setCreaturesForTest(living);
  try {
    for (const key of [own("ann"), STRANGER, null]) await sameHere({ handle: "ann" }, key, {}, "ann, a wolf beside her");
    const r = await sameHere({ handle: "ann" }, own("ann"));
    assert.match(JSON.stringify([r.who, r.happening_here ?? null]), /wolf/);
  } finally { creatures.__setCreaturesForTest(null); }
});

test("the default is the whole view: no setting, an unknown one, a field of the call, or another shape", { skip: SKIP }, async () => {
  const whole = JSON.stringify(await worldApex({ handle: "ann", read_shape: "v2" }, own("ann"), {}));
  assert.ok(JSON.parse(whole).can && JSON.parse(whole).now && JSON.parse(whole).view);
  for (const parts of ["", "her", "HERE", true, null, { here: true }]) assert.equal(JSON.stringify(await worldApex({ handle: "ann", read_shape: "v2" }, own("ann"), { parts })), whole, `parts: ${JSON.stringify(parts)}`);
  assert.ok((await worldApex({ handle: "ann", read_shape: "v2", parts: "here" }, own("ann"), {})).can, "a caller cannot ask for it by a field");
  const v1 = await worldApex({ handle: "ann", read_shape: "v1" }, own("ann"), { parts: "here" });
  assert.ok(v1.actions ?? v1.granted ?? v1.within, "the older shapes have no such parts, and stay whole");
});
