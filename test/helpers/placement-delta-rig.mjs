// placement-delta-rig.mjs — one thread's kept placement and grid over an INVENTED town (POS-1523).
//
// Shared by `test/placement-delta.test.mjs` and its worker (`placement-delta-worker.mjs`), so the
// thread that makes a walk and the thread that hears of it are built by the same lines.
//
// Everything here is made up: handles `inv-0000…`, points drawn from a seeded generator, ground
// that exists in no world. Nothing is read from a resident's record.
//
// A rig wires the three kept things the way `src/world.mjs` does (§ placedAt, § projectedPresenceRows,
// § keptPresence): the projection, the placement kept per epoch, the hearing grid. `delta` is the
// seam: false answers by the whole rebuild and the whole filter, true by POS-1523's update.

import { worldToolModule, VESSEL_HANDLE } from "../../src/dynamic-entities.mjs";
import { positionsAt, presentNear } from "../../src/dynamic-presence.mjs";
import { everyonePlaced, withFrames } from "../../src/positions.mjs";
import { createGridKeeper, createPlacement, createPositionProjection, recordOfMovement } from "../../src/position-projection.mjs";
import { WORLD_CLONE } from "../../src/world-store.mjs";

// The invented town and its walks (placement-town.mjs), shared with the bound test that runs on the unchanged train too.
import { engineModules, foundingActs, inventedPoint, inventTown, movementOf, mulberry32, T0 } from "./placement-town.mjs";
export { engineModules, foundingActs, inventedPoint, inventTown, movementOf, mulberry32, T0 };

/**
 * One thread. `store` is the array of `{ id, rec }` this thread reads when it rebuilds (the
 * record); `clock` is `{ ms }`; `state` is `{ world, riders: Set, hullAt(atMs) }`, what a fold and
 * the enter-exit ledger would say.
 */
export function createRig({ town, store, clock, state, delta, mods, placementOpts = {}, maxAgeMs = undefined }) {
  const { walk, where } = mods;
  const on = () => delta;
  const counts = { placed: 0, handed: 0 };
  const projection = createPositionProjection({
    rebuild: async () => ({ departures: store.map((a) => a.rec), disclosed: [], eras: ["store"] }),
    head: async (after) => (after == null ? store.slice(-1).map((a) => a.id) : store.filter((a) => a.id > after).map((a) => a.id)),
    now: () => clock.ms,
    ...(maxAgeMs != null ? { maxAgeMs } : {}),
  });
  const placement = createPlacement({ delta: on, ...placementOpts });
  const keeper = createGridKeeper({ delta: on });

  const ids = new WeakMap();
  let nextId = 0;
  const idOf = (o) => { if (!ids.has(o)) ids.set(o, ++nextId); return ids.get(o); };

  // world.mjs § placedAt, line for line: the key, the base without the epoch, who changed since.
  const placedAt = (tag, epoch) => {
    const asked = (args) => {
      const rest = `${args.world ? `fold-${idOf(args.world)}` : "no-fold"}|where-${args.where ? idOf(args.where) : "none"}|${(args.roll ?? []).join(",")}`;
      return {
        key: `${tag}|${epoch}|${rest}`, base: `${tag}|${rest}`, epoch,
        changed: (from) => projection.changedSince(from, epoch),
        at: args.at,
        place: (only, at) => { const rows = everyonePlaced({ ...args, at, only }); counts.placed += rows.length; return rows; },
      };
    };
    const placed = (args) => { const rows = placement.rows(asked(args)); counts.handed += rows.length; return rows; };
    placed.near = (args, point, radiusM, apart = null) => {
      const rows = placement.near(asked(args), point, radiusM, apart);
      if (rows) counts.handed += rows.length;
      return rows;
    };
    placed.keyOf = (args) => asked(args).key;
    return placed;
  };

  const framesAt = (atMs) => {
    if (!state.riders.size) return null;
    const hull = state.hullAt(atMs);
    return new Map([...state.riders].sort().map((h) => [h, { frame: "inv/the-boat", local: { x: 0, y: 0 }, world: { x: hull.x, y: hull.y }, provenance: "carried" }]));
  };

  // world.mjs § projectedPresenceRows: presence's rows, the vessel never a resident, riders at the hull. POS-1269: the riders'
  // frames are read at the instant each question is asked (its `framesAt`), not held from the instant the grid was built at.
  const hearingGrid = async (atMs) => {
    const frames = framesAt(atMs);
    const snap = await projection.snapshot();
    const departures = snap.departures.filter((d) => d.handle !== VESSEL_HANDLE);
    const placed = placedAt("presence", snap.epoch);
    const rowsFor = async (handles, at) => {
      const rows = withFrames(placed({ world: state.world, departures, at: walk.fractionalCrossing(at), where }), at === atMs ? frames : framesAt(at));
      if (!handles) return rows;
      const want = new Set(handles);
      return rows.filter((r) => want.has(r.handle));
    };
    const epoch = snap.epoch;   // the snapshot's own, as world.mjs reads it: never the projection's a second time
    const base = `fold-${idOf(state.world)}|${frames ? [...frames.keys()].sort().join(",") : ""}`;
    return keeper.at({ base, epoch, changed: (from) => projection.changedSince(from, epoch), rowsFor, frames, atMs });
  };

  return { projection, placement, keeper, placedAt, hearingGrid, framesAt, counts, delta };
}

/**
 * The hearing grid is asked within earshot and walks every cell its radius reaches, occupied or not
 * (createPositionGrid § near, as it was before POS-1523), so a probe wider than this is asked of it at this.
 */
export const heardWithin = (radiusM) => Math.min(radiusM, 700);

/** The whole filter, with no kept placement at all: `everyonePlaced` at the instant, then `near`'s own lines. */
export const TRUTH = Symbol("no kept placement");

/**
 * Everything a thread answers at one instant, in plain data: the kept placement (the walkers
 * door's rows), the hearing grid's cells before and after it is asked, what it answers from each
 * probe, `presentNear` from each probe as the witness asks it (no fold) and as the doors ask it
 * (the fold), and presence's rows near a point with the riders' frames laid over.
 */
export async function answersOf(rig, { town, state, mods, atMs, probes }) {
  const { walk, where, engine } = mods;
  const at = walk.fractionalCrossing(atMs);
  const snap = await rig.projection.snapshot();
  const out = { epoch_departures: snap.departures.length };

  const walkersPlaced = rig.placedAt("walkers", snap.epoch);
  out.walkers = walkersPlaced({ world: state.world, departures: snap.departures, at, where, roll: town.roll });

  const grid = await rig.hearingGrid(atMs);
  out.grid_built = grid.dump();
  out.heard = [];
  for (const { point, radiusM } of probes) out.heard.push(await grid.near(point, heardWithin(radiusM), atMs));
  out.grid_asked = grid.dump();

  const placed = rig.placedAt("presence", snap.epoch);
  out.present = [];
  for (const { point, radiusM, limit, exclude, hide, fold } of probes) {
    out.present.push(await presentNear(point, {
      radiusM, ...(limit != null ? { limit } : {}), exclude: exclude ?? [], hide: hide ?? null,
      atMs, walk, engine, where, world: fold ? state.world : null, roll: [], projected: snap, placed,
    }));
  }

  const frames = rig.framesAt(atMs);
  const departures = snap.departures.filter((d) => d.handle !== VESSEL_HANDLE);
  out.framed = probes.map(({ point, radiusM }) => positionsAt(null, atMs, walk, null, {
    world: state.world, where, frames, roll: [], projected: departures, placed, nearby: { x: point.x, y: point.y, radiusM },
  }).filter((r) => Math.hypot(r.x - point.x, r.y - point.y) <= radiusM));

  // the placement's own cells, under the two keys just asked (null on a thread that answers by rows alone)
  out.cells = {
    witness: rig.placement.cells(placed.keyOf({ world: null, departures: snap.departures.filter((d) => d.handle !== VESSEL_HANDLE), at, where, roll: [] })),
    doors: rig.placement.cells(placed.keyOf({ world: state.world, departures, at, where, roll: [] })),
  };
  return out;
}

/** The same answers with nothing kept: every row placed at the instant, every row filtered. The off path's own referee. */
export async function truthOf({ town, state, mods, store, atMs, probes, framesAt }) {
  const { walk, where, engine } = mods;
  const at = walk.fractionalCrossing(atMs);
  const governing = new Map();
  for (const a of store) governing.set(a.rec.handle, a.rec);
  const all = [...governing.values()];
  const departures = all.filter((d) => d.handle !== VESSEL_HANDLE);
  const projected = { departures: all, disclosed: [], built_at: null };
  const out = {};
  out.walkers = everyonePlaced({ world: state.world, departures: all, at, where, roll: town.roll });
  const frames = framesAt(atMs);
  const rows = withFrames(everyonePlaced({ world: state.world, departures, at, where }), frames);
  out.heard = probes.map(({ point, radiusM }) => ({ point, radiusM: heardWithin(radiusM) })).map(({ point, radiusM }) => rows
    .filter((r) => Math.hypot(r.x - point.x, r.y - point.y) <= radiusM)
    .map((r) => ({ ...r, distance_m: Math.round(Math.hypot(r.x - point.x, r.y - point.y)) }))
    .sort((a, b) => a.distance_m - b.distance_m || (a.handle < b.handle ? -1 : 1)));
  out.present = [];
  for (const { point, radiusM, limit, exclude, hide, fold } of probes) {
    out.present.push(await presentNear(point, {
      radiusM, ...(limit != null ? { limit } : {}), exclude: exclude ?? [], hide: hide ?? null,
      atMs, walk, engine, where, world: fold ? state.world : null, roll: [], projected, placed: null,
    }));
  }
  out.framed = probes.map(({ point, radiusM }) => positionsAt(null, atMs, walk, null, {
    world: state.world, where, frames, roll: [], projected: departures, placed: null,
  }).filter((r) => Math.hypot(r.x - point.x, r.y - point.y) <= radiusM));
  return out;
}

/**
 * The parts of an answer that do not depend on which thread, or which path, gave it. `as_of` is
 * when that thread's projection was last rebuilt, which is the thread's own business.
 */
export const comparable = ({ walkers, grid_built, heard, grid_asked, present, framed, cells }) => ({
  walkers, heard, framed,
  present: present.map((p) => { const { as_of: _asOf, ...rest } = p ?? {}; return p == null ? null : rest; }),
  ...(grid_built ? { grid_built, grid_asked } : {}),
  ...(cells ? { cells } : {}),
});
