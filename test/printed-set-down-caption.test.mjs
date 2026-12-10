import test from "node:test";
import assert from "node:assert/strict";
import { whereThingStands } from "../src/world-hold.mjs";
import { pgSetDownAmends } from "../world2/tools/guard-reads.mjs";

const thing = "maker/charm";
const canon = { x: 400, y: -90 };
const live = { x: 176, y: 425.5 };

async function stands(status, window, { viaGround = false } = {}) {
  const amends = await pgSetDownAmends({
    async query(sql, args) {
      assert.match(sql, /status, window_id/);
      assert.deepEqual(args, [thing]);
      return { rows: [{ slug: thing, act_id: 42, status, window_id: "20" }] };
    },
  }, { thing });
  const result = await whereThingStands(thing, {
    attachments: [],
    journal: [{ object: thing, action: "drop", actor: "setter", seq: 42,
      at: { anchor: "setter/stool", dx: 0, dy: 0 } }],
    fold: canon,
    centreOf: () => live,
    householdOf: (handle) => ({ key: handle }),
    stances: [{ class: "stance", actor: "maker", object: thing,
      payload: { answers: "set-down", set_down: { act_id: 42 }, stance: "welcomed" } }],
    ...(viaGround ? { acceptedAmendsOf: async () => amends } : { amends }),
    settledWindowOf: async () => window,
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(result.where, live);
  assert.deepEqual(result.canon_at, canon);
  assert.deepEqual(result.amend, { act_id: "42", status });
  return result.says;
}

test("a closed amend window proves printing even after the holder moves", async () => {
  for (const [window, viaGround] of [["20", false], ["21", true]]) {
    const says = await stands("locked", window, { viaGround });
    assert.match(says, /the amend has printed, canon has it at .* and it stands at/);
    assert.doesNotMatch(says, /canon follows/);
  }
});

test("a locked amend still promises publication before its window closes", async () => {
  assert.match(await stands("locked", "19"), /canon follows/);
});

test("an unreadable settlement window makes no claim about printing", async () => {
  assert.match(await stands("locked", null), /whether the amend has printed could not be read/);
});

test("a pending amend still promises publication", async () => {
  assert.match(await stands("pending", null), /canon follows/);
});
