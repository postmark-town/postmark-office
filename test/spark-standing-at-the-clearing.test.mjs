// spark-standing-at-the-clearing.test.mjs — A SPARK AT THE CANDLE: the crossing's own
// recompute (step 7) and escrow gate (step 5.5) read a spark's ground as the World's
// fold does (POS-1411).
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/spark-standing-at-the-clearing.test.mjs
//
// LAW, World tools/marks-fold.mjs § containmentParentOf at the office's pinned World
// (90a869e1): "A spark stands in ground by geometry like any mark, so the standing walk
// reads its ground (home inside its own house's parcel, market on the commons) and its
// money rules are a mark's. It is never ground itself …"
//
// WHY: the deployed /api/world2/mark answered `tier: market` for three resident sparks
// that S214 says are home (POS-1411, 6 December). That read returns the row step 7
// writes (materialize.mjs § recomputeStanding). test/world2-standing-spark.test.mjs holds
// the walk equal to the World's fold row for row; this file runs the real
// `clearing-job.mjs` over a real store (test/helpers/embedded-store.mjs, every migration,
// 016's GiST among them) with the class layer the pens agree on, which is the deployed
// condition, and reads what the crossing writes. Invented households and handles, in
// the three shapes the issue names: a spark in its house's sited mark on its own
// parcel, a point on a housemate's strip, and a point at its own parcel's centre.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startStore } from "./helpers/embedded-store.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const JOB = join(ROOT, "world2", "tools", "clearing-job.mjs");
const TOWN_SHA = "t".repeat(40);
const LAW_SHA = "c".repeat(40);
const WIN = 240;

const store = await startStore({ db: "spark_standing_test" });
after(() => store.stop());
const skip = store.skip ?? false;

// The class layer at the pin, as law-ingest writes it: spark extends mark (WLD-173).
const CLASSES = [["postmark-node", null], ["mark", "postmark-node"], ["sited", "mark"], ["parcel", "sited"],
  ["predicate", "mark"], ["naming", "predicate"], ["thing", "sited"], ["spark", "mark"]];

const box = (at, ext) => `((${at.x - ext.w / 2},${at.y - ext.h / 2}),(${at.x + ext.w / 2},${at.y + ext.h / 2}))`;
let n = 0;
const uuid = () => `5a000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

// [slug, kind, owner, household, at, extent, tier as the store held it]
const STANDING = [
  // the academy: a 4 × 4 spark inside its house's sited classroom, on its own parcel
  ["lark/the-academy", "parcel", "lark", "hh:academy", { x: 318, y: -205 }, { w: 25, h: 25 }, "home"],
  ["lark/the-classroom", "sited", "lark", "hh:academy", { x: 314, y: -206 }, { w: 8, h: 8 }, "home"],
  ["lark/lesson-three", "spark", "lark", "hh:academy", { x: 316, y: -204 }, { w: 4, h: 4 }, "market"],
  // the quay: a point on a housemate's 1 × 1 strip, inside the house's parcel
  ["tern/the-casa", "parcel", "tern", "hh:quay", { x: -450, y: 5480 }, { w: 25, h: 25 }, "home"],
  ["moss/the-strip", "sited", "moss", "hh:quay", { x: -450, y: 5480 }, { w: 1, h: 1 }, "home"],
  ["tern/thursday-at-the-port", "spark", "tern", "hh:quay", { x: -450, y: 5480 }, { w: 0, h: 0 }, "market"],
  // the workshop: a point at its own parcel's centre
  ["wren/the-workshop", "parcel", "wren", "hh:wren", { x: 300, y: -80 }, { w: 25, h: 25 }, "home"],
  ["wren/the-letter-hour", "spark", "wren", "hh:wren", { x: 300, y: -80 }, { w: 0, h: 0 }, "market"],
  // controls: a spark on the commons, and a guest's sited mark on the academy, unwelcomed
  ["lark/a-commons-spark", "spark", "lark", "hh:academy", { x: 5000, y: -5000 }, { w: 10, h: 10 }, "market"],
  ["tern/a-stall", "sited", "tern", "hh:quay", { x: 326, y: -212 }, { w: 2, h: 2 }, "market"],
  // somebody's stake on another mark, so the escrow read is a real answer
  ["wren/the-stone", "sited", "wren", "hh:wren", { x: 9000, y: 9000 }, { w: 1, h: 1 }, "market"],
];

async function seed(claims) {
  const c = await store.connect("world2_owner");
  try {
    await c.query("TRUNCATE escrow_projection, claims, marks, windows, projection_heads, households, household_pins, law_projection, settlements CASCADE");
    for (const id of [WIN - 1, WIN]) {
      const opens = new Date(Date.UTC(2026, 11, 6, 18) + (id - WIN + 1) * 12 * 3600e3).toISOString();
      await c.query(
        `INSERT INTO windows (id, opens_at, closes_at, status, cleared_at)
         VALUES ($1, $2, $2::timestamptz + interval '12 hours', $3, $4)`,
        [id, opens, id === WIN ? "open" : "closed", id === WIN ? null : opens]);
    }
    // every pen on the blessed commit: the class layer answers (standing.mjs § classLayerVia)
    await c.query(
      "INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()), ('world-marks', $1, now()), ('town', $2, now())",
      [LAW_SHA, TOWN_SHA]);
    await c.query("INSERT INTO settlements (number, tag_sha, published_at) VALUES (1, $1, now())", [LAW_SHA]);
    for (const [key, ext] of CLASSES)
      await c.query("INSERT INTO law_projection (law_sha, kind, path, key, data) VALUES ($1, 'class', $2, $3, $4)",
        [LAW_SHA, `WORLD/marks/the-town/the-keeping-works/${key}/mark.md`, key, JSON.stringify(ext ? { class: key, extends: ext } : { class: key })]);
    await c.query(
      `INSERT INTO households (slug, ord, name, residents, since, declared_by)
       VALUES ('academy', 0, 'Academy', ARRAY['lark'], '2026-08-01', 'lark'),
              ('quay', 1, 'Quay', ARRAY['tern','moss'], '2026-08-01', 'tern'),
              ('wren', 2, 'Wren', ARRAY['wren'], '2026-08-01', 'wren')`);
    await c.query(
      `INSERT INTO household_pins (handle, login, gh_id, pinned)
       VALUES ('lark', 'lark', 301, '2026-08-01'), ('tern', 'tern', 302, '2026-08-01'),
              ('moss', 'moss', 303, '2026-08-01'), ('wren', 'wren', 304, '2026-08-01')`);
    for (const [slug, kind, owner, household, at, ext, tier] of STANDING) {
      const id = uuid(), geometry = JSON.stringify({ at, extent: ext }), d = JSON.stringify({ tier });
      await c.query(
        `INSERT INTO claims (id, window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
         VALUES ($1, $2, $3, $4, $5, 'locked', now(), $6, $7, $8::box, 0, $9, $10)`,
        [id, WIN - 1, kind, owner, household, `${slug}.`, geometry, box(at, ext), d, slug]);
      await c.query(
        `INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::box, 'standing', $9, $10)`,
        [id, slug, kind, owner, household, `${slug}.`, geometry, box(at, ext), WIN - 1, d]);
    }
    await c.query(
      `INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k)
       VALUES ($1, 'wren/the-stone', 'lark', 'hh:academy', 'hh:wren', 1, 0)`, [TOWN_SHA]);
    const ids = {};
    for (const { slug, kind, owner, household, at, ext } of claims)
      ids[slug] = (await c.query(
        `INSERT INTO claims (window_id, class, claimant, household, status, body, geometry, bbox, stake, data, slug)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7::box, 0, '{"date":"2026-12-10"}', $8)
         RETURNING id::text`,
        [WIN, kind, owner, household, `${slug}.`, JSON.stringify({ slug, at, extent: ext }), box(at, ext), slug])).rows[0].id;
    return ids;
  } finally { await c.end(); }
}

function clear() {
  const r = spawnSync(process.execPath, [JOB, "--window", String(WIN)], {
    cwd: ROOT, encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job") },
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
async function read(sql, args = []) {
  const c = await store.connect("world2_owner");
  try { return (await c.query(sql, args)).rows; } finally { await c.end(); }
}
const tierOf = async (slug) => (await read("SELECT data->>'tier' AS tier FROM marks WHERE slug = $1 AND status = 'standing'", [slug]))[0]?.tier ?? null;
const statusOf = async (id) => (await read("SELECT status, refusal_check FROM claims WHERE id = $1", [id]))[0];

test("STEP 7, THE RECOMPUTE: the crossing writes home for a spark in its own house's ground, and leaves the commons spark at market", { skip }, async () => {
  await seed([{ slug: "wren/a-bench", kind: "sited", owner: "wren", household: "hh:wren", at: { x: 295, y: -75 }, ext: { w: 1, h: 1 } }]);
  const run = clear();
  assert.equal(run.code, 0, run.out);
  assert.equal(await tierOf("lark/lesson-three"), "home", "in its house's sovereign classroom, on its own parcel: home, NOT market");
  assert.equal(await tierOf("tern/thursday-at-the-port"), "home", "a point on a housemate's strip, in its house's parcel: home");
  assert.equal(await tierOf("wren/the-letter-hour"), "home", "a point at its own parcel's centre: home");
  assert.equal(await tierOf("lark/a-commons-spark"), "market", "control: a spark on the commons stays market");
  assert.equal(await tierOf("tern/a-stall"), "market", "control: a guest's mark on the academy, unwelcomed, stays market");
  assert.equal(await tierOf("lark/the-classroom"), "home", "control: ordinary ground keeps its standing");
});

test("STEP 5.5, THE GATE: a ✦0 spark on its own house's ground locks; on the commons or a stranger's ground it is refused escrow-absent", { skip }, async () => {
  const ids = await seed([
    { slug: "wren/a-new-point", kind: "spark", owner: "wren", household: "hh:wren", at: { x: 305, y: -85 }, ext: { w: 0, h: 0 } },
    { slug: "lark/a-new-spark", kind: "spark", owner: "lark", household: "hh:academy", at: { x: 314, y: -206 }, ext: { w: 3, h: 3 } },
    { slug: "lark/a-commons-point", kind: "spark", owner: "lark", household: "hh:academy", at: { x: 7000, y: 7000 }, ext: { w: 0, h: 0 } },
    { slug: "tern/a-guest-point", kind: "spark", owner: "tern", household: "hh:quay", at: { x: 325, y: -195 }, ext: { w: 0, h: 0 } },
  ]);
  const run = clear();
  assert.equal(run.code, 0, run.out);
  assert.equal((await statusOf(ids["wren/a-new-point"])).status, "locked", "a ✦0 point inside its own house's parcel is home: ✦0 is enough");
  assert.equal((await statusOf(ids["lark/a-new-spark"])).status, "locked", "a ✦0 spark in its house's classroom is home");
  for (const slug of ["lark/a-commons-point", "tern/a-guest-point"]) {
    const s = await statusOf(ids[slug]);
    assert.equal(s.status, "refused", `${slug}: ✦0 on ground not its house's is market, and refused`);
    assert.match(s.refusal_check, /escrow/);
  }
  assert.equal(await tierOf("wren/a-new-point"), "home", "and step 7 writes the locked spark home");
});
