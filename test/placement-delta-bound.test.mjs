// placement-delta-bound.test.mjs — ONE RECORDED WALK, AND WHAT IT COSTS THE NEXT PLACEMENT (POS-2158).
//
// The falsifier the brief names, in a file that runs on the unchanged train AND on the candidate: it imports only what the
// office held before POS-2158 (createPositionProjection, createPlacement, everyonePlaced, the clone's engine), and passes
// the candidate's extra arguments (`base`, `epoch`, `changed`) where the train's placement ignores them.
//
//   PARITY   after every recorded walk, the kept placement's rows are deep-equal to `everyonePlaced` over the governing
//            records at that instant: the whole answer, its order, places and the on-the-road fields. Green on both.
//   BOUND    the rows that placement hands to `everyonePlaced` after one recorded walk are at most the walker and those
//            already on the road at the read before. Red on the train (each walk moves the epoch, and the epoch is in
//            the key, so all 400 are placed again), green on the candidate.
//
// Run: node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/placement-delta-bound.test.mjs
// Every name is invented (test/helpers/placement-town.mjs); nothing is read from a resident's record.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { everyonePlaced } from "../src/positions.mjs";
import { createPlacement, createPositionProjection, recordOfMovement } from "../src/position-projection.mjs";
import { WORLD_CLONE } from "../src/world-store.mjs";
import { engineModules, foundingActs, inventTown, movementOf, mulberry32, T0 } from "./helpers/placement-town.mjs";

const SEED = Number(process.env.PLACEMENT_DELTA_SEED ?? 2158);

test("BOUND: after one recorded walk the next placement re-places only the walker and those already on the road, and answers the whole placement's rows", async (t) => {
  if (!existsSync(join(WORLD_CLONE, "tools", "where-is.mjs"))) return t.skip("no world clone with the engine's where-is");
  delete process.env.WORLD_PLACEMENT_DELTA;   // the candidate's seam, on; the train has none
  const town = inventTown(444, SEED);
  const { walk, where } = await engineModules();
  const rnd = mulberry32(SEED);
  const clock = { ms: T0 + 24 * 3600_000 };   // a day on: every founding walk has arrived
  const store = foundingActs(town, walk);
  const governing = new Map(store.map((a) => [a.rec.handle, a.rec]));
  const projection = createPositionProjection({
    rebuild: async () => ({ departures: store.map((a) => a.rec), disclosed: [], eras: ["store"] }),
    now: () => clock.ms, maxAgeMs: Infinity,   // the 60 s backstop rebuilds whole on both: this counts what a WALK costs
  });
  const placement = createPlacement();
  let handed = 0;
  // world.mjs § placedAt, as each side has it: the train keys by the epoch alone, the candidate also names the base and who moved
  const placedAt = (epoch) => (args) => placement.rows({
    key: `presence|${epoch}|invented`, base: "presence|invented", epoch,
    changed: (from) => (typeof projection.changedSince === "function" ? projection.changedSince(from, epoch) : null),
    at: args.at,
    place: (only, at) => { const rows = everyonePlaced({ ...args, at, only }); handed += rows.length; return rows; },
  });
  const read = async () => {
    const snap = await projection.snapshot();
    return placedAt(snap.epoch)({ world: town.world, departures: snap.departures, at: walk.fractionalCrossing(clock.ms), where });
  };
  const truth = () => everyonePlaced({ world: town.world, departures: [...governing.values()], at: walk.fractionalCrossing(clock.ms), where });

  const placedN = truth().length;
  assert.equal(placedN, 400, "the town the read places: everyone with ground or a walk");
  let last = await read();
  assert.deepEqual(last, truth(), "the first read is the whole placement");

  const WALKS = 30;
  const cost = [], allowed = [];
  for (let i = 0; i < WALKS; i++) {
    clock.ms += 3000;
    const rows = truth();
    const who = rows[Math.floor(rnd() * rows.length)];
    if (!governing.has(who.handle)) { i -= 1; continue; }   // a first record is a whole change on both sides: not what this counts
    const rec = recordOfMovement(movementOf(walk, who.handle, { x: who.x, y: who.y }, { x: Math.round((who.x + 1 + rnd()) * 10) / 10, y: who.y }, clock.ms));
    store.push({ id: 5000 + i, rec });
    governing.set(who.handle, rec);
    projection.record(rec, { actId: 5000 + i });
    const mayMove = new Set([who.handle, ...last.filter((r) => r.moving).map((r) => r.handle)]);
    const before = handed;
    last = await read();
    assert.deepEqual(last, truth(), `walk ${i} (seed ${SEED}): the kept placement is not the whole placement`);
    cost.push(handed - before);
    allowed.push(mayMove.size);
  }
  t.diagnostic(`placed ${placedN}; ${WALKS} walks; rows re-placed per walk: ${cost.join(" ")}`);
  t.diagnostic(`the walker and those already on the road, per walk: ${allowed.join(" ")}`);
  const over = cost.map((n, i) => [i, n, allowed[i]]).filter(([, n, a]) => n > a);
  assert.deepEqual(over, [], `a walk re-placed more than the walker and those already on the road ([walk, re-placed, allowed]; ${placedN} placed)`);
});
