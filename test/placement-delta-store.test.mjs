// placement-delta-store.test.mjs — THE DOORS OVER A REAL STORE, WITH A THING IN HAND, ANSWER THE SAME WITH THE DELTA ON AS OFF (POS-2158).
//
// test/placement-delta.test.mjs § WIRED drives the office's doors over the clone's record alone. Here the record is a real
// Postgres (test/helpers/embedded-store.mjs: the suite's floor): the walks are `walk` acts in `acts`, written as the walk door
// writes them and recorded in-step with their act ids (world.mjs § recordMoved), so the projection's departure head knows
// every writer was heard; and the things in a resident's hands are `holding` acts, which the presence doors count onto the
// holder's row (held-view.mjs § withCarrying: "how many, never which"). The count is an overlay read from the store after the
// placement; this pins that a carried placement and its cells hand it the same residents, with the same places.
//
// `acts` is append-only, so each run has a database of its own, made from the same floor, and a process of its own
// (test/helpers/placement-delta-store-run.mjs): once with WORLD_PLACEMENT_DELTA=0 and once with it on, over the same acts.
// First records, a take, repeat walks by the carrier and by another, a second take, a drop, the carrier on the road; after
// each, `worldPresent` at the carrier (its `carrying` included), `worldWalkers` and `projectedNearby`. The two runs' answers
// are deep-equal, the carrying count is really there (1, then 2, then 1), and with the delta on the repeat walks were
// carried. Every name is invented.
//
// Run: node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/placement-delta-store.test.mjs

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { startStore } from "./helpers/embedded-store.mjs";

const stores = { off: await startStore({ db: "placement_delta_store_off" }), on: await startStore({ db: "placement_delta_store_on" }) };
after(async () => { for (const s of Object.values(stores)) await s.stop(); });

const CARRIER = "inv-carrier";

/** One run of the sequence in a process of its own, over its own database; its JSON. */
function run(mode) {
  const s = stores[mode];
  const env = { ...process.env, WORLD2_PG_URL: s.url("office_api"), OWNER_URL: s.url("world2_owner") };
  if (mode === "off") env.WORLD_PLACEMENT_DELTA = "0"; else delete env.WORLD_PLACEMENT_DELTA;
  const r = spawnSync(process.execPath, [...process.execArgv.filter((a) => !a.startsWith("--test")), new URL("./helpers/placement-delta-store-run.mjs", import.meta.url).pathname],
    { env, encoding: "utf8", maxBuffer: 1 << 26, timeout: 600_000 });
  assert.equal(r.status, 0, `the ${mode} run failed: ${String(r.stderr).slice(-2000)}`);
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

test("CARRIED, OVER THE STORE: a resident with things in hand reads the same through walks, takes and drops, with the delta on as off", (t) => {
  const off = run("off"), on = run("on");
  const carrying = (o) => o.present?.residents?.find((r) => r.handle === CARRIER)?.carrying ?? 0;
  t.diagnostic(`carrying through the steps: ${off.out.map(carrying).join(" ")}; carried placements ON ${on.carried}, OFF ${off.carried}; grid updated ON ${on.updated}, OFF ${off.updated}`);
  assert.deepEqual(off.out.map(carrying), [0, 0, 1, 1, 1, 2, 1], "the store's holding acts reach the carrier's row: the comparison is not vacuous");
  assert.ok(off.out[1].present.count >= 2 && off.out[1].walkers.length === 2, "both invented residents stand in the doors");
  assert.ok(off.out[5].walkers.find((w) => w.handle === CARRIER)?.moving, "the carrier is on the road at the sixth read");
  assert.ok(isDeepStrictEqual(on.out, off.out), `the doors disagree over the store: ${JSON.stringify(on.out.map((o, i) => [o.label, isDeepStrictEqual(o, off.out[i])]))}`);
  assert.equal(off.carried, 0, "with WORLD_PLACEMENT_DELTA=0 a placement was carried");
  assert.ok(on.carried >= 3, `over the store the office carried ${on.carried} placements across the repeat walks: the door does not reach the update`);
  assert.ok(on.updated >= 1, "over the store the hearing grid was never updated in place");
});
