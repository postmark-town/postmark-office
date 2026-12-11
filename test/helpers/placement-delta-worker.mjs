// placement-delta-worker.mjs — the thread that only HEARS of a walk (POS-1523).
//
// `src/world.mjs` announces each recorded walk to the read workers as a `position` message, and
// each worker records it in its own projection (`onAnnounce("position", …)`, docs/read-workers.md
// § MESSAGE). This is that side of it, on a real thread: the record arrives by `postMessage`, so
// it is a structured clone and never the walker's own object, and the thread's kept placement and
// grid are its own. It answers a `read` with what it holds; the test holds that equal to the
// thread that made the walk.
//
// The town is invented from the seed it is handed (helpers/placement-delta-rig.mjs).

import { parentPort, workerData } from "node:worker_threads";
import { answersOf, comparable, createRig, engineModules, foundingActs, inventTown, T0 } from "./placement-delta-rig.mjs";

process.env.WORLD_PRESENCE = "1";

const town = inventTown(workerData.n, workerData.seed);
const mods = await engineModules();
const store = foundingActs(town, mods.walk);
const clock = { ms: T0 };
const hull = workerData.hull;
const state = { world: town.world, riders: new Set(), hullAt: () => hull };
const rig = createRig({ town, store, clock, state, delta: workerData.delta, mods });

// One message at a time, in the order they were posted: a read waits for the walk announced before it.
let line = Promise.resolve();
parentPort.on("message", (msg) => {
  line = line.then(async () => {
    if (msg.kind === "position") {
      // the act is in the record before the door announces it (world.mjs § walkViaOffice, then § recordMoved)
      store.push({ id: msg.actId, rec: msg.record });
      rig.projection.record(msg.record, { actId: msg.actId });
    } else if (msg.kind === "store") {
      store.push({ id: msg.id, rec: msg.rec });   // a writer this thread did not hear: only the record has it
    } else if (msg.kind === "riders") {
      state.riders = new Set(msg.riders);
    } else if (msg.kind === "fold") {
      state.world = { ...state.world, parcels: msg.parcels };
    } else if (msg.kind === "invalidate") {
      rig.projection.invalidate();
    } else if (msg.kind === "read") {
      clock.ms = msg.atMs;
      const answers = comparable(await answersOf(rig, { town, state, mods, atMs: msg.atMs, probes: msg.probes }));
      parentPort.postMessage({ n: msg.n, answers, tally: rig.placement.tally(), grid: rig.keeper.census() });
    }
  }).catch((e) => parentPort.postMessage({ n: msg.n ?? null, error: String(e?.stack ?? e) }));
});
parentPort.postMessage({ ready: true });
