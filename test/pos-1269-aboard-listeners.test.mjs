// pos-1269-aboard-listeners.test.mjs — POS-1269 (equine-j-meatball's report, town #4446): a say from aboard a moving vessel lists every
// fellow rider within earshot at ANY moment of the run, not only at the moment the office's cached presence grid was built.
//
//   node --test test/pos-1269-aboard-listeners.test.mjs
//
// THE DEFECT. `world.mjs § projectedPresenceRows` keeps one grid per (membership, fold, walk epoch). Riders are carried: the grid re-asks them at
// every question, but through the rider frames it captured when it was built, so the hull stood where it WAS. Nothing in the key moves when only
// the hull does, so a say made a few minutes into a sailing, on a grid built before it, found the eight riders beside the speaker at the old
// hull position, far out of earshot, and `listeners` came back empty. A freshly built grid hides it; this test builds the grid FIRST and moves
// the hull afterwards, with membership, fold and walk epoch unchanged.
//
// ONE WORLD (pos-261's): the movement fixture's quay and far shore, the real engine's walk/vessel/enter-exit modules, and a frozen enter-exit
// ledger that puts two invented residents aboard. A third stands ashore well off her line: the ordinary outside-earshot control.
//
// CAN-FAIL FLIP: in `world.mjs § projectedPresenceRows`, make `framesAt` return `frames` unconditionally (the build-instant frames) → the
// second test and the third are red on the missing riders, and the first test's setup assertions still hold.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { fixtureWorldCloneWithEngine, fixtureWorldDb, mainShaOf, scratchDir, crossingStart } from "./dynamic-fixture.mjs";
import { NO_WORLD_DB } from "./helpers/world-rows.mjs";
import { ENGINE_FILES, fixtureMarks } from "./movement-fixture.mjs";
import { copyEngineFiles } from "./helpers/engine-closure.mjs";

const REAL_CLONE = (await import("../src/world-store.mjs")).WORLD_CLONE;
const scratch = scratchDir("pos1269");

const SHIP = "the-town/the-post-office";
const FRAME = "the-town/let-there-be-light";
const MARKS = [
  { id: FRAME, by: "the-town", kind: "sited", tier: "constitution", at: { x: 0, y: 0 }, extent: { w: 100000, h: 100000 }, body: "let there be light" },
  // pace 400 km a crossing (the fixture's default is 40): about 9 m/s, so the hull moves hundreds of metres in seconds and every instant below stays inside ONE
  // life of the position projection (it ages out after PROJECTION_MAX_AGE_MS = 60 s, and a rebuilt projection rebuilds the grid, which would hide the defect)
  ...fixtureMarks({ pace: 400 }).map((m) => (m.id === SHIP ? { ...m, class: "vehicle" } : m)),
];

const N = 200;                              // a crossing long past, so every ledger line and walk has landed
const B = crossingStart(N);
const ASHORE = { x: 2000, y: 500 };         // 500 m off her line: never within earshot of the hull
const OFF_HARBOUR = { x: 3000, y: -700 };   // where the riders walked before the ledger put them aboard: nowhere near her line
const DEPARTURES = [
  { at: new Date(B).toISOString(), actor: "far-walker", from: ASHORE, toward: ASHORE, crossing: N, line_no: 1 },
  { at: new Date(B).toISOString(), actor: "marigold", from: OFF_HARBOUR, toward: OFF_HARBOUR, crossing: N, line_no: 2 },
  { at: new Date(B).toISOString(), actor: "rowan", from: OFF_HARBOUR, toward: OFF_HARBOUR, crossing: N, line_no: 3 },
];

const repo = fixtureWorldCloneWithEngine({ label: "pos1269", marks: MARKS, departures: DEPARTURES });
copyEngineFiles(REAL_CLONE, repo, [...ENGINE_FILES, "enter-exit.mjs"]);
writeFileSync(join(repo, "tools", "world-verbs.mjs"),
  readFileSync(join(repo, "tools", "world-verbs.mjs"), "utf8") + "\nexport function enter() { return null; }\n");
writeFileSync(join(repo, "WORLD", "enter-exit-ledger-frozen.md"), [
  "# Enter/exit ledger — the frozen era", "",
  `- ${new Date(B + 3600_000).toISOString()} · marigold · enters ${SHIP} · at ${N}.0833 · word neutral`,
  `- ${new Date(B + 3600_000 + 1000).toISOString()} · rowan · enters ${SHIP} · at ${N}.0834 · word neutral`, "",
].join("\n"));
const quiet = { stdio: ["ignore", "pipe", "pipe"] };
execFileSync("git", ["-C", repo, "add", "-A"], quiet);
execFileSync("git", ["-C", repo, "-c", "user.name=f", "-c", "user.email=f@t.invalid", "commit", "-q", "-m", "the real engine and two riders"], quiet);

const sweep = (d) => { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* litter */ } };
after(() => { sweep(scratch); sweep(repo); });

process.env.WORLD_CLONE = repo;
process.env.WORLD_STORE_DB = NO_WORLD_DB;
process.env.WORLD_DYNAMIC_DB = join(scratch, "dynamic.db");
process.env.WORLD_POSITIONS = "1";
process.env.WORLD_MOVEMENT_V2 = "1";
delete process.env.WORLD_APEX;
delete process.env.WORLD_EMISSIONS;

let world, movement, createVoices;
const realNow = Date.now;
before(async () => {
  fixtureWorldDb(join(scratch, "world.db"), { sha: mainShaOf(repo), departures: DEPARTURES });
  world = await import("../src/world.mjs");
  movement = await import("../src/world-movement.mjs");
  ({ createVoices } = await import("../src/voices.mjs"));
  process.env.WORLD_PRESENCE = "1";
});
after(() => { Date.now = realNow; delete process.env.WORLD_PRESENCE; delete process.env.WORLD_MOVEMENT_V2; });

// THE CLOCK IS CONTROLLED (NODE-TEST § clocks): the line sails at 06:00Z daily, so these instants are a minute into the sailing, twenty seconds apart
// (about 185 m of hull each step, three earshots) and the last is forty seconds after the grid was built: inside the projection's 60 s. Restored in
// `after`; every read of "now" in the office goes through Date.now.
const day = new Date(realNow());
const AT = (h, m, s = 0) => Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, m, s);
const T0 = AT(6, 1, 0), T1 = AT(6, 1, 20), T2 = AT(6, 1, 40);
const setNow = (t) => { Date.now = () => t; };
const worldState = () => JSON.parse(readFileSync(join(repo, "WORLD", "world-state.json"), "utf8"));
const hullAt = (t) => movement.vesselPositionAt(worldState(), t, { repo });
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test("SETUP: the cached grid is built at one instant, and the hull is more than an earshot away twenty seconds later with nothing else changed", async () => {
  setNow(T0);
  const hull0 = await hullAt(T0);
  assert.ok(hull0, "the fixture's timetable answers where she is");
  const first = await world.projectedNearby(hull0);
  assert.deepEqual(first, ["marigold", "rowan"], "built at the hull: both riders, and not the resident ashore");
  setNow(T1);
  const hull1 = await hullAt(T1);
  assert.ok(apart(hull0, hull1) > 60 * 3, `the hull moved well past earshot (${Math.round(apart(hull0, hull1))} m): the setup can tell the old position from the new`);
  assert.ok(hull1.moving, "and she is under way");
});

test("THE DEFECT: with the grid already built, a query at the hull's NEW position still lists both riders; the ashore resident stays out", async () => {
  setNow(T1);
  const hull1 = await hullAt(T1);
  const listed = await world.projectedNearby(hull1);
  assert.deepEqual(listed, ["marigold", "rowan"], "the riders are carried: at the hull now, not where it was when the grid was built");
  setNow(T2);
  const hull2 = await hullAt(T2);
  assert.deepEqual(await world.projectedNearby(hull2), ["marigold", "rowan"], "and at any later moment of the run");
});

test("THE SAY RECEIPT: a say from aboard, on the Office's own cached presence hook, lists the other rider and not the speaker, the ashore resident or anyone out of earshot", async () => {
  setNow(T2);
  const at = async (handle) => {
    if (handle === "far-walker") return { placed: true, x: ASHORE.x, y: ASHORE.y, moving: false };
    const hull = await hullAt(T2);
    return { placed: true, x: hull.x, y: hull.y, aboard: true, moving: true };
  };
  const voices = createVoices({
    standpoint: at,
    place: async () => "aboard the Post Office",
    nearby: world.projectedNearby,                       // the Office-owned hook, over its cached grid
    logPath: join(scratch, "voices-1269.jsonl"),
    now: () => T2,
  });
  const aboard = await voices.say("marigold", "does anyone else hear the engine?", {});
  assert.equal(aboard.spoke, true);
  assert.deepEqual(aboard.listeners, ["rowan"], "the fellow rider within earshot, never the speaker, never the resident 500 m off her line");
  // the ordinary control: from ashore, nobody is within earshot of the speaker
  const ashore = await voices.say("far-walker", "is the boat in?", {});
  assert.deepEqual(ashore.listeners, [], "outside earshot is still outside earshot");
});
