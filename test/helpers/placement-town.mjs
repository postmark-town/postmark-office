// placement-town.mjs — the INVENTED town the placement-delta tests place (POS-2158, from POS-1523's rig).
//
// Pure helpers only, and only what the office has held since before POS-2158 (`recordOfMovement`, the clone's own engine),
// so a test that imports nothing else runs on the unchanged train as well as on the candidate: the work-count bound
// (test/placement-delta-bound.test.mjs) is red on one and green on the other, over one town.
//
// Everything here is made up: handles `inv-0000…`, points drawn from a seeded generator, ground that exists in no world.
// Nothing is read from a resident's record.

import { worldToolModule } from "../../src/dynamic-entities.mjs";
import { recordOfMovement } from "../../src/position-projection.mjs";
import { WORLD_CLONE } from "../../src/world-store.mjs";

/** A seeded generator, so a red names a sequence that can be run again. */
export function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const T0 = Date.parse("2026-11-03T09:00:00.000Z");
const CELL = 64;

/** A point of the invented town: some anywhere, some exactly on a cell's edge or corner, some a hair inside one. */
export function inventedPoint(rnd, span) {
  const any = () => Math.round((rnd() * 2 - 1) * span * 10) / 10;
  const edge = () => Math.round((rnd() * 2 - 1) * (span / CELL)) * CELL;
  const pick = rnd();
  if (pick < 0.55) return { x: any(), y: any() };
  if (pick < 0.70) return { x: edge(), y: any() };
  if (pick < 0.85) return { x: edge(), y: edge() };
  return { x: edge() - 0.1, y: edge() + 0.1 };
}

/**
 * The invented town: `n` residents. Six in ten hold ground, one in ten stand at the Origin (the
 * roll: no ground, no walk), and the rest are known only by a walk already on record.
 */
export function inventTown(n, seed = 1, span = Math.max(600, Math.round(Math.sqrt(n) * 60))) {
  const rnd = mulberry32(seed);
  const handles = Array.from({ length: n }, (_, i) => `inv-${String(i).padStart(4, "0")}`);
  const grounded = handles.slice(0, Math.floor(n * 0.6));
  const roll = handles.slice(Math.floor(n * 0.6), Math.floor(n * 0.7));
  const walked = handles.slice(Math.floor(n * 0.7));
  const parcels = grounded.map((h) => ({ id: `${h}/ground`, household: h, at: inventedPoint(rnd, span), extent: { w: 25, h: 25 } }));
  const starts = walked.map((h) => ({ handle: h, from: inventedPoint(rnd, span), toward: inventedPoint(rnd, span) }));
  return { n, seed, span, handles, grounded, roll, walked, starts, world: { marks: [], parcels, households: {} } };
}

/** The walk door's movement object (`world.mjs § walkViaOffice`), for an invented walk. */
export function movementOf(walk, actor, from, toward, atMs, { within = null, toMark = null, pace = null, landed = null } = {}) {
  return {
    actor, from, toward, crossing: walk.fractionalCrossing(atMs), at: new Date(atMs).toISOString(),
    within, toMark, declaredBy: actor, pace, ...(landed ? { landed } : {}),
  };
}

/** The engine the rig places with: the world clone's own, at the ref the live reads use. */
export async function engineModules() {
  const [walk, where, engine] = await Promise.all([
    worldToolModule("walk.mjs", { repo: WORLD_CLONE }),
    worldToolModule("where-is.mjs", { repo: WORLD_CLONE }),
    worldToolModule("world-engine.mjs", { repo: WORLD_CLONE }),
  ]);
  return { walk, where, engine };
}

/** The acts the town starts with: one walk each for the residents known only by a walk, begun before T0. */
export function foundingActs(town, walk) {
  return town.starts.map((s, i) => ({
    id: 1000 + i,
    rec: recordOfMovement(movementOf(walk, s.handle, s.from, s.toward, T0 - 3600_000 - i * 1000)),
  }));
}
