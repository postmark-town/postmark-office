// bench-placement-delta.mjs — POS-2158: what the office's walk-then-read costs, before and after the placement delta.
//
// THE OPERATION. One recorded walk through the walk door's own in-step call (`world.mjs § recordMoved`, what the door
// does after it writes the act), then the three plural reads a walk is followed by, through the office's own doors:
//   walkers    `worldWalkers`  the placement kept per epoch ("walkers")
//   present    `worldPresent`  presence within 300 m of the walker (the placement, and since POS-2158 its cells)
//   listeners  `projectedNearby`  the hearing grid at the walker's point (earshot)
// Each cycle is one walk by a resident already on record (a hop of a metre or two, so the walker is on the road for a few
// seconds) and one of each read at the walker's point. The same script runs on the unchanged train and on the candidate.
//
// THE TOWN. The pinned World clone's own record and fold (WORLD_CLONE), plus invented residents (`bench-…`) given a
// first record at warm-up, so `placed` residents stand in the town presence reads. No Postgres: the movement store is off
// (WORLD_MOVEMENT_V2 unset), so the projection is built from the clone's record and kept by the in-step records, and the
// numbers EXCLUDE the store round trip the box pays on top. The projection rebuilds whole after 60 s on both sides; the
// timed cycles run inside that window and the bench says so if they did not.
//
// THE ROAD. The cycles come faster than a hop is walked, so earlier walkers are still on the road at each read
// (`on_the_road_per_read`): the placement re-places each of them at every ask, as the train re-places every walker.
//
// THE COUNTS. On a candidate, `placementCensus` says how many rows were handed to the placement and how often the grid was
// built whole or updated; the train has no census, and prints none.
//
// OVER A TEST STORE (BENCH_STORE=1). The record is a real Postgres instead: a fresh database on a server of the bench's own
// (test/helpers/embedded-store.mjs, the suite's migrated floor), seeded with `acts` walk acts sized to prod (BENCH_ACTS,
// default 2,400; prod held 2,397 on 2026-09-21, tools/bench-hearing.mjs) over the invented residents, so the projection is
// built from the acts themselves (no clearing snapshot in a fresh store: POSITIONS_SNAPSHOT=off) and asks the store's
// departure head at every read. Each cycle's walk is written as the walk door writes it, then recorded in-step with its act
// id, so the head knows it was heard. The numbers then INCLUDE the store's round trips on this machine; `insert_ms` is the
// act's own write, outside the reads.
//
// Run: WORLD_CLONE=<world clone> node tools/bench-placement-delta.mjs [placed=400] [walks=60] [seed=2158]
//      WORLD_PLACEMENT_DELTA=0 answers by the whole rebuild (the candidate's own off switch); BENCH_STORE=1 over a test store.

const STORED = process.env.BENCH_STORE === "1";
process.env.WORLD_POSITIONS = "1";
process.env.WORLD_PRESENCE = "1";
for (const k of ["WORLD_MOVEMENT_V2", "WORLD2_PG", "WORLD2_PG_URL"]) delete process.env[k];

import { execFileSync } from "node:child_process";

const PLACED = Number(process.argv[2] ?? 400);
const WALKS = Number(process.argv[3] ?? 60);
const SEED = Number(process.argv[4] ?? 2158);
const ACTS = Number(process.env.BENCH_ACTS ?? 2400);

// THE OBSERVED ROSTER (BENCH_ROSTER=live, over a test store; POS-2158). One keyless read of the town's walkers door
// (GET https://postmark.town/api/world/walkers, its `at` 405.44213962962965, 2026-12-31; the route passes the town roll)
// answered 560 rows: by source 411 walk, 58 parcel, 90 origin (the roll, with neither ground nor a walk), 1 timetable;
// 11 moving (all ashore, 58 m to 58.8 km still to go) and 16 aboard the Post Office (none moving). One served instant, not a
// peak, a rate or the placement's drifting set. The fixture stands those counts up over the pinned clone, and every
// assumption the reading cannot give is named here:
//   · the clone's own parcel holders beyond 58 are given one walk act each, standing where their ground places them, so
//     they are walk-sourced at the same point; invented walkers make up the rest of the 411; 90 invented handles are the
//     roll and nothing else; the timetable row is the clone's own, as the fold gives it;
//   · ON THE ROAD: 10 invented walkers are on long walks (kilometres) for the whole run, and each cycle's walk is a short hop
//     by another invented walker, so about 11 stand on the road at each read. The reading gives no rate: the cadence is ours;
//   · RIDERS: 16 invented walkers enter the Post Office through `frame` acts (enter-exit-ledger.mjs's live passages) and stay
//     aboard; nobody aboard walks;
//   · PACING: each cycle starts on a fixed tick (BENCH_TICK_MS, default 500), so a faster read does not crowd more walks
//     onto the road than a slower one.
const LIVE = process.env.BENCH_ROSTER === "live";
if (LIVE && !STORED) throw new Error("BENCH_ROSTER=live is a test-store fixture: set BENCH_STORE=1");
const OBSERVED = { rows: 560, walk: 411, parcel: 58, origin: 90, aboard: 16, moving: 11 };
const LONG_WALKERS = 10;
const TICK_MS = Number(process.env.BENCH_TICK_MS ?? 500);
const POST_OFFICE = "the-town/the-post-office";
const ROLL = LIVE ? Array.from({ length: OBSERVED.origin }, (_, i) => `bench-roll-${String(i).padStart(3, "0")}`) : [];

let store = null, owner = null;
if (STORED) {
  const { startStore } = await import("../test/helpers/embedded-store.mjs");
  store = await startStore({ db: "bench_placement_delta", own: true });
  owner = await store.connect("world2_owner");
  process.env.WORLD_MOVEMENT_V2 = "1";
  process.env.WORLD2_PG = "1";
  process.env.WORLD2_PG_URL = store.url("office_api");
  process.env.POSITIONS_SNAPSHOT = "off";
}

const { WORLD_CLONE } = await import("../src/world-store.mjs");
const { worldToolModule } = await import("../src/dynamic-entities.mjs");
const world = await import("../src/world.mjs");
const walk = await worldToolModule("walk.mjs", { repo: WORLD_CLONE });
/** One walk act, as the walk door writes it; its id. */
const walkAct = async (actor, from, toward, ms) => (await owner.query(
  `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
   VALUES ($1, $2, $3, 'walk', NULL, 'move', $4::jsonb, 'the walk is declared', $5) RETURNING id::text AS id`,
  [new Date(ms).toISOString(), walk.fractionalCrossing(ms), actor, JSON.stringify({ from, toward, pace: null, within: null, to: null, declared_by: actor }), `${actor}-house`])).rows[0].id;

let a = SEED | 0;
const rnd = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const movementOf = (actor, from, toward, atMs) => ({ actor, from, toward, crossing: walk.fractionalCrossing(atMs), at: new Date(atMs).toISOString(), within: null, toMark: null, declaredBy: actor, pace: null });
const census = () => (typeof world.placementCensus === "function" ? world.placementCensus() : null);
const sha = (dir) => { try { return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } };

// ── warm-up: the projection built from the record, the invented residents' first records (each a whole change, on both sides) ──
world.positionProjection.invalidate();
const builtAt = Date.now();
const base = (await world.worldWalkers(WORLD_CLONE, null, { roll: [] })).walkers ?? [];
// LIVE: the clone's parcel holders past the observed 58 walk where they stand; invented walkers make up the 411
const groundToWalk = LIVE ? base.filter((r) => r.source === "parcel").slice(OBSERVED.parcel) : [];
const inventedN = LIVE ? Math.max(0, OBSERVED.walk - base.filter((r) => r.source === "walk").length - groundToWalk.length) : Math.max(0, PLACED - base.length);
const invented = Array.from({ length: inventedN }, (_, i) => `bench-${String(i).padStart(4, "0")}`);
const longWalkers = LIVE ? invented.slice(0, LONG_WALKERS) : [];
const riders = LIVE ? invented.slice(LONG_WALKERS, LONG_WALKERS + OBSERVED.aboard) : [];
const hoppers = LIVE ? invented.slice(LONG_WALKERS + OBSERVED.aboard) : invented;
const at = new Map();
const span = Math.max(600, Math.round(Math.sqrt(PLACED) * 60));
const spot = () => ({ x: Math.round((rnd() * 2 - 1) * span * 10) / 10, y: Math.round((rnd() * 2 - 1) * span * 10) / 10 });
let seeded = 0;
if (STORED) {
  // the store's record: each invented resident's earlier walks, long arrived, and a last one standing where they stand now
  const per = Math.max(1, Math.ceil(ACTS / Math.max(1, invented.length)));
  const rows = { at: [], crossing: [], actor: [], payload: [], household: [] };
  const t0 = Date.now() - 6 * 3600_000;
  invented.forEach((h, hi) => {
    let from = spot();
    for (let j = 0; j < per; j++) {
      const last = j === per - 1, toward = last ? from : spot(), ms = t0 + (hi * per + j) * 1000;
      rows.at.push(new Date(ms).toISOString()); rows.crossing.push(walk.fractionalCrossing(ms)); rows.actor.push(h); rows.household.push(`${h}-house`);
      rows.payload.push(JSON.stringify({ from, toward, pace: null, within: null, to: null, declared_by: h }));
      from = toward;
    }
    at.set(h, from);
  });
  const push = (h, from, toward, ms) => {
    rows.at.push(new Date(ms).toISOString()); rows.crossing.push(walk.fractionalCrossing(ms)); rows.actor.push(h); rows.household.push(`${h}-house`);
    rows.payload.push(JSON.stringify({ from, toward, pace: null, within: null, to: null, declared_by: h }));
  };
  // LIVE: a parcel holder walks where their ground places them; the long walkers set off a minute ago, kilometres away
  for (const r of groundToWalk) push(r.handle, { x: r.x, y: r.y }, { x: r.x, y: r.y }, t0);
  for (const h of longWalkers) { const from = at.get(h), toward = { x: from.x + 3000 + Math.round(rnd() * 2000), y: from.y }; push(h, from, toward, Date.now() - 60_000); at.set(h, toward); }
  await owner.query(
    `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect, household)
     SELECT a, c, r, 'walk', NULL, 'move', p::jsonb, 'the walk is declared', hh FROM unnest($1::timestamptz[], $2::numeric[], $3::text[], $4::text[], $5::text[]) AS u(a, c, r, p, hh)`,
    [rows.at, rows.crossing, rows.actor, rows.payload, rows.household]);
  seeded = rows.at.length;
  // LIVE: the riders enter the Post Office, as the enter door writes a passage (the frame law reads these lines)
  for (const h of riders) {
    const ms = Date.now() - 30_000, c = walk.fractionalCrossing(ms), iso = new Date(ms).toISOString();
    await owner.query(`INSERT INTO acts (at, crossing, actor, action, object, class, payload) VALUES ($1, $2, $3, 'enter', $4, 'frame', $5)`,
      [iso, c, h, POST_OFFICE, JSON.stringify({ ledger: "WORLD/enter-exit-ledger.md", lines: [`- ${iso} · ${h} · enters ${POST_OFFICE} · at ${c} · word neutral`] })]);
  }
  world.positionProjection.invalidate();   // built again from the acts
} else {
  for (const h of invented) {
    const p = spot();
    at.set(h, p);
    world.recordMoved(movementOf(h, p, p, Date.now()), null);   // a first record, standing where it stands
  }
}
const town = (await world.worldWalkers(WORLD_CLONE, null, { roll: ROLL })).walkers ?? [];
await world.worldPresent({ x: 0, y: 0, radius_m: 300 }, { roll: ROLL });
await world.projectedNearby({ x: 0, y: 0 });

// ── the timed cycles ──
const before = census();
const ms = { walkers: [], present: [], listeners: [], cycle: [], ...(STORED ? { insert: [] } : {}) };
const road = [];   // how many stand on the road at each cycle's read: cycles come faster than a hop is walked, so walks overlap
let seen = 0;
let tick = performance.now();
for (let i = 0; i < WALKS; i++) {
  if (LIVE) { const wait = tick + TICK_MS - performance.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait)); tick = performance.now(); }
  const h = hoppers[Math.floor(rnd() * hoppers.length)];
  // LIVE: a short hop (a few tenths of a metre), on the road at this cycle's read and arrived by the next tick
  const from = at.get(h), toward = LIVE ? { x: Math.round((from.x + 0.3) * 10) / 10, y: from.y } : { x: Math.round((from.x + 1 + rnd()) * 10) / 10, y: from.y };
  at.set(h, toward);
  let actId = null;
  if (STORED) { const s = performance.now(); actId = await walkAct(h, from, toward, Date.now()); ms.insert.push(performance.now() - s); }
  const c0 = performance.now();
  world.recordMoved(movementOf(h, from, toward, Date.now()), actId);
  const t = async (k, fn) => { const s = performance.now(); const out = await fn(); ms[k].push(performance.now() - s); return out; };
  const w = await t("walkers", () => world.worldWalkers(WORLD_CLONE, null, { roll: ROLL }));
  road.push((w?.walkers ?? []).filter((r) => r.moving).length);
  const p = await t("present", () => world.worldPresent({ x: from.x, y: from.y, radius_m: 300 }, { roll: ROLL }));
  await t("listeners", () => world.projectedNearby(from));
  ms.cycle.push(performance.now() - c0);
  seen += p?.count ?? 0;
}
const after = census();
const elapsed = Date.now() - builtAt;

const q = (xs, f) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
const summary = (xs) => ({ p50: +q(xs, 0.5).toFixed(2), p90: +q(xs, 0.9).toFixed(2), mean: +(xs.reduce((x, y) => x + y, 0) / xs.length).toFixed(2) });
const out = {
  office: sha(new URL("..", import.meta.url).pathname), world_clone: sha(WORLD_CLONE), node: process.version,
  delta: typeof world.placementCensus === "function" ? (process.env.WORLD_PLACEMENT_DELTA === "0" ? "off" : "on") : "none (train)",
  store: STORED ? { kind: "embedded Postgres, the suite's floor, a server of the bench's own", walk_acts_seeded: seeded } : "none",
  ...(LIVE ? { roster: {
    observed: OBSERVED,
    served_at_warm_up: { rows: town.length, by_source: town.reduce((m, r) => ({ ...m, [r.source]: (m[r.source] ?? 0) + 1 }), {}),
      moving: town.filter((r) => r.moving).length, aboard: town.filter((r) => r.aboard).length },
    assumptions: { long_walkers: LONG_WALKERS, riders: riders.length, hop_m: 0.3, tick_ms: TICK_MS, roll: ROLL.length, ground_to_walk: groundToWalk.length },
  } } : {}),
  placed: town.length, invented: invented.length, walks: WALKS, seed: SEED, present_hits: seen,
  on_the_road_per_read: +(road.reduce((x, y) => x + y, 0) / Math.max(1, road.length)).toFixed(2),
  within_projection_window: elapsed < 60_000, elapsed_ms: elapsed,
  ms: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, summary(v)])),
  ...(before && after ? {
    per_walk: {
      rows_placed: +((after.placement.placed - before.placement.placed) / WALKS).toFixed(2),
      whole_placements: after.placement.wholes - before.placement.wholes,
      carried_placements: after.placement.carried - before.placement.carried,
      cells_asked: after.placement.asked - before.placement.asked,
      rows_examined_by_cells: +((after.placement.examined - before.placement.examined) / Math.max(1, after.placement.asked - before.placement.asked)).toFixed(2),
      grid_built: after.grid.built - before.grid.built, grid_updated: after.grid.updated - before.grid.updated,
    },
  } : {}),
};
console.log(JSON.stringify(out));
if (owner) await owner.end().catch(() => {});
if (store) await store.stop();
process.exit(0);
