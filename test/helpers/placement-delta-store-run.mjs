// placement-delta-store-run.mjs — one run of test/placement-delta-store.test.mjs's sequence, in a process of its own (POS-2158).
//
// `acts` is append-only (World 2.0: an act is never edited), so the two runs the test compares cannot share a table: each is
// handed a database of its own (WORLD2_PG_URL, made from the suite's floor by the test) and its own process, so no pool,
// projection, placement or holding keeper of one is the other's. WORLD_PLACEMENT_DELTA is the run's mode. It writes the walks
// and the takes as acts, records each walk in-step with its act id as the walk door does, reads the doors after every step and
// prints one JSON line: the answers and the census. Every name is invented.

import { mock } from "node:test";
import { engineModules, movementOf } from "./placement-town.mjs";

process.env.WORLD_POSITIONS = "1";
process.env.WORLD_PRESENCE = "1";
process.env.WORLD_MOVEMENT_V2 = "1";
process.env.WORLD2_PG = "1";
process.env.POSITIONS_SNAPSHOT = "off";   // no clearing snapshot in a fresh store: the projection reads the acts themselves

const START = Date.parse("2026-12-01T12:00:00.000Z");
const CARRIER = "inv-carrier", OTHER = "inv-other";
const THING = "inv-maker/a-lantern", SECOND = "inv-maker/a-kite";

const pg = (await import("pg")).default;
const owner = new pg.Client({ connectionString: process.env.OWNER_URL });
await owner.connect();
mock.timers.enable({ apis: ["Date"], now: START });
const world = await import("../../src/world.mjs");
const { walk } = await engineModules();

const walkAct = async (actor, from, toward, ms) => (await owner.query(
  `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
   VALUES ($1, $2, $3, 'walk', NULL, 'move', $4::jsonb, 'the walk is declared', $5) RETURNING id::text AS id`,
  [new Date(ms).toISOString(), walk.fractionalCrossing(ms), actor, JSON.stringify({ from, toward, pace: null, within: null, to: null, declared_by: actor }), `${actor}-house`])).rows[0].id;
const holdAct = (action, thing, holder, ms) => owner.query(
  `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
   VALUES ($1, $2, $3, $4, $5, 'holding', $6::jsonb, 'invented', $7)`,
  [new Date(ms).toISOString(), walk.fractionalCrossing(ms), holder, action, thing,
   JSON.stringify({ thing, holder: action === "drop" ? null : holder, previous_holder: action === "drop" ? holder : null, made_by: "inv-maker", policy: action === "drop" ? "detach" : "cascade" }), `${holder}-house`]);

const at = { [CARRIER]: { x: 6, y: 4 }, [OTHER]: { x: -20, y: 12 } };
const out = [];
const read = async (label) => {
  const p = at[CARRIER];
  out.push({
    label,
    present: await world.worldPresent({ x: p.x, y: p.y, radius_m: 300 }, { roll: [] }),
    walkers: (await world.worldWalkers(world.WORLD_CLONE, null, { roll: [] })).walkers?.filter((w) => w.handle.startsWith("inv-")),
    listeners: await world.projectedNearby(p),
  });
};
const walkBy = async (actor, toward, afterMs) => {
  mock.timers.setTime(START + afterMs);
  const from = at[actor];
  const id = await walkAct(actor, from, toward, Date.now());
  world.recordMoved(movementOf(walk, actor, from, toward, Date.now()), id);
  at[actor] = toward;
};
const hold = async (action, thing, afterMs) => { mock.timers.setTime(START + afterMs); await holdAct(action, thing, CARRIER, Date.now()); };

const before = world.placementCensus();
await read("at the start");                                   // the projection is built from the store
await walkBy(CARRIER, { x: 8, y: 4 }, 2000);                   // first records: everyone
await walkBy(OTHER, { x: -20, y: 12 }, 3000);
await read("both on record");
await hold("take", THING, 30_000);                             // a thing in hand: no record of a walk moves
await read("the carrier takes a lantern");
await walkBy(CARRIER, { x: 9, y: 4 }, 31_000);                 // a repeat walk by the carrier: carried
await read("the carrier walks with it");
await walkBy(OTHER, { x: -19, y: 12 }, 34_000);                // a repeat walk by another
await read("another walks");
await hold("take", SECOND, 40_000);
await walkBy(CARRIER, { x: 30, y: 4 }, 41_000);                // on the road with two things
await read("two in hand, on the road");
await hold("drop", THING, 50_000);
await walkBy(CARRIER, { x: 31, y: 4 }, 51_000);
await read("one dropped");
const after = world.placementCensus();

await owner.end();
process.stdout.write(`${JSON.stringify({ out, carried: after.placement.carried - before.placement.carried, updated: after.grid.updated - before.grid.updated })}\n`);
process.exit(0);
