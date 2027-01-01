// placement-delta.test.mjs — a walk re-places the walker, and a say asks the cells (POS-1523, refreshed by POS-2158).
//
// POS-2158 brings POS-1523's reviewed tests to today's office: the rig reads the riders' frames at the instant each question is
// asked (POS-1269, as world.mjs § projectedPresenceRows does now), and WIRED hands the witness stamp the doors' roll (POS-1561:
// a stamp handed none, in a process that never loaded one, is unread by design). The work-count falsifier that runs on the
// unchanged train too is test/placement-delta-bound.test.mjs.
//
// ── WHAT IS ON TRIAL ────────────────────────────────────────────────────────
//
// Darko, 27 September 2026: "let's aim to have essentially everything snapshotted per
// settlement/clearing, and only live compute the delta."
//
// Until this, every recorded walk moved the projection's epoch, the epoch was in the kept
// placement's key and in the hearing grid's, and so the next read on each thread placed the whole
// town again and rebuilt the grid whole. And `presentNear` (a say's witnesses) filtered every
// placed row of the world by distance.
//
// `src/position-projection.mjs` now carries the kept placement and the grid across a walk, placing
// only who moved, and the placement keeps cells that `near` asks. The claim is that NOTHING ANY
// DOOR SAYS CHANGES. So the falsifier is a differential, through the seam
// (`createPlacement({ delta })`, `createGridKeeper({ delta })`; in the office, `WORLD_PLACEMENT_DELTA`):
//
//   OFF     today's path: the whole placement per epoch, the whole grid per epoch, the whole filter.
//   ON      the update. Three threads of it: one that reads at every step, one that reads now and
//           then (so several walks are carried at once), and a real worker thread that only hears
//           the `position` message.
//   TRUTH   nothing kept at all: `everyonePlaced` at the instant, every row filtered. It referees
//           the off path, so "both paths agree" cannot mean "both are wrong the same way".
//
// After every step of a long seeded sequence over an invented town, each thread's kept placement,
// its hearing grid's cells, what the grid hears and what `presentNear` answers from many points and
// radii are deep-equal to OFF's, and OFF's to TRUTH's.
//
// ── THE FLIPS (run after the commit; the reds are in the lane's report) ──────
//
// All in `src/position-projection.mjs`, one at a time:
//
//   1. `createGridKeeper § at`: carry the epoch without updating the grid
//      (`await was.grid.update(…)` → `(was.epoch = epoch, true)`): the placement is updated and
//      the grid is not. DIFFERENTIAL goes red: the grid still holds the walker where they stood.
//   2. `createPositionGrid § update`: leave who moved in their old cell (drop `unplace(handle)`
//      from the loop). DIFFERENTIAL goes red: a walker now on the road is still heard at rest.
//   3. `createPlacement § read`: carry the cells without taking the mover out of theirs (drop the
//      `outOfCell` line). DIFFERENTIAL goes red at `present` or `cells`: a walker in two cells.
//   4. `createPlacement § near`: look only in the point's own cell (`const reach = 0`).
//      DIFFERENTIAL goes red at `present`: a say misses a witness one cell over.
//   5. `createPlacement § read`: carry the placement and place nobody again for the walk (leave
//      `who` out of `again`, keep their old rows). DIFFERENTIAL goes red at `walkers`.
//   6. `createPositionProjection § record`: take a first record for a walk like any other
//      (`const known = true`). DIFFERENTIAL and WHO MOVED go red: the rows are in the old order.
//   7. `createPlacement § before`: carry under an earlier clock (`return found ?? null`). JITTER goes
//      red on an ANSWER: a resident on the road at the instant asked is answered at rest.
//   8. `createPositionGrid § update`: update under an earlier clock (drop the `atMs >= high` line).
//      JITTER goes red on what the grid holds and hears.
//   9. `createPositionProjection § record`: cut the change log at its cap and still answer a reader
//      further behind (`moved.shift()` without moving `wholeAt`). JITTER goes red on an ANSWER: the
//      resident who walked before the burst is answered where they stood.
//  10. `src/world.mjs § projectedPresenceRows`: read the projection's epoch a second time
//      (`const epoch = positionProjection.epoch`). THE GAP goes red. The same line in
//      `test/helpers/placement-delta-rig.mjs § hearingGrid` turns CONCURRENT red.
//
// Run: node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test --test-concurrency=1 test/placement-delta.test.mjs
// A red prints its seed and step; `PLACEMENT_DELTA_SEED` and `PLACEMENT_DELTA_STEPS` run it again.

import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Worker } from "node:worker_threads";

import { WORLD_CLONE } from "../src/world-store.mjs";
import { VESSEL_HANDLE } from "../src/dynamic-entities.mjs";
import { presentNear } from "../src/dynamic-presence.mjs";
import { everyonePlaced } from "../src/positions.mjs";
import { createGridKeeper, createPlacement, createPositionProjection, placementDelta, recordOfMovement } from "../src/position-projection.mjs";
import {
  answersOf, comparable, createRig, engineModules, foundingActs, inventedPoint, inventTown, movementOf, mulberry32, T0, truthOf,
} from "./helpers/placement-delta-rig.mjs";

const FLAGS = ["WORLD_PRESENCE", "WORLD_POSITIONS", "WORLD_PLACEMENT_DELTA", "WORLD_MOVEMENT_V2", "WORLD2_PG", "WORLD2_PG_URL"];
const was = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
before(() => { process.env.WORLD_PRESENCE = "1"; delete process.env.WORLD_PLACEMENT_DELTA; });
after(() => { for (const k of FLAGS) if (was[k] == null) delete process.env[k]; else process.env[k] = was[k]; });

const haveClone = existsSync(join(WORLD_CLONE, "WORLD", "walk-ledger.md"));
const needsClone = (t) => (haveClone ? false : (t.skip(`needs the world clone at ${WORLD_CLONE}`), true));

const SEED = Number(process.env.PLACEMENT_DELTA_SEED ?? 20261211);
const STEPS = Number(process.env.PLACEMENT_DELTA_STEPS ?? 320);
const HULL = { x: 191.9, y: -64 };   // where the invented boat lies: a cell's edge

/** The first leaf where two answers part, so a red says where to look and does not print the town. */
function firstDifference(a, b, path = "") {
  if (isDeepStrictEqual(a, b)) return null;
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const d = firstDifference(a[k], b[k], `${path}/${k}`);
      if (d) return d;
    }
  }
  const say = (v) => { const s = JSON.stringify(v) ?? String(v); return s.length > 260 ? `${s.slice(0, 260)}…` : s; };
  return `${path || "/"}: ${say(a)} ≠ ${say(b)}`;
}
const same = (got, want, what) => assert.ok(isDeepStrictEqual(got, want), `${what}: ${firstDifference(got, want)}`);

/**
 * WHERE TWO RUNS OF THE OFFICE'S DOORS PART, SAYING NOTHING A DOOR SAID. The doors read the world
 * clone's own fold, so their answers hold real handles and places, and a red must print none of them:
 * no value, and no key from inside an answer either. It names the read (this test's own label), the
 * door (this test's own name for it) and how many leaves differ beneath.
 */
function differsInKind(got, want) {
  const leaves = (a, b) => {
    if (isDeepStrictEqual(a, b)) return 0;
    if (a && b && typeof a === "object" && typeof b === "object") {
      let n = 0;
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) n += leaves(a[k], b[k]);
      return n;
    }
    return 1;
  };
  const out = [];
  if (got.length !== want.length) out.push(`${got.length} reads against ${want.length}`);
  got.forEach((read, i) => {
    for (const door of Object.keys(read)) {
      if (door === "label") continue;
      const n = leaves(read[door], want[i]?.[door]);
      if (n) out.push(`${door} at "${read.label}": ${n} ${n === 1 ? "leaf differs" : "leaves differ"}`);
    }
  });
  return out.join("; ") || "nothing a door answered";
}

test("the seam: the delta is on unless WORLD_PLACEMENT_DELTA=0, read per call", () => {
  delete process.env.WORLD_PLACEMENT_DELTA;
  assert.equal(placementDelta(), true);
  process.env.WORLD_PLACEMENT_DELTA = "0";
  assert.equal(placementDelta(), false, "the switch did not turn it off");
  process.env.WORLD_PLACEMENT_DELTA = "1";
  assert.equal(placementDelta(), true);
  delete process.env.WORLD_PLACEMENT_DELTA;
});

test("WHO MOVED: the projection names the walkers between two epochs, and nothing when anything else changed", async () => {
  const store = [{ id: 1, rec: { handle: "inv-a", iso: "1" } }, { id: 2, rec: { handle: "inv-b", iso: "1" } }];
  let ms = 0;
  const p = createPositionProjection({ rebuild: async () => ({ departures: store.map((s) => s.rec), disclosed: [], eras: ["store"] }), now: () => ms });
  await p.departures();
  const e0 = p.epoch;
  assert.deepEqual(p.changedSince(e0), new Set(), "nothing has moved since the build");
  p.record({ handle: "inv-a", iso: "2" });
  p.record({ handle: "inv-b", iso: "2" });
  p.record({ handle: "inv-a", iso: "3" });
  assert.deepEqual(p.changedSince(e0), new Set(["inv-a", "inv-b"]), "two residents walked, one of them twice");
  assert.deepEqual(p.changedSince(e0 + 1), new Set(["inv-b", "inv-a"]));
  assert.deepEqual(p.changedSince(e0, e0 + 1), new Set(["inv-a"]), "a reader that stands at an older epoch is told only what came before it");
  assert.equal(p.changedSince(e0 - 1), null, "before the rebuild: everyone");
  assert.equal(p.changedSince(e0, p.epoch + 1), null, "an epoch that has not happened");

  // A FIRST record moves its handle from the ground or the roll up among the walkers: the order changes, so everyone.
  const e1 = p.epoch;
  p.record({ handle: "inv-new", iso: "4" });
  assert.equal(p.changedSince(e1), null, "a first record is a whole change");
  assert.deepEqual(p.changedSince(p.epoch), new Set());

  // The 60 s backstop, a store reload: a rebuild, so everyone.
  const e2 = p.epoch;
  p.record({ handle: "inv-a", iso: "5" });
  assert.deepEqual(p.changedSince(e2), new Set(["inv-a"]));
  ms += 61_000;
  await p.departures();
  assert.equal(p.changedSince(e2), null, "the backstop rebuilt the projection whole");
  const e3 = p.epoch;
  p.invalidate();
  assert.equal(p.changedSince(e3), null, "an invalidate is a whole change");

  // Further behind than it remembers: everyone.
  await p.departures();
  const e4 = p.epoch;
  for (let i = 0; i < 600; i++) p.record({ handle: i % 2 ? "inv-a" : "inv-b", iso: String(10 + i) });
  assert.equal(p.changedSince(e4), null, "600 walks behind is further than the projection remembers");
  assert.deepEqual(p.changedSince(p.epoch - 3), new Set(["inv-a", "inv-b"]));
});

// ── the differential ─────────────────────────────────────────────────────────

test("DIFFERENTIAL: after every step of a long sequence, the update answers what the whole rebuild and the whole filter answer", async (t) => {
  if (needsClone(t)) return;
  const N = 240;
  const town = inventTown(N, SEED);
  const mods = await engineModules();
  const { walk, where } = mods;
  const rnd = mulberry32(SEED ^ 0x5eed);
  const clock = { ms: T0 };
  const store = foundingActs(town, walk);
  const state = { world: town.world, riders: new Set(), hullAt: () => HULL };
  const rigOf = (delta) => createRig({ town, store, clock, state, delta, mods });
  const off = rigOf(false), on = rigOf(true), lazy = rigOf(true);

  const worker = new Worker(new URL("./helpers/placement-delta-worker.mjs", import.meta.url), { workerData: { n: N, seed: SEED, delta: true, hull: HULL } });
  const waiting = new Map();
  let ready;
  const isReady = new Promise((resolve) => { ready = resolve; });
  worker.on("message", (m) => { if (m.ready) return ready(); waiting.get(m.n)?.(m); waiting.delete(m.n); });
  worker.on("error", (e) => { for (const w of waiting.values()) w({ error: String(e?.stack ?? e) }); });
  await isReady;
  const askWorker = (n, atMs, probes) => new Promise((resolve) => { waiting.set(n, resolve); worker.postMessage({ kind: "read", n, atMs, probes }); });

  // What the record says now, kept by the test for choosing who walks and from where.
  const governing = new Map(store.map((a) => [a.rec.handle, a.rec]));
  let nextId = 5000;
  const rowsNow = () => everyonePlaced({ world: state.world, departures: [...governing.values()], at: walk.fractionalCrossing(clock.ms), where, roll: town.roll });
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const kinds = {};
  const count = (k) => { kinds[k] = (kinds[k] ?? 0) + 1; };

  /** The walk door: the act into the record, the record into this thread's projections, the announcement to the worker. */
  const walkOf = (actor, toward, opts = {}) => {
    const here = rowsNow().find((r) => r.handle === actor) ?? { x: 0, y: 0 };
    const m = movementOf(walk, actor, opts.from ?? { x: here.x, y: here.y }, toward, clock.ms, opts);
    const rec = recordOfMovement(m);
    const id = nextId++;
    store.push({ id, rec });
    governing.set(actor, rec);
    for (const rig of [off, on, lazy]) rig.projection.record(rec, { actId: id });
    worker.postMessage({ kind: "position", record: rec, actId: id });
  };
  const awayFrom = (p, metres) => {
    const a = rnd() * 2 * Math.PI;
    return { x: Math.round((p.x + Math.cos(a) * metres) * 10) / 10, y: Math.round((p.y + Math.sin(a) * metres) * 10) / 10 };
  };
  const walked = () => [...governing.keys()].filter((h) => h !== VESSEL_HANDLE);
  const neverWalked = () => [...town.grounded, ...town.roll].filter((h) => !governing.has(h));

  const steps = {
    walk() { const who = pick(walked()); walkOf(who, inventedPoint(rnd, town.span)); },
    hop() { const who = pick(walked()); const here = rowsNow().find((r) => r.handle === who); walkOf(who, awayFrom(here, 0.4 + rnd() * 5)); },
    first() { const fresh = neverWalked(); if (fresh.length) walkOf(pick(fresh), inventedPoint(rnd, town.span)); },
    redirect() {
      const road = rowsNow().filter((r) => r.moving && r.handle !== VESSEL_HANDLE);
      if (road.length) walkOf(pick(road).handle, inventedPoint(rnd, town.span));
    },
    boxed() { const who = pick(walked()); walkOf(who, inventedPoint(rnd, town.span), { within: { w: 20 + Math.floor(rnd() * 60), h: 12 + Math.floor(rnd() * 40) }, toMark: `inv/stop-${nextId}` }); },
    paced() { const who = pick(walked()); walkOf(who, inventedPoint(rnd, town.span), { pace: 40 + Math.floor(rnd() * 400) }); },
    two() { const [a, b] = [pick(walked()), pick(walked())]; walkOf(a, inventedPoint(rnd, town.span)); walkOf(b, awayFrom(rowsNow().find((r) => r.handle === b), 3)); },
    twice() { const who = pick(walked()); walkOf(who, inventedPoint(rnd, town.span)); walkOf(who, inventedPoint(rnd, town.span)); },
    stop() { const who = pick(walked()); const here = rowsNow().find((r) => r.handle === who); walkOf(who, { x: here.x, y: here.y }); },
    // an ENTER: the resident is set down where the boat lies (a landing, world.mjs § setDown) and rides from now on
    enter() {
      const who = pick(walked().filter((h) => !state.riders.has(h)));
      walkOf(who, { ...HULL }, { from: { ...HULL }, landed: { via: "inv/the-boat", why: "boarded" } });
      state.riders = new Set([...state.riders, who]);
      worker.postMessage({ kind: "riders", riders: [...state.riders] });
    },
    // an EXIT: set down ashore, and no longer carried
    exit() {
      if (!state.riders.size) return;
      const who = pick([...state.riders]);
      const ashore = inventedPoint(rnd, town.span);
      state.riders = new Set([...state.riders].filter((h) => h !== who));
      worker.postMessage({ kind: "riders", riders: [...state.riders] });
      walkOf(who, ashore, { from: ashore, landed: { via: "inv/the-quay", why: "came ashore" } });
    },
    sails() { walkOf(VESSEL_HANDLE, inventedPoint(rnd, town.span), { pace: 30 }); },
    // a writer no thread heard: the act is in the record, and only the departure head says so
    foreign() {
      const who = pick(walked());
      const here = rowsNow().find((r) => r.handle === who);
      const rec = recordOfMovement(movementOf(walk, who, { x: here.x, y: here.y }, inventedPoint(rnd, town.span), clock.ms));
      const id = nextId++;
      store.push({ id, rec });
      governing.set(who, rec);
      worker.postMessage({ kind: "store", id, rec });
    },
    reload() { for (const rig of [off, on, lazy]) rig.projection.invalidate(); worker.postMessage({ kind: "invalidate" }); },
    // a SETTLEMENT: a new fold, one parcel somewhere else
    settles() {
      const parcels = state.world.parcels.slice();
      const i = Math.floor(rnd() * parcels.length);
      parcels[i] = { ...parcels[i], at: inventedPoint(rnd, town.span) };
      state.world = { ...state.world, parcels };
      worker.postMessage({ kind: "fold", parcels });
    },
    quiet() {},
  };
  const WEIGHTS = { walk: 22, hop: 16, first: 5, redirect: 10, boxed: 7, paced: 5, two: 8, twice: 3, stop: 4, enter: 3, exit: 3, sails: 2, foreign: 2, reload: 1, settles: 1, quiet: 8 };
  const bag = Object.entries(WEIGHTS).flatMap(([k, w]) => Array(w).fill(k));
  const tick = () => {
    const r = rnd();
    if (r < 0.10) return 0;                               // the same tick as the last read
    if (r < 0.72) return 500 + Math.floor(rnd() * 9000);  // seconds
    if (r < 0.90) return 15_000 + Math.floor(rnd() * 30_000);
    if (r < 0.97) return 61_000 + Math.floor(rnd() * 120_000);   // past the projection's 60 s backstop
    return 20 * 60_000 + Math.floor(rnd() * 20 * 60_000);        // long enough for most walks to arrive
  };
  const RADII = [0, 5, 32, 64, 64.5, 128, 200, 640, 2000];
  const probesNow = () => {
    const rows = rowsNow();
    const someone = () => { const r = pick(rows); return { handle: r.handle, point: { x: r.x, y: r.y } }; };
    const hidden = new Set(rows.filter(() => rnd() < 0.08).map((r) => r.handle));
    const a = someone(), b = someone(), c = someone();
    return [
      { point: { x: 0, y: 0 }, radiusM: 64, fold: false },                       // the Origin, a cell's corner, as a witness stamp asks
      { point: { x: 0, y: 0 }, radiusM: 500, fold: true },                       // presence's own radius, as the doors ask
      { point: { x: 64, y: 64 }, radiusM: 64, fold: true },                      // a corner, a radius of exactly one cell
      { point: { x: -64, y: 128 }, radiusM: 1, fold: true },
      { point: { x: 63.9, y: -0.1 }, radiusM: 100, fold: true, limit: 3, exclude: [a.handle] },
      { point: { ...HULL }, radiusM: 30, fold: true },                           // where the riders are carried
      { point: { x: 10, y: -10 }, radiusM: 1e6, fold: true, limit: Infinity },   // wider than the town
      { point: a.point, radiusM: pick(RADII), fold: false, exclude: [a.handle] },                        // the witness stamp's own shape
      { point: b.point, radiusM: pick(RADII), fold: true, exclude: [b.handle], hide: hidden, limit: pick([1, 10, Infinity]) },
      { point: { x: c.point.x + 64, y: c.point.y }, radiusM: 64, fold: true },   // a resident at exactly one cell's distance
      { point: inventedPoint(rnd, town.span), radiusM: pick(RADII), fold: true, hide: hidden },
    ];
  };

  let heardRows = 0, presentRows = 0, onRoad = 0, workerReads = 0, lazyReads = 0;
  try {
    for (let step = 0; step < STEPS; step++) {
      clock.ms += tick();
      const kind = step === 0 ? "quiet" : pick(bag);
      steps[kind]();
      count(kind);
      const at = `seed ${SEED}, step ${step} (${kind}) at ${new Date(clock.ms).toISOString()}`;
      const probes = probesNow();
      const ask = { town, state, mods, atMs: clock.ms, probes };

      const want = comparable(await answersOf(off, ask));
      const truth = comparable(await truthOf({ ...ask, store, framesAt: off.framesAt }));
      // TRUTH referees OFF: the kept placement, what the grid hears, presentNear and the framed rows
      same({ walkers: want.walkers, heard: want.heard, framed: want.framed, present: want.present },
        { walkers: truth.walkers, heard: truth.heard, framed: truth.framed, present: truth.present },
        `${at}: the OFF path disagrees with placing everyone at the instant`);

      const { cells: _offCells, ...wantShared } = want;
      const got = comparable(await answersOf(on, ask));
      const { cells: onCells, ...gotShared } = got;
      same(gotShared, wantShared, `${at}: the update disagrees with the whole rebuild`);

      // THE PLACEMENT'S OWN CELLS: what a placement made whole at this instant, asked the same questions, holds.
      const fresh = rigOf(true);
      const freshCells = comparable(await answersOf(fresh, ask)).cells;
      same(onCells, freshCells, `${at}: the cells carried across walks are not the cells of a placement made whole`);
      assert.ok(onCells.witness && onCells.doors, `${at}: the update's placement was never asked its cells`);
      assert.equal(_offCells.witness, null, `${at}: the OFF path kept cells — it is not the whole filter`);

      // A THREAD THAT DID NOT READ AT THE LAST STEP is held to everything but `grid_built`. A grid
      // held across steps keeps a walker among the drifting until it is next asked, on either path
      // (createPositionGrid § near settles them; that is how it was before POS-1523 too), so how the
      // grid stands BEFORE it is asked depends on when its thread last asked. Once asked
      // (`grid_asked`) it stands the same on every thread, and that is held.
      const { grid_built: _gb, ...wantLater } = wantShared;
      if (rnd() < 0.3 || step === STEPS - 1) {
        lazyReads += 1;
        const { cells: _c, grid_built: _lb, ...lazyShared } = comparable(await answersOf(lazy, ask));
        same(lazyShared, wantLater, `${at}: a thread that reads now and then disagrees with the whole rebuild`);
      }
      if (rnd() < 0.45 || step === STEPS - 1) {
        workerReads += 1;
        const reply = await askWorker(step, clock.ms, probes);
        assert.ok(!reply.error, `${at}: the worker thread threw: ${reply.error}`);
        const { cells: _w, grid_built: _wb, ...workerShared } = reply.answers;
        same(workerShared, wantLater, `${at}: the thread that heard the position message disagrees with the thread that made the walk`);
        if (step === STEPS - 1) t.diagnostic(`worker thread: ${JSON.stringify(reply.tally)} grid ${JSON.stringify(reply.grid)}`);
        if (step === STEPS - 1) assert.ok(reply.tally.carried > 10 && reply.grid.updated > 10, `the worker thread carried almost nothing: ${JSON.stringify(reply.tally)} ${JSON.stringify(reply.grid)}`);
      }

      heardRows += want.heard.reduce((n, h) => n + h.length, 0);
      presentRows += want.present.reduce((n, p) => n + (p?.count ?? 0), 0);
      onRoad += want.walkers.filter((r) => r.moving).length;
    }
  } finally {
    await worker.terminate();
  }

  // The sequence did what its title says, or the equality above is about nothing.
  const need = ["walk", "hop", "first", "redirect", "boxed", "two", "twice", "enter", "exit", "foreign", "reload", "settles"];
  assert.deepEqual(need.filter((k) => !kinds[k]), [], `the sequence never took these steps: ${JSON.stringify(kinds)}`);
  assert.ok(heardRows > 2000 && presentRows > 2000, `the probes found almost nobody (heard ${heardRows}, present ${presentRows})`);
  assert.ok(onRoad > STEPS, `almost nobody was on the road (${onRoad} over ${STEPS} steps)`);
  assert.ok(workerReads > 20 && lazyReads > 20, "the other threads were barely read");
  const onTally = on.placement.tally(), lazyTally = lazy.placement.tally(), offTally = off.placement.tally();
  t.diagnostic(`steps ${JSON.stringify(kinds)}`);
  t.diagnostic(`OFF ${JSON.stringify(offTally)} grid ${JSON.stringify(off.keeper.census())}`);
  t.diagnostic(`ON ${JSON.stringify(onTally)} grid ${JSON.stringify(on.keeper.census())}`);
  t.diagnostic(`ON, reading now and then: ${JSON.stringify(lazyTally)} grid ${JSON.stringify(lazy.keeper.census())}`);
  assert.equal(offTally.carried, 0, "the OFF path carried a placement: it is not today's path");
  assert.equal(off.keeper.census().updated, 0, "the OFF path updated a grid: it is not today's path");
  assert.equal(offTally.asked, 0, "the OFF path asked the cells: it is not the whole filter");
  assert.ok(onTally.carried > STEPS / 2, `the update carried few placements (${onTally.carried}): the differential mostly compared two whole rebuilds`);
  assert.ok(on.keeper.census().updated > STEPS / 5, `the grid was updated in place only ${on.keeper.census().updated} times`);
  assert.ok(onTally.wholes > 20, "the update never placed everyone: the rebuilds that must stay whole were not exercised");
  assert.ok(lazyTally.carried > 10, "the thread that reads now and then never carried several walks at once");
});

// ── what it saves, counted ───────────────────────────────────────────────────

test("COUNTED: at 400 placed, a walk re-places the walker and those on the road, and a say examines the cells it can reach", async (t) => {
  if (needsClone(t)) return;
  const N = 444;   // six in ten on ground, three in ten by a walk: 400 placed for a presence read; the rest are the roll, which presence is not handed here
  const town = inventTown(N, SEED + 7);
  const mods = await engineModules();
  const { walk, where, engine } = mods;
  const rnd = mulberry32(SEED + 7);
  // a day on: every founding walk has arrived, so nobody is on the road but those this test sends
  const clock = { ms: T0 + 24 * 3600_000 };
  const store = foundingActs(town, walk);
  const state = { world: town.world, riders: new Set(), hullAt: () => HULL };
  // The projection's 60 s backstop is held off here (it rebuilds whole, on both paths, and is counted
  // in the differential): this counts what a WALK costs.
  const off = createRig({ town, store, clock, state, delta: false, mods, maxAgeMs: Infinity });
  const on = createRig({ town, store, clock, state, delta: true, mods, maxAgeMs: Infinity });
  const governing = new Map(store.map((a) => [a.rec.handle, a.rec]));
  let nextId = 9000;

  /** A say's witness read, as the doors hand presence the fold: `presentNear` at earshot from where the speaker stands. */
  const say = async (rig, speaker) => {
    const snap = await rig.projection.snapshot();
    return presentNear(speaker.point, {
      radiusM: 64, exclude: [speaker.handle], atMs: clock.ms, walk, engine, where, world: state.world, roll: [],
      projected: snap, placed: rig.placedAt("presence", snap.epoch),
    });
  };
  const everyone = () => everyonePlaced({ world: state.world, departures: [...governing.values()], at: walk.fractionalCrossing(clock.ms), where });
  assert.equal(everyone().length, N - town.roll.length, "the town the say reads: everyone with ground or a walk");
  assert.equal(everyone().length, 400, "the title says 400 placed");
  const placedN = everyone().length;

  // warm both: the town is placed once
  const first = everyone()[0];
  await say(off, { handle: first.handle, point: { x: first.x, y: first.y } });
  await say(on, { handle: first.handle, point: { x: first.x, y: first.y } });

  const WALKS = 60;
  const per = { off: { placed: [], handed: [] }, on: { placed: [], handed: [], examined: [] } };
  let witnesses = 0;
  for (let i = 0; i < WALKS; i++) {
    clock.ms += 3000;
    const rows = everyone();
    const who = rows[Math.floor(rnd() * rows.length)];
    if (!governing.has(who.handle)) { i -= 1; continue; }   // a first record is a whole change; counted in the differential, not here
    const toward = { x: Math.round((who.x + 1 + rnd()) * 10) / 10, y: who.y };   // a metre or two: on the road for a few seconds
    const rec = recordOfMovement(movementOf(walk, who.handle, { x: who.x, y: who.y }, toward, clock.ms));
    const id = nextId++;
    store.push({ id, rec });
    governing.set(who.handle, rec);
    for (const rig of [off, on]) rig.projection.record(rec, { actId: id });
    const speaker = { handle: who.handle, point: { x: who.x, y: who.y } };
    const answers = {};
    for (const [name, rig] of [["off", off], ["on", on]]) {
      const before = { ...rig.counts }, tallyBefore = rig.placement.tally();
      answers[name] = await say(rig, speaker);
      per[name].placed.push(rig.counts.placed - before.placed);
      per[name].handed.push(rig.counts.handed - before.handed);
      if (name === "on") per.on.examined.push(rig.placement.tally().examined - tallyBefore.examined);
    }
    assert.deepEqual(answers.on, answers.off, `walk ${i}: the two paths disagree`);
    witnesses += answers.off.count;
  }
  const mean = (xs) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
  const max = (xs) => Math.max(...xs);
  t.diagnostic(`placed residents ${placedN}; ${WALKS} walks, each followed by one say at 64 m; witnesses found ${witnesses}`);
  t.diagnostic(`rows re-placed per walk-then-say: before ${mean(per.off.placed)} (max ${max(per.off.placed)}), after ${mean(per.on.placed)} (max ${max(per.on.placed)})`);
  t.diagnostic(`rows handed to presentNear's filter: before ${mean(per.off.handed)}, after ${mean(per.on.handed)} (max ${max(per.on.handed)})`);
  t.diagnostic(`rows the cells looked at per presentNear: ${mean(per.on.examined)} (max ${max(per.on.examined)})`);
  assert.ok(witnesses > 30, "the says found almost nobody: the count is of an empty room");
  assert.ok(per.off.placed.every((n) => n === placedN), `before: every walk placed all ${placedN} again`);
  assert.ok(per.off.handed.every((n) => n === placedN), `before: the filter read all ${placedN} rows per say`);
  assert.ok(max(per.on.placed) <= 4, `after: a walk re-placed ${max(per.on.placed)} rows — more than the walker and the few still on the road`);
  assert.ok(per.on.placed.every((n) => n >= 1), "after: a walk that re-placed nobody did not re-place the walker");
  assert.ok(max(per.on.examined) < placedN / 4, `after: a say's cells looked at ${max(per.on.examined)} of ${placedN} rows`);
  assert.equal(on.placement.tally().wholes, 1, "after: the town was placed whole once, at the start");
});

// ── the placement alone: the rules that send it back to placing everyone ─────

test("CARRIED OR WHOLE: a placement is carried across a walk only when the walk changed one row and the clock did not run back", () => {
  const town = { a: { x: 0, y: 0, moving: false }, b: { x: 100, y: 0, moving: false }, c: { x: 200, y: 0, moving: false } };
  const asked = [];
  const kept = createPlacement({ delta: () => true });
  const q = (epoch, at, changed, roster = Object.keys(town)) => ({
    key: `t|${epoch}`, base: "t", epoch, at, changed: () => changed,
    place: (only, when) => {
      asked.push(only ? [...only].sort() : null);
      return roster.filter((h) => !only || only.has(h)).map((h) => ({ handle: h, ...town[h], placed_at: town[h].moving ? when : undefined }));
    },
  });
  const rows = (...args) => kept.rows(q(...args)).map((r) => `${r.handle}@${r.x}`);

  assert.deepEqual(rows(1, 10, null), ["a@0", "b@100", "c@200"]);
  assert.deepEqual(asked, [null], "the first answer places everyone");

  town.b = { x: 150, y: 0, moving: false };
  assert.deepEqual(rows(2, 11, new Set(["b"])), ["a@0", "b@150", "c@200"]);
  assert.deepEqual(asked.at(-1), ["b"], "a walk by b places b alone");

  town.c = { x: 250, y: 0, moving: true };
  assert.deepEqual(rows(3, 12, new Set(["c"])), ["a@0", "b@150", "c@250"]);
  town.a = { x: 5, y: 0, moving: false };
  assert.deepEqual(rows(4, 13, new Set(["a"])), ["a@5", "b@150", "c@250"]);
  assert.deepEqual(asked.at(-1), ["a", "c"], "the next walk places its walker and the one still on the road");

  // `changed` cannot say (a rebuild, a first record): everyone
  assert.deepEqual(rows(5, 14, null), ["a@5", "b@150", "c@250"]);
  assert.equal(asked.at(-1), null, "no answer to who moved places everyone");

  // a mover the kept placement does not hold: the roster changed, so everyone
  town.d = { x: 300, y: 0, moving: false };
  assert.deepEqual(kept.rows(q(6, 15, new Set(["d"]), ["a", "b", "c", "d"])).map((r) => r.handle), ["a", "b", "c", "d"]);
  assert.equal(asked.at(-1), null, "a mover who was not in the placement places everyone");

  // c arrives at 16 and is put to rest then; a question asked at an EARLIER instant under a new epoch is not carried
  town.c = { x: 260, y: 0, moving: false };
  kept.rows(q(6, 16, null, ["a", "b", "c", "d"]));
  town.a = { x: 9, y: 0, moving: false };
  kept.rows(q(7, 15.5, new Set(["a"]), ["a", "b", "c", "d"]));
  assert.equal(asked.at(-1), null, "a clock that ran back places everyone");
  kept.rows(q(8, 16, new Set(["a"]), ["a", "b", "c", "d"]));
  assert.deepEqual(asked.at(-1), ["a"], "and at the instant it was put to rest, or later, the walker alone");

  // another base (a new fold, another roster) never borrows this one's rows
  kept.rows({ ...q(9, 17, new Set(["a"]), ["a", "b", "c", "d"]), key: "u|9", base: "u" });
  assert.equal(asked.at(-1), null, "a placement under another base places everyone");
  assert.equal(kept.tally().carried, 4);
});

test("THE GRID, UPDATED OR WHOLE: the held grid is updated for who moved, and built whole when that cannot be known or the clock ran back", async () => {
  const town = { a: { x: 0, y: 0, moving: false }, b: { x: 100, y: 0, moving: false }, c: { x: 200, y: 0, moving: true } };
  let gate = null;   // a question's rows wait here, so an update can land while it waits
  const rowsFor = async (handles) => {
    const asOf = structuredClone(town);
    if (gate) await gate;
    return Object.entries(asOf).filter(([h]) => !handles || handles.includes(h)).map(([handle, r]) => ({ handle, ...r }));
  };
  const keeper = createGridKeeper({ delta: () => true });
  const at = (epoch, atMs, changed, base = "t") => keeper.at({ base, epoch, changed: () => changed, rowsFor, atMs });
  const whereIs = (grid, handle) => Object.entries(grid.dump().cells).filter(([, rows]) => rows.some((r) => r.handle === handle)).map(([cell]) => cell);

  const first = await at(1, 10, null);
  assert.deepEqual([keeper.census().built, keeper.census().updated], [1, 0]);
  assert.deepEqual(whereIs(first, "b"), ["1,0"]);

  town.b = { x: 150, y: 0, moving: false };
  const second = await at(2, 11, new Set(["b"]));
  assert.equal(second, first, "a walk updates the grid it holds");
  assert.deepEqual([keeper.census().built, keeper.census().updated], [1, 1]);
  assert.deepEqual(whereIs(second, "b"), ["2,0"], "the walker is in their new cell, and only there");
  assert.deepEqual(whereIs(second, "a"), ["0,0"]);

  // A QUESTION WAITING WHILE AN UPDATE LANDS. c has arrived when the question is asked; while its rows are
  // on their way c sets off again and the grid is updated. The question answers its own instant and must
  // not put c back at rest in a grid that has moved on.
  town.c = { x: 260, y: 0, moving: false };
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  const question = second.near({ x: 250, y: 0 }, 64, 12);
  gate = null;
  town.c = { x: 300, y: 0, moving: true };
  const third = await at(3, 12, new Set(["c"]));
  assert.equal(third, second);
  release();
  assert.deepEqual((await question).map((r) => `${r.handle}@${r.x}`), ["c@260"], "the question answers the instant it was asked at");
  assert.deepEqual(whereIs(third, "c"), [], "a question asked before the update put the walker back at rest in the updated grid");
  assert.deepEqual(third.dump().drifting, ["c"]);

  // the clock ran back: a row at rest in this grid may have been on the road then, so the grid is built whole
  town.a = { x: 70, y: 0, moving: false };
  const fourth = await at(4, 11.5, new Set(["a"]));
  assert.notEqual(fourth, third, "an earlier instant builds a grid of its own");
  assert.deepEqual(whereIs(fourth, "a"), ["1,0"]);

  // nobody can say who moved (a rebuild, a first record), or the base moved (a new fold, another rider): whole
  assert.notEqual(await at(5, 13, null), fourth, "no answer to who moved builds the grid whole");
  const sixth = await at(6, 14, new Set(["a"]), "another-fold");
  assert.deepEqual([keeper.census().built, keeper.census().updated], [4, 2]);
  assert.equal(await at(6, 15, new Set(["a"]), "another-fold"), sixth, "the same epoch and base is the held grid, untouched");

  // the seam off: every epoch is a grid built whole
  const offKeeper = createGridKeeper({ delta: () => false });
  await offKeeper.at({ base: "t", epoch: 1, changed: () => new Set(), rowsFor, atMs: 20 });
  await offKeeper.at({ base: "t", epoch: 2, changed: () => new Set(["a"]), rowsFor, atMs: 21 });
  assert.deepEqual([offKeeper.census().built, offKeeper.census().updated], [2, 0]);
});

// ── the office's own wiring ──────────────────────────────────────────────────
//
// The differential above wires the placement and the grid the way `world.mjs` does, which proves the
// parts and not the door. This drives the door: the office's own `positionProjection`, its
// `recordMoved` (the one call the walk door makes), and the reads behind `/world/walkers`,
// `/world/present`, a creature's ring, a say's listeners and a say's witness stamp, once with
// WORLD_PLACEMENT_DELTA=0 and once without it, and holds every answer equal.
//
// No store: the projection is born from the world clone's frozen ledger, as the DOOR test in
// position-projection.test.mjs reads it, and the walks recorded on top are by invented residents. A
// red names the read and the door that differ and counts the leaves (`differsInKind`): it prints no
// value and no key from inside an answer, because those answers hold the clone's own residents.

test("WIRED: the office's own doors answer the same with the delta on as off, and with it on the walks were carried", async (t) => {
  if (needsClone(t)) return;
  for (const k of ["WORLD_MOVEMENT_V2", "WORLD2_PG", "WORLD2_PG_URL"]) delete process.env[k];
  const world = await import("../src/world.mjs");
  const { walk } = await engineModules();
  const ROLL = ["inv-porch-sitter"];
  const START = Date.parse("2026-12-01T12:00:00.000Z");

  const spent = {};   // wall milliseconds per door, both runs, for whoever tunes this test
  const run = async (mode) => {
    if (mode == null) delete process.env.WORLD_PLACEMENT_DELTA; else process.env.WORLD_PLACEMENT_DELTA = mode;
    mock.timers.setTime(START);
    process.env.WORLD_POSITIONS = "1";
    world.positionProjection.invalidate();
    const censusBefore = world.placementCensus();
    const out = [];
    const read = async (label) => {
      const timed = async (door, fn) => { const t0 = performance.now(); try { return await fn(); } finally { spent[door] = (spent[door] ?? 0) + performance.now() - t0; } };
      const walkers = await timed("walkers", () => world.worldWalkers(WORLD_CLONE, null, { roll: ROLL }));
      const a = walkers.walkers.find((w) => w.handle === "inv-walker-a");
      const point = a ? { x: a.x, y: a.y } : { x: 6, y: 4 };
      out.push({
        label, walkers,
        present: await timed("present", () => world.worldPresent({ x: point.x, y: point.y, radius_m: 300 }, { roll: ROLL })),
        around: await timed("around", () => world.presentAround(point, 250)),
        listeners: await timed("listeners", () => world.projectedNearby(point)),
        // POS-1561: a stamp handed no roll, in a process that never loaded one, is unread by design; the doors' roll is carried
        witness: await timed("witness", () => world.witnessStampAt("inv-walker-b", point, null, { roll: ROLL })),
      });
    };
    const walkBy = (actor, from, toward, afterMs) => {
      mock.timers.setTime(START + afterMs);
      world.recordMoved(movementOf(walk, actor, from, toward, Date.now()), null);
    };
    await read("at the start");
    walkBy("inv-walker-a", { x: 6, y: 4 }, { x: 140, y: -60 }, 3000);     // a first record: everyone
    await read("a sets off");
    walkBy("inv-walker-a", { x: 7, y: 3.6 }, { x: -90, y: 70 }, 6000);    // a walk begun mid-walk: the walker alone
    await read("a turns");
    walkBy("inv-walker-b", { x: -20, y: 12 }, { x: -21, y: 12 }, 11000);  // b's first record: everyone
    await read("b sets off");
    walkBy("inv-walker-b", { x: -21, y: 12 }, { x: -20.5, y: 12.5 }, 14000);
    await read("b hops");
    walkBy("inv-walker-a", { x: 0, y: 8 }, { x: 0, y: 8 }, 27000);        // a stops where they stand
    await read("a stops");
    const censusAfter = world.placementCensus();
    return {
      out,
      carried: censusAfter.placement.carried - censusBefore.placement.carried,
      asked: censusAfter.placement.asked - censusBefore.placement.asked,
      wholes: censusAfter.placement.wholes - censusBefore.placement.wholes,
      updated: censusAfter.grid.updated - censusBefore.grid.updated,
      built: censusAfter.grid.built - censusBefore.grid.built,
    };
  };

  mock.timers.enable({ apis: ["Date"], now: START });
  try {
    const off = await run("0");
    const on = await run(null);
    t.diagnostic(`OFF carried ${off.carried}, placed whole ${off.wholes}, cells asked ${off.asked}, grid built ${off.built} updated ${off.updated}`);
    t.diagnostic(`ON  carried ${on.carried}, placed whole ${on.wholes}, cells asked ${on.asked}, grid built ${on.built} updated ${on.updated}`);
    t.diagnostic(`ms per door over both runs: ${Object.entries(spent).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}`);
    const first = off.out[0], turned = off.out[2];
    assert.ok(first.walkers.walkers.length > 20, "the walkers door answered almost nobody: the comparison is vacuous");
    assert.ok(first.present?.count > 0 && first.around?.count > 0, "the presence doors answered almost nobody: the comparison is vacuous");
    assert.ok(Array.isArray(first.listeners), "the listeners hook did not answer: the hearing grid was not read");
    assert.equal(turned.witness?.witnesses?.source === "unread", false, "the witness stamp could not see: it did not read presence");
    assert.ok(turned.walkers.walkers.find((w) => w.handle === "inv-walker-a")?.moving, "the walker is not on the road after their walk");
    assert.ok(!isDeepStrictEqual(off.out[1].walkers, turned.walkers), "the second walk changed nothing the walkers door says");
    assert.ok(isDeepStrictEqual(on.out, off.out), `the doors disagree: ${differsInKind(on.out, off.out)}`);
    assert.equal(off.carried, 0, "with WORLD_PLACEMENT_DELTA=0 a placement was carried");
    assert.equal(off.updated, 0, "with WORLD_PLACEMENT_DELTA=0 the grid was updated in place");
    assert.equal(off.asked, 0, "with WORLD_PLACEMENT_DELTA=0 the cells were asked");
    assert.ok(on.carried >= 3, `the office carried ${on.carried} placements across three repeat walks: the door does not reach the update`);
    assert.ok(on.updated >= 3, `the office updated its grid ${on.updated} times across three repeat walks: the door does not reach the update`);
    assert.ok(on.asked > 0, "the office's presence reads never asked the cells");
    assert.ok(on.wholes < off.wholes, `the update placed everyone as often as the rebuild (${on.wholes} against ${off.wholes})`);
  } finally {
    mock.timers.reset();
    delete process.env.WORLD_POSITIONS;
    delete process.env.WORLD_PLACEMENT_DELTA;
    world.positionProjection.invalidate();
  }
});

// ── a rename between two walks (POS-2158) ───────────────────────────────────
//
// A rename moves no epoch, and the walkers door reads the snapshot through the lens at every call (POS-1908). Before the
// delta the next walk placed everyone again under the names the lens gives; a placement carried across that walk would keep
// the old name. `world.mjs § placedAt` puts the departures' names in the base while the lens knows any rename, so the walk
// after a rename places everyone. Flip: drop `${namesOf(args.departures)}` from `rest` there, and this goes red.

test("RENAMED: a walk after a rename answers the resident under the name they hold now, with the delta on as off", async (t) => {
  if (needsClone(t)) return;
  for (const k of ["WORLD_MOVEMENT_V2", "WORLD2_PG", "WORLD2_PG_URL"]) delete process.env[k];
  const world = await import("../src/world.mjs");
  const { adoptLensFrom, __forgetLens } = await import("../src/resident-rename.mjs");
  const { walk } = await engineModules();
  const START = Date.parse("2026-12-01T12:00:00.000Z");
  const run = async (mode) => {
    if (mode == null) delete process.env.WORLD_PLACEMENT_DELTA; else process.env.WORLD_PLACEMENT_DELTA = mode;
    __forgetLens();
    mock.timers.setTime(START);
    process.env.WORLD_POSITIONS = "1";
    world.positionProjection.invalidate();
    const walkBy = (actor, from, toward, afterMs) => { mock.timers.setTime(START + afterMs); world.recordMoved(movementOf(walk, actor, from, toward, Date.now()), null); };
    const names = async () => (await world.worldWalkers(WORLD_CLONE, null, { roll: [] })).walkers.map((w) => w.handle).filter((h) => h.startsWith("inv-"));
    await names();   // the projection is built: an in-step record before that is the next rebuild's to read, and these are invented
    walkBy("inv-walker-a", { x: 6, y: 4 }, { x: 8, y: 4 }, 1000);       // first records: everyone
    walkBy("inv-walker-b", { x: -20, y: 12 }, { x: -20, y: 12 }, 2000);
    const first = await names();
    walkBy("inv-walker-a", { x: 8, y: 4 }, { x: 9, y: 4 }, 4000);       // a repeat walk: carried
    await names();
    const carriedBefore = world.placementCensus().placement.carried;
    adoptLensFrom({ "inv-walker-b": { renamed_to: "inv-walker-bee" } });   // b takes a new name; no record moves
    walkBy("inv-walker-a", { x: 9, y: 4 }, { x: 10, y: 4 }, 7000);      // the walk after the rename
    const renamed = await names();
    return { first, renamed, carriedAcross: world.placementCensus().placement.carried - carriedBefore };
  };
  mock.timers.enable({ apis: ["Date"], now: START });
  try {
    const off = await run("0");
    const on = await run(null);
    assert.deepEqual(off.first.sort(), ["inv-walker-a", "inv-walker-b"], "the two invented walkers stand in the walkers door");
    assert.deepEqual(off.renamed.sort(), ["inv-walker-a", "inv-walker-bee"], "the whole rebuild answers b under the new name");
    assert.deepEqual(on.renamed, off.renamed, "with the delta on, the walk after the rename answered an old name");
    assert.equal(on.carriedAcross, 0, "the walkers placement was carried across a rename");
  } finally {
    mock.timers.reset();
    __forgetLens();
    delete process.env.WORLD_POSITIONS;
    delete process.env.WORLD_PLACEMENT_DELTA;
    world.positionProjection.invalidate();
  }
});

// ── the gap between a snapshot and its epoch ─────────────────────────────────
//
// `world.mjs § projectedPresenceRows` takes the projection's snapshot and then names the hearing
// grid by an epoch. Until the review of b326e6d5 it read that epoch from the projection a second
// time. A walk recorded while the snapshot was on its way back to its awaiter was in the second
// read and not in the snapshot's rows, so the grid was stamped with an epoch its rows were not
// from. Before POS-1523 the next recorded walk threw that grid away; with the delta on, the next
// walk updated only who moved SINCE the stamped epoch, and the walker the stamp had swallowed
// stayed in their old cell until their own next walk or the 60 s backstop.
//
// The interleaving is forced: the office's own `snapshot` is wrapped so that the record lands
// after the snapshot is made and before the read that asked for it goes on. Every answer here is
// a yes or a no about an invented resident; nothing the clone holds is printed.

test("THE GAP: a walk recorded while a listener read's snapshot is on its way back does not stay in the grid", async (t) => {
  if (needsClone(t)) return;
  for (const k of ["WORLD_MOVEMENT_V2", "WORLD2_PG", "WORLD2_PG_URL"]) delete process.env[k];
  const world = await import("../src/world.mjs");
  const { walk } = await engineModules();
  const START = Date.parse("2026-12-02T12:00:00.000Z");
  const A = "inv-gap-a", B = "inv-gap-b";
  const HERE = { x: 6, y: 4 }, FAR = { x: 3000, y: -3000 };
  const snapshotOf = world.positionProjection.snapshot;

  const run = async (mode) => {
    if (mode == null) delete process.env.WORLD_PLACEMENT_DELTA; else process.env.WORLD_PLACEMENT_DELTA = mode;
    mock.timers.setTime(START);
    process.env.WORLD_POSITIONS = "1";
    world.positionProjection.invalidate();
    const setDown = (actor, at, afterMs) => {
      mock.timers.setTime(START + afterMs);
      world.recordMoved(movementOf(walk, actor, at, at, Date.now(), { landed: { via: "inv/somewhere", why: "set down" } }), null);
    };
    const hearsA = async () => (await world.projectedNearby(HERE))?.includes(A) ?? null;
    const census = world.placementCensus().grid;
    const out = {};

    await world.projectedNearby(HERE);            // the projection is born
    setDown(A, HERE, 1000);                       // A's first record: A stands HERE
    setDown(B, { x: -20, y: 12 }, 2000);          // B's first record
    out.at_first = await hearsA();

    // how many snapshots one listener read takes, so the record below lands behind the LAST of them
    let calls = 0;
    world.positionProjection.snapshot = async function () { calls += 1; return snapshotOf.call(this); };
    await world.projectedNearby(HERE);
    const perRead = calls;

    // THE GAP: A is set down far away after the read's snapshot is made and before the read goes on
    mock.timers.setTime(START + 3000);
    calls = 0;
    let landed = 0;
    world.positionProjection.snapshot = async function () {
      const snap = await snapshotOf.call(this);
      calls += 1;
      if (calls === perRead) { landed += 1; world.recordMoved(movementOf(walk, A, FAR, FAR, Date.now(), { landed: { via: "inv/somewhere", why: "set down" } }), null); }
      return snap;
    };
    out.the_read_in_the_gap = await hearsA();     // this read began before the walk: either answer is its own
    world.positionProjection.snapshot = snapshotOf;
    out.the_next_read = await hearsA();
    out.present_next = ((await world.presentAround(HERE, 64))?.residents ?? []).some((r) => r.handle === A);

    setDown(B, { x: -21, y: 12 }, 4000);          // someone else walks: a new epoch
    out.after_another_walk = await hearsA();
    setDown(B, { x: -22, y: 12 }, 9000);
    out.after_a_second_walk = await hearsA();
    mock.timers.setTime(START + 30000);
    out.thirty_seconds_on = await hearsA();
    const after = world.placementCensus().grid;
    return { out, perRead, landed, updated: after.updated - census.updated, built: after.built - census.built };
  };

  mock.timers.enable({ apis: ["Date"], now: START });
  try {
    const off = await run("0");
    const on = await run(null);
    t.diagnostic(`OFF ${JSON.stringify(off)}`);
    t.diagnostic(`ON  ${JSON.stringify(on)}`);
    for (const [name, r] of [["WORLD_PLACEMENT_DELTA=0", off], ["the default", on]]) {
      assert.ok(r.perRead >= 1 && r.landed === 1, `${name}: the walk did not land in the gap (${r.perRead} snapshots a read, landed ${r.landed}): the probe is vacuous`);
      assert.equal(r.out.at_first, true, `${name}: A was not heard where they stood to begin with: the probe is vacuous`);
      assert.equal(r.out.present_next, false, `${name}: presence still has A here after the set-down`);
      assert.equal(r.out.the_next_read, false, `${name}: the read after the gap still hears A, set down 4 km away: the grid was stamped with an epoch its rows are not from`);
      assert.equal(r.out.after_another_walk, false, `${name}: A is still heard here after another resident's walk`);
      assert.equal(r.out.after_a_second_walk, false, `${name}: A is still heard here after two more walks`);
      assert.equal(r.out.thirty_seconds_on, false, `${name}: A is still heard here thirty seconds on`);
    }
    assert.deepEqual(on.out, off.out, "the doors disagree between WORLD_PLACEMENT_DELTA=0 and the default");
    assert.ok(on.updated >= 2 && off.updated === 0, `the default updated its grid ${on.updated} times and =0 ${off.updated}: the gap was not followed by an update in place`);
  } finally {
    world.positionProjection.snapshot = snapshotOf;
    mock.timers.reset();
    delete process.env.WORLD_POSITIONS;
    delete process.env.WORLD_PLACEMENT_DELTA;
    world.positionProjection.invalidate();
  }
});

// ── clocks that run back, readers far behind, a record heard twice ───────────
//
// The DIFFERENTIAL above moves one clock forward and reads at it. The rules that send a reader back
// to placing everyone were held there only as DECISIONS (CARRIED OR WHOLE, THE GRID). This holds
// their ANSWERS, after the reviewer's own probe of b326e6d5:
//
//   a reader whose clock runs BACK, by seconds, a minute or half an hour: a row at rest in what is
//     kept may have been on the road then;
//   a reader MORE THAN 512 CHANGES BEHIND: a resident walks once, then a few others walk more times
//     than the projection remembers, and nobody reads in between;
//   a snapshot HELD from an earlier step and read after a newer one;
//   a record HEARD TWICE (a worker told twice).
//
// ON against OFF, each keeping the placements the office keeps, and again each keeping three, so an
// eviction lands at another time. Odd questions ride along: no radius, a radius below zero, a point
// that is not a number.

test("JITTER: clocks that run back, readers past what the projection remembers, held snapshots and repeats answer as the whole rebuild does", async (t) => {
  if (needsClone(t)) return;
  const N = 160;
  const seed = SEED + 41;
  const town = inventTown(N, seed);
  const mods = await engineModules();
  const { walk, where, engine } = mods;
  const rnd = mulberry32(seed ^ 0x0abc);
  const clock = { ms: T0 };
  const store = foundingActs(town, walk);
  const state = { world: town.world, riders: new Set(), hullAt: () => HULL };
  const rigOf = (delta, placementOpts = {}) => createRig({ town, store, clock, state, delta, mods, placementOpts });
  const rigs = { off: rigOf(false), on: rigOf(true), offThree: rigOf(false, { kept: 3 }), onThree: rigOf(true, { kept: 3 }) };
  const all = Object.values(rigs);

  const governing = new Map(store.map((a) => [a.rec.handle, a.rec]));
  let nextId = 5000;
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const rowsNow = () => everyonePlaced({ world: state.world, departures: [...governing.values()], at: walk.fractionalCrossing(clock.ms), where, roll: town.roll });
  const walkOf = (actor, toward, opts = {}) => {
    const here = rowsNow().find((r) => r.handle === actor) ?? { x: 0, y: 0 };
    const rec = recordOfMovement(movementOf(walk, actor, opts.from ?? { x: here.x, y: here.y }, toward, clock.ms, opts));
    const id = nextId++;
    store.push({ id, rec });
    governing.set(actor, rec);
    for (const rig of all) rig.projection.record(rec, { actId: id });
    return { rec, id };
  };
  const walked = () => [...governing.keys()].filter((h) => h !== VESSEL_HANDLE);
  const neverWalked = () => [...town.grounded, ...town.roll].filter((h) => !governing.has(h));
  const beside = (p, m) => ({ x: Math.round((p.x + (rnd() * 2 - 1) * m) * 10) / 10, y: Math.round((p.y + (rnd() * 2 - 1) * m) * 10) / 10 });

  const kinds = {};
  let bursts = 0;
  const steps = {
    walk() { walkOf(pick(walked()), inventedPoint(rnd, town.span)); },
    hop() { const who = pick(walked()); walkOf(who, beside(rowsNow().find((r) => r.handle === who), 4)); },
    first() { const fresh = neverWalked(); if (fresh.length) walkOf(pick(fresh), inventedPoint(rnd, town.span)); },
    // the same record heard twice
    twice() { const { rec, id } = walkOf(pick(walked()), inventedPoint(rnd, town.span)); for (const rig of all) rig.projection.record(rec, { actId: id }); },
    // ONE resident walks once; then a few OTHERS walk more times than the projection remembers, and nobody reads in between.
    // A reader that was told only what is still remembered would leave the first walker where they stood.
    burst() {
      const names = walked();
      const lone = pick(names);
      const few = [0, 1, 2].map(() => pick(names.filter((h) => h !== lone)));
      walkOf(lone, inventedPoint(rnd, town.span));
      for (let i = 0; i < 530 + Math.floor(rnd() * 40); i++) walkOf(pick(few), inventedPoint(rnd, town.span));
      bursts += 1;
    },
    several() { const few = [pick(walked()), pick(walked())]; for (let i = 0; i < 20; i++) walkOf(pick(few), inventedPoint(rnd, town.span)); },
    enter() { const who = pick(walked().filter((h) => !state.riders.has(h))); walkOf(who, { ...HULL }, { from: { ...HULL }, landed: { via: "inv/the-boat", why: "boarded" } }); state.riders = new Set([...state.riders, who]); },
    exit() {
      if (!state.riders.size) return;
      const who = pick([...state.riders]);
      const ashore = inventedPoint(rnd, town.span);
      state.riders = new Set([...state.riders].filter((h) => h !== who));
      walkOf(who, ashore, { from: ashore, landed: { via: "inv/the-quay", why: "came ashore" } });
    },
    sails() { walkOf(VESSEL_HANDLE, inventedPoint(rnd, town.span), { pace: 30 }); },
    reload() { for (const rig of all) rig.projection.invalidate(); },
    quiet() {},
  };
  const WEIGHTS = { walk: 24, hop: 16, first: 4, twice: 5, burst: 3, several: 6, enter: 3, exit: 3, sails: 2, reload: 1, quiet: 8 };
  const bag = Object.entries(WEIGHTS).flatMap(([k, w]) => Array(w).fill(k));
  // a burst is read within the projection's 60 s, or the backstop would rebuild it and hide what the burst is for
  const tick = (kind) => { const r = rnd(); return r < 0.15 ? 0 : r < 0.75 || kind === "burst" ? 500 + Math.floor(rnd() * 9000) : r < 0.93 ? 15_000 + Math.floor(rnd() * 30_000) : 61_000 + Math.floor(rnd() * 600_000); };
  const RADII = [0, 5, 64, 64.5, 128, 500, 2000];
  const probesNow = () => {
    const rows = rowsNow();
    const a = pick(rows), b = pick(rows);
    const hidden = new Set(rows.filter(() => rnd() < 0.05).map((r) => r.handle));
    return [
      { point: { x: 0, y: 0 }, radiusM: 64, fold: false },
      { point: { x: -64, y: -128 }, radiusM: 64, fold: true },
      { point: { x: a.x, y: a.y }, radiusM: pick(RADII), fold: false, exclude: [a.handle] },
      { point: { x: b.x, y: b.y }, radiusM: pick(RADII), fold: true, exclude: [b.handle], hide: hidden, limit: pick([1, 10, Infinity]) },
      { point: { x: b.x - 64, y: b.y + 64 }, radiusM: 64 * Math.SQRT2, fold: true },   // b at a cell's diagonal, on the radius
      { point: { ...HULL }, radiusM: 30, fold: true },
      { point: { x: -0.05, y: -63.95 }, radiusM: 0.1, fold: true },                     // a hair across two cell edges
      { point: { x: 10, y: -10 }, radiusM: Infinity, fold: true, limit: Infinity },
      { point: { x: 10, y: -10 }, radiusM: -5, fold: true },
      { point: { x: NaN, y: 3 }, radiusM: 100, fold: true },
      { point: { x: null, y: null }, radiusM: 100, fold: true },
      { point: { x: a.x, y: a.y }, radiusM: NaN, fold: false },
    ];
  };

  /** One read with a GIVEN snapshot (this step's, or one held from an earlier step) at a GIVEN instant. */
  const readWith = async (rig, snap, atMs, probes) => {
    const at = walk.fractionalCrossing(atMs);
    const out = { walkers: rig.placedAt("walkers", snap.epoch)({ world: state.world, departures: snap.departures, at, where, roll: town.roll }), present: [] };
    const placed = rig.placedAt("presence", snap.epoch);
    for (const { point, radiusM, limit, exclude, hide, fold } of probes) {
      out.present.push(await presentNear(point, {
        radiusM, ...(limit != null ? { limit } : {}), exclude: exclude ?? [], hide: hide ?? null,
        atMs, walk, engine, where, world: fold ? state.world : null, roll: [], projected: snap, placed,
      }));
    }
    return out;
  };
  const gridRead = async (rig, atMs, probes) => {
    const grid = await rig.hearingGrid(atMs);
    const built = grid.dump();
    const heard = [];
    for (const { point, radiusM } of probes) if (Number.isFinite(radiusM) && Number.isFinite(point.x)) heard.push(await grid.near(point, Math.min(Math.max(radiusM, 0), 700), atMs));
    return { built, heard, asked: grid.dump() };
  };

  let held = null, heldAt = -1, backReads = 0, heldReads = 0, found = 0, readsAfterBurst = 0;
  for (let step = 0; step < 240; step++) {
    const kind = step === 0 ? "quiet" : pick(bag);
    clock.ms += tick(kind);
    steps[kind]();
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    const reads = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < reads; i++) {
      // the first read after a burst is at the clock, so the one thing in question is how far behind the reader is
      const back = !(kind === "burst" && i === 0) && rnd() < 0.45;
      const atMs = clock.ms - (back ? Math.floor(rnd() * pick([2000, 60_000, 1_800_000])) : 0);
      const probes = probesNow();
      const got = {};
      for (const [name, rig] of Object.entries(rigs)) {
        const snap = await rig.projection.snapshot();
        got[name] = { now: await readWith(rig, snap, atMs, probes), grid: await gridRead(rig, atMs, probes) };
        if (held) got[name].held = await readWith(rig, held[name], atMs, probes);
      }
      const at = `seed ${seed}, step ${step} (${kind}), read ${i}${back ? ", clock back" : ""}`;
      same(got.on, got.off, `${at}: the update disagrees with the whole rebuild`);
      same(got.onThree, got.offThree, `${at}: keeping three placements, the update disagrees with the whole rebuild`);
      if (back) backReads += 1;
      if (held) heldReads += 1;
      if (kind === "burst" && i === 0) readsAfterBurst += 1;
      found += got.off.now.present.reduce((n, p) => n + (p?.count ?? 0), 0);
    }
    if (rnd() < 0.25 || step - heldAt > 12) {
      held = {};
      for (const [name, rig] of Object.entries(rigs)) held[name] = await rig.projection.snapshot();
      heldAt = step;
    }
  }
  t.diagnostic(`steps ${JSON.stringify(kinds)}; reads with the clock back ${backReads}, with a held snapshot ${heldReads}, straight after a burst ${readsAfterBurst}; present rows ${found}`);
  t.diagnostic(`OFF ${JSON.stringify(rigs.off.placement.tally())} grid ${JSON.stringify(rigs.off.keeper.census())}`);
  t.diagnostic(`ON ${JSON.stringify(rigs.on.placement.tally())} grid ${JSON.stringify(rigs.on.keeper.census())}`);
  t.diagnostic(`ON keeping three ${JSON.stringify(rigs.onThree.placement.tally())}`);
  assert.deepEqual(["burst", "twice", "first", "reload", "enter", "exit"].filter((k) => !kinds[k]), [], `the sequence never took these steps: ${JSON.stringify(kinds)}`);
  assert.ok(bursts >= 2 && readsAfterBurst >= 2, `only ${bursts} bursts past what the projection remembers were read`);
  assert.ok(backReads > 50 && heldReads > 50 && found > 2000, `the probes were thin (clock back ${backReads}, held ${heldReads}, present rows ${found})`);
  assert.ok(rigs.on.placement.tally().carried > 100 && rigs.on.keeper.census().updated > 30, `the update carried little: ${JSON.stringify(rigs.on.placement.tally())} ${JSON.stringify(rigs.on.keeper.census())}`);
  assert.equal(rigs.off.placement.tally().carried, 0, "the OFF path carried a placement: it is not today's path");
});

// ── readers and walks at once ────────────────────────────────────────────────
//
// Readers of the hearing grid overlapping recorded walks, turn by turn of the event loop, all at one
// instant. A reader may be answered at the epoch it began at or at one that came while it ran; it is
// never answered a town that no epoch held. This is the shape THE GAP is one case of, asked of the
// rig's own wiring (after the reviewer's probe).

test("CONCURRENT: a hearing-grid reader overlapping recorded walks answers one whole epoch's town, never a mix", async (t) => {
  if (needsClone(t)) return;
  const seed = SEED + 43;
  const town = inventTown(60, seed, 150);          // a small span: most of the town is within a probe
  const mods = await engineModules();
  const { walk, where } = mods;
  const rnd = mulberry32(seed);
  const clock = { ms: T0 + 24 * 3600_000 };        // the founding walks have arrived
  const store = foundingActs(town, walk);
  const state = { world: town.world, riders: new Set(), hullAt: () => HULL };
  const rig = createRig({ town, store, clock, state, delta: true, mods, maxAgeMs: Infinity });
  const governing = new Map(store.map((a) => [a.rec.handle, a.rec]));
  let nextId = 9000;
  const townAt = new Map();                        // epoch -> the governing records the town stood at
  await rig.projection.snapshot();
  townAt.set(rig.projection.epoch, [...governing.values()]);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const turns = async (n) => { for (let i = 0; i < n; i++) await null; };
  const truthAt = (departures, atMs, point, radiusM) => everyonePlaced({ world: state.world, departures, at: walk.fractionalCrossing(atMs), where })
    .filter((r) => Math.hypot(r.x - point.x, r.y - point.y) <= radiusM)
    .map((r) => ({ ...r, distance_m: Math.round(Math.hypot(r.x - point.x, r.y - point.y)) }))
    .sort((a, b) => a.distance_m - b.distance_m || (a.handle < b.handle ? -1 : 1));

  let answers = 0, newer = 0, overlapped = 0;
  for (let round = 0; round < 400; round++) {
    clock.ms += 1000 + Math.floor(rnd() * 20_000);
    const atMs = clock.ms;
    const recordOne = () => {
      const who = pick([...governing.keys()]);
      const here = everyonePlaced({ world: state.world, departures: [...governing.values()], at: walk.fractionalCrossing(atMs), where }).find((r) => r.handle === who);
      const rec = recordOfMovement(movementOf(walk, who, { x: here.x, y: here.y }, inventedPoint(rnd, town.span), atMs));
      const id = nextId++;
      store.push({ id, rec });
      governing.set(who, rec);
      rig.projection.record(rec, { actId: id });
      townAt.set(rig.projection.epoch, [...governing.values()]);
    };
    const reader = async (delay, point, radiusM) => {
      await turns(delay);
      const began = rig.projection.epoch;
      const grid = await rig.hearingGrid(atMs);
      const got = await grid.near(point, radiusM, atMs);
      return { got, began, ended: rig.projection.epoch, point, radiusM };
    };
    const writer = async (delay, n) => { await turns(delay); for (let i = 0; i < n; i++) { recordOne(); await turns(Math.floor(rnd() * 3)); } };
    const readers = Array.from({ length: 2 + Math.floor(rnd() * 4) }, () => reader(Math.floor(rnd() * 14), inventedPoint(rnd, town.span), pick([64, 150, 400])));
    const writers = [writer(Math.floor(rnd() * 10), 1 + Math.floor(rnd() * 3)), writer(Math.floor(rnd() * 14), 1 + Math.floor(rnd() * 2))];
    const done = await Promise.all(readers);
    await Promise.all(writers);
    for (const r of done) {
      answers += 1;
      if (r.ended > r.began) overlapped += 1;
      let at = null;
      for (let e = r.began; e <= r.ended && at == null; e++) if (isDeepStrictEqual(r.got, truthAt(townAt.get(e), atMs, r.point, r.radiusM))) at = e;
      if (at != null && at > r.began) newer += 1;
      assert.ok(at != null, `seed ${seed}, round ${round}: a reader that ran from epoch ${r.began} to ${r.ended} answered no single epoch's town: against the epoch it began at, ${firstDifference(r.got, truthAt(townAt.get(r.began), atMs, r.point, r.radiusM))}`);
    }
  }
  t.diagnostic(`answers ${answers}, from readers a walk overlapped ${overlapped}, answered at an epoch newer than the reader began at ${newer}; grid ${JSON.stringify(rig.keeper.census())}`);
  assert.ok(overlapped > 100, `only ${overlapped} readers were overlapped by a walk: nothing ran at once`);
  assert.ok(rig.keeper.census().updated > 100, "the grid was rarely updated in place");
});
