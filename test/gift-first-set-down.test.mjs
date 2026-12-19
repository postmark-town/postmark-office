// gift-first-set-down.test.mjs — POS-1632: A GIFT'S OWNER MAY FIRST SET IT DOWN, with its maker's name kept.
//
// RULED (Darko, 2026-12-17, POS-1632/a: "Yes, as any thing"). Jetto's build: "the household that owns a thing made in hand may set
// it down wherever any thing may be set down, on its own ground or on common ground, exactly as a thing that has already stood.
// The maker's name stays on it. Nothing else about a set-down changes." The first case is Will of the Sloop setting
// `leo-hart/a-chair-for-the-sloop` on his own deck; everything here is invented in its shape: sbx-leo makes a chair, gives it to
// sbx-will, and sbx-will sets it down on his own deck.
//
// THE ROAD A FIRST SET-DOWN TAKES (the code finding, /var/tmp/POS-1632-first-finding.md): a thing made in hand has never stood, so
// its set-down files a NEW draft claim in its maker's name, and the clearing's escrow gate judges that claim. The owner is carried
// on the claim (`owned_by`, from the hold door's attestation), and the gate reads it through POS-1297's owner rule (Office #1528,
// merged into this branch as its dependency): so the clearing tier below is the real first claim the real doors filed, judged by
// the real `clearing-job.mjs`.
//
// TWO TIERS, one real store (embedded-store.mjs, every migration) over a throwaway World:
//   · the doors: leave-mark makes, world_hold gives and sets down, as prod's flags run them (the hold and mark lanes, the guards,
//     the single log); the stake door backs exactly the attested draft, with only its ledger, purse and clone-tending stubbed;
//   · the clearing: the store's own law, households and canon seeded beside what the doors wrote, and the real clearing job.
//
//   node --import ./test/helpers/sparse-guard.mjs --test test/gift-first-set-down.test.mjs
//
// THE FALSIFIER (run, see the PR): restore the maker-only first set-down (world-hold.mjs § setDownMade: refuse any key that does
// not act for the maker) and "THE CHAIR" goes red at its first step, while every refusal control stays green.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, cpSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_WORLD, worldClone } from "./fixture-paths.mjs";
import { startStore } from "./helpers/embedded-store.mjs";
import { markRecord } from "../src/mark-record.mjs";
import { handOwnerAttestation, isHandOwnerAttestation } from "../src/named-making.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const JOB = join(ROOT, "world2", "tools", "clearing-job.mjs");
const WORLD = worldClone();
const store = await startStore({ db: "gift_first_set_down" });
const skip = store.skip ?? ((!WORLD && NO_WORLD) || false);
const repo = tempDir("pos1632-gift-first-set-down-");
const put = (p, content) => { const f = join(repo, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, content); };
const FLAGS = ["WORLD2_PG", "WORLD2_PG_URL", "W2_PEN", "W2_GUARDS", "WORLD_CLONE", "WORLD_SINGLE_LOG", "WORLD_POOL", "TOWN_CLONE", "WORLD2_CANDLE"];
const saved = Object.fromEntries(FLAGS.map((k) => [k, process.env[k]]));
let pool;

// the households: the maker's (lathe), the owner's (sloop), a second owner off his own ground (reed), and a house with no say (moss)
const LEO = "sbx-leo", WILL = "sbx-will", REN = "sbx-ren", MOSS = "sbx-moss";
const HOUSES = [["lathe", LEO, 501], ["sloop", WILL, 502], ["reed", REN, 503], ["moss", MOSS, 504]];
const keyOf = (h) => ({ household: h, handles: new Set([h]) });
const CHAIR = `${LEO}/a-chair-for-the-sloop`;
// every resident stands at the origin (no position history): Will's deck holds it; Leo's workshop is far off
const DECK = { id: `${WILL}/the-deck`, by: WILL, slug: "the-deck", kind: "parcel", at: { x: 0, y: 0 }, extent: { w: 25, h: 25 }, date: "2026-01-01" };
const WORKSHOP = { id: `${LEO}/workshop`, by: LEO, slug: "workshop", kind: "parcel", at: { x: 600, y: 600 }, extent: { w: 25, h: 25 }, date: "2026-01-01" };

const SHA = "e".repeat(40);
const cls = (key, data = {}) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "class", key, data: { class: key, ...data } });
const prop = (klass, name, dflt, tier, parent = null) => ({ number: 300, tag_sha: SHA, newest: 300, kind: "property",
  key: `${klass}/${name}`, data: { class: klass, parent, name, tier, default: dflt, id: `the-town/${klass}-${name}` } });
const CLASSES = [["postmark-node", null], ["mark", "postmark-node"], ["sited", "mark"], ["thing", "sited"], ["parcel", "sited"],
  ["entity", "postmark-node"], ["resident", "entity"]];
const LAW = [
  ...CLASSES.map(([k, ext]) => cls(k, ext ? { extends: ext } : {})),
  prop("postmark-node", "makers", false, "constitution"), prop("thing", "makers", true, "constitution"),
  prop("resident", "holder", true, "constitution"), prop("resident", "capacity", 24, "constitution", "holder"),
  prop("thing", "holder", false, "sovereign"), prop("thing", "capacity", 30, "sovereign", "holder"), prop("thing", "open", true, "sovereign", "holder"),
];

let callHoldTool, resetLawSnapshot, leaveMarkViaOffice, worldStakeViaOffice;
if (!skip) {
  mkdirSync(join(repo, "tools"), { recursive: true });
  for (const f of readdirSync(join(WORLD, "tools")).filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs")))
    copyFileSync(join(WORLD, "tools", f), join(repo, "tools", f));
  const root = { id: "the-town/let-there-be-light", by: "the-town", slug: "let-there-be-light", kind: "sited", at: { x: 0, y: 0 }, extent: { w: 10000, h: 10000 } };
  put("WORLD/marks/let-there-be-light/mark.md", markRecord(root, "Synthetic world frame."));
  put(`WORLD/marks/${WILL}/the-deck/mark.md`, markRecord(DECK, "A synthetic deck."));
  put(`WORLD/marks/${LEO}/workshop/mark.md`, markRecord(WORKSHOP, "A synthetic workshop."));
  put("WORLD/world-state.json", JSON.stringify({ tick: 0, dials: {}, marks: [root, DECK, WORKSHOP] }));
  copyFileSync(join(WORLD, "WORLD", "skeleton.json"), join(repo, "WORLD", "skeleton.json"));
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  execFileSync("git", ["-C", repo, "add", "-A", "WORLD", "tools"]);
  execFileSync("git", ["-C", repo, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "synthetic canon"]);
  const { default: pg } = await import("pg");
  pool = new pg.Pool({ connectionString: store.url("office_api") });
  Object.assign(process.env, { TOWN_CLONE: join(repo, "no-town-clone"), WORLD_CLONE: repo, WORLD_SINGLE_LOG: "1", WORLD_POOL: "0", WORLD2_PG: "1",
    WORLD2_PG_URL: store.url("office_api"), W2_PEN: "hold,mark", W2_GUARDS: "1", WORLD2_CANDLE: "1" });
  (await import("../src/world2-pen.mjs")).__setPoolForTest(pool);
  const snap = await import("../src/law-snapshot.mjs");
  resetLawSnapshot = snap.resetLawSnapshot;
  await snap.reloadLawSnapshot({ force: true, query: async (sql) => ({ rows: sql === snap.LAW_REFRESH_SQLS.pin ? [{ newest: 300, pinned: 300 }] : LAW }) });
  ({ callHoldTool } = await import("../src/world-hold.mjs"));
  ({ leaveMarkViaOffice } = await import("../src/world.mjs"));
  ({ worldStakeViaOffice } = await import("../src/world-stake.mjs"));
}
after(async () => {
  for (const k of FLAGS) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
  resetLawSnapshot?.();
  if (!skip) (await import("../src/world2-pen.mjs")).__setPoolForTest(null);
  if (pool) await pool.end(); await store.stop();
});

const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
const q = (sql, a = []) => owner(async (c) => (await c.query(sql, a)).rows);
const claimsOf = (slug) => q("SELECT id::text, status, claimant, household, body, data, refusal_check FROM claims WHERE slug = $1 ORDER BY submitted_at", [slug]);
const markOf = async (slug) => (await q("SELECT owner, household, body, data->>'tier' AS tier, data->>'owned_by' AS owned_by FROM marks WHERE slug = $1 AND status = 'standing'", [slug]))[0] ?? null;
const box = (at, ext) => `((${at.x - ext.w / 2},${at.y - ext.h / 2}),(${at.x + ext.w / 2},${at.y + ext.h / 2}))`;

/** A fresh record: the windows (299 cleared, 300 open), the households and their pins, and the two parcels standing in the store. */
async function fresh() {
  await owner(async (c) => {
    await c.query("TRUNCATE escrow_projection, claims, marks, windows, projection_heads, households, household_pins, law_projection, settlements, acts CASCADE");
    // the candle tiles time: 299 closed where 300 opened, and 300 is burning now
    const seam = new Date(Math.floor(Date.now() / 1000) * 1000 - 86400e3).toISOString();
    await c.query(`INSERT INTO windows (id, opens_at, closes_at, status, cleared_at) VALUES (299, $1::timestamptz - interval '2 days', $1, 'closed', $1)`, [seam]);
    await c.query(`INSERT INTO windows (id, opens_at, closes_at, status) VALUES (300, $1, $1::timestamptz + interval '3 days', 'open')`, [seam]);
    for (const [slug, handle, gh] of HOUSES) {
      await c.query("INSERT INTO households (slug, ord, name, residents, since, declared_by) VALUES ($1, $2, $1, ARRAY[$3], '2026-08-01', $3)", [slug, gh, handle]);
      await c.query("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ($1, $1, $2, '2026-08-01')", [handle, gh]);
    }
    for (const p of [DECK, WORKSHOP]) {
      const house = `hh:${HOUSES.find(([, h]) => h === p.by)[0]}`;
      const id = (await c.query(
        `INSERT INTO claims (window_id, class, claimant, household, status, decided_at, body, geometry, bbox, stake, data, slug)
         VALUES (299, 'parcel', $1, $2, 'locked', now() - interval '1 day', $3, $4, $5::box, 0, $6, $7) RETURNING id`,
        [p.by, house, `${p.id}.`, JSON.stringify({ at: p.at, extent: p.extent }), box(p.at, p.extent), JSON.stringify({ tier: "home" }), p.id])).rows[0].id;
      await c.query(
        `INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, status, locked_window, data)
         VALUES ($1, $2, 'parcel', $3, $4, $5, $6, $7::box, 'standing', 299, $8)`,
        [id, p.id, p.by, house, `${p.id}.`, JSON.stringify({ at: p.at, extent: p.extent }), box(p.at, p.extent), JSON.stringify({ tier: "home" })]);
    }
  });
}
/** The clearing's own inputs beside what the doors wrote: the law it reads, the heads, a settlement. */
async function clearingInputs() {
  await owner(async (c) => {
    await c.query("INSERT INTO projection_heads (repo, sha, ingested_at) VALUES ('world-law', $1, now()), ('world-marks', $1, now()), ('town', $1, now())", [SHA]);
    await c.query("INSERT INTO settlements (number, tag_sha, published_at) VALUES (1, $1, now())", [SHA]);
    for (const [key, ext] of CLASSES)
      await c.query("INSERT INTO law_projection (law_sha, kind, path, key, data) VALUES ($1, 'class', $2, $3, $4)",
        [SHA, `WORLD/marks/the-town/the-keeping-works/${key}/mark.md`, key, JSON.stringify(ext ? { class: key, extends: ext } : { class: key })]);
    // THE ESCROW READ MUST ANSWER, or the gate judges nothing: with no escrow row at the town's sha it reports every claim UNCHECKED
    // and lets it through (clearing-job.mjs § escrowGate; #1528's rig seeds the same). One stamp on the workshop, from another house.
    await c.query(`INSERT INTO escrow_projection (town_sha, mark, holder, household, own_household, n, weight_k)
                   VALUES ($1, $2, $3, 'hh:reed', 'hh:lathe', 1, 0)`, [SHA, WORKSHOP.id, REN]);
  });
}
function clear() {
  const r = spawnSync(process.execPath, [JOB, "--window", "300"], {
    cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WORLD2_CLEARING_URL: store.url("clearing_job") },
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const make = async (slug, by, to = by) => {
  const r = await leaveMarkViaOffice(repo, { slug, body: `A ${slug.replaceAll("-", " ")}, made by hand.`, to }, keyOf(by));
  assert.ok(!r?.error, `make ${slug}: ${JSON.stringify(r).slice(0, 300)}`);
  return `${by}/${slug}`;
};
const give = async (thing, from, to) => {
  const r = await callHoldTool("world_hold", { thing, to }, keyOf(from), { verb: "give" });
  assert.ok(!r?.error && r?.did !== undefined, `give ${thing} to ${to}: ${JSON.stringify(r).slice(0, 300)}`);
};
const setDown = (thing, who, extra = {}) => callHoldTool("world_hold", { thing, ...extra }, keyOf(who), { verb: "drop" }).catch((e) => ({ error: "bounce", code: e.code, defect: e.defect, hint: e.hint }));

// ── the doors ────────────────────────────────────────────────────────────────

test("THE CHAIR: sbx-leo makes it, gives it to sbx-will, and sbx-will sets it down on his own deck, free; the draft is the maker's, recording its owner", { skip }, async () => {
  await fresh();
  const chair = await make("a-chair-for-the-sloop", LEO);
  assert.equal(chair, CHAIR);
  await give(CHAIR, LEO, WILL);
  const r = await setDown(CHAIR, WILL);
  assert.equal(r.did, "set-down", `the owner's house sets it down (${JSON.stringify(r).slice(0, 400)})`);
  assert.equal(r.stake_bounce, undefined, "on its owner's own ground: free, nothing staked");
  assert.match(r.stands_note, new RegExp(`as ${LEO}'s draft, on its own ground, free`), "the answer keeps the maker's name");
  const [claim, ...more] = await claimsOf(CHAIR);
  assert.equal(more.length, 0, "one claim, the set-down's");
  assert.equal(claim.status, "pending", "put forward at ✦0, as a thing on its owner's own ground is");
  assert.equal(claim.claimant, LEO, "filed in the maker's name");
  assert.equal(claim.household, "hh:lathe", "under the maker's household, as the maker's draft");
  assert.equal(claim.body, "A a chair for the sloop, made by hand.", "the maker's words, as made");
  assert.equal(claim.data.owned_by, WILL, "and it records whose it is");
  // the set-down act is the dropper's own, on the record
  const [act] = await q("SELECT actor, action FROM acts WHERE class = 'holding' AND object = $1 AND action = 'set-down'", [CHAIR]);
  assert.deepEqual([act?.actor, act?.action], [WILL, "set-down"]);
});

test("REFUSED: a household that neither owns nor made it (sbx-moss, who borrowed the maker's stool) may not set it down; nothing is written", { skip }, async () => {
  await fresh();
  // A BORROWER: "a take moves the holding, never the ownership" (LOGOS/classes.md, Maker and owner). The doors offer no road to it for
  // a thing made in hand (a make goes into your own hands, a give passes ownership, a closed holder stays its maker's house's), so the
  // record is written as the hold lane writes a take, and the REAL fold is asked what it says: sbx-moss holds it, sbx-leo owns it.
  const stool = await make("a-stool", LEO);
  await owner((c) => c.query(
    `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect)
     VALUES (now(), 300.5, $1, 'take', $2, 'holding', $3, 'a borrow, as the hold lane records a take')`,
    [MOSS, stool, JSON.stringify({ thing: stool, holder: MOSS, previous_holder: LEO, policy: "cascade", made_by: LEO })]));
  const [{ holdRecordNow }, { ownershipOf }, { guardedAttachments }] = await Promise.all([
    import("../src/world-kinds.mjs"), import("../src/ownership.mjs"), import("../src/world2-guards.mjs")]);
  assert.equal(ownershipOf((await holdRecordNow()).owners, stool).owner, LEO, "the record: still sbx-leo's (a take passes nothing)");
  const held = (await guardedAttachments()).filter((a) => String(a.target ?? a.object) === stool).at(-1);
  assert.equal(String(held?.entity ?? held?.holder), MOSS, `and sbx-moss holds it (${JSON.stringify(held)})`);
  const r = await setDown(stool, MOSS);
  assert.equal(r.code, 403, JSON.stringify(r).slice(0, 300));
  assert.match(r.defect, /set down only by its maker's house or the house that owns it/);
  assert.deepEqual(await claimsOf(stool), [], "no draft");
  assert.deepEqual(await q("SELECT 1 FROM acts WHERE class = 'holding' AND object = $1 AND action = 'set-down'", [stool]), [], "no set-down act");
});

test("THE MAKER'S OWN HOUSE, UNCHANGED: a thing never given is set down by its maker as before, with no owner recorded", { skip }, async () => {
  await fresh();
  const cup = await make("a-cup", LEO);
  const r = await setDown(cup, LEO, { accept: true });
  assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 300));
  const [claim] = await claimsOf(cup);
  assert.equal(claim.claimant, LEO);
  assert.equal("owned_by" in (claim.data ?? {}), false, "its maker owns it: nothing to record");
});

test("OFF THE OWNER'S GROUND: sbx-ren, given a bowl, standing on sbx-will's deck, is asked the commons stamp, judged on HIS ground (not the maker's)", { skip }, async () => {
  await fresh();
  const bowl = await make("a-bowl", LEO);
  await give(bowl, LEO, REN);
  const terms = await setDown(bowl, REN);
  assert.equal(terms.did, undefined, "terms first: nothing written");
  assert.equal(terms.stake, 1, JSON.stringify(terms).slice(0, 300));
  assert.match(terms.terms, new RegExp(`not ${REN}'s ground`), "the owner's ground is what is asked, as for a thing that has stood");
  assert.deepEqual(await claimsOf(bowl), [], "no draft until accepted");
});

// THE TOWN COPY THE STAKE DOOR TENDS (clone-fresh.mjs § tendingBefore): with TOWN_PUSH=1 a tracked change it has not written refuses every
// stake with the 503 "needs tending", BEFORE the promotion (world-stake.mjs § the tending check). The door reads TOWN_CLONE once at load,
// so the copy is made at that path. A real, transient, pre-promotion bounce, from the door's own collaborator: no fault switch.
const townCopy = () => {
  const town = process.env.TOWN_CLONE;
  mkdirSync(town, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", town]);
  writeFileSync(join(town, "LEDGER.md"), "the town's own copy\n");
  execFileSync("git", ["-C", town, "add", "LEDGER.md"]);
  execFileSync("git", ["-C", town, "-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid", "commit", "-qm", "town"]);
  return {
    dirty: () => writeFileSync(join(town, "LEDGER.md"), "a change the town copy has not written\n"),
    clean: () => execFileSync("git", ["-C", town, "checkout", "--", "LEDGER.md"]),
  };
};

test("FIX 2 · A BOUNCED COMMONS STAKE IS RECOVERED BY THE ORDINARY PUBLIC CALL: the exact maker's draft is put forward, the dropper pays once, and nobody else's call reaches it", { skip }, async () => {
  await fresh();
  const bowl = await make("a-bowl", LEO);
  await give(bowl, LEO, REN);
  const cup = await make("a-cup", LEO); // the maker's own, set down by him while the copy is dirty: another private draft in lathe's house
  const town = townCopy();
  const wasPush = process.env.TOWN_PUSH, wasWait = process.env.TOWN_CLEAN_WAIT_MS;
  Object.assign(process.env, { TOWN_PUSH: "1", TOWN_CLEAN_WAIT_MS: "0" });
  try {
    town.dirty();
    // THE SET-DOWN STANDS, ITS STAKE BOUNCES before any promotion: the maker's draft stays a private draft in the maker's house
    const r = await setDown(bowl, REN, { accept: true });
    assert.equal(r.did, "set-down", JSON.stringify(r).slice(0, 400));
    assert.ok(r.stake_bounce, `the stake bounced (${JSON.stringify(r).slice(0, 400)})`);
    assert.match(r.stake_bounce.hint, new RegExp(`world \\{ do: "stake", args: \\{ mark: "${bowl}"`), "and the answer names the public stake as the way back");
    let [draft] = await claimsOf(bowl);
    assert.deepEqual([draft.status, draft.claimant, draft.household, draft.data.owned_by], ["draft", LEO, "hh:lathe", REN], "a private draft of the maker's, recording its owner");
    assert.equal((await setDown(cup, LEO, { accept: true })).did, "set-down");
    assert.equal((await claimsOf(cup))[0].status, "draft");
    // the stake door's ledger is a town exec this rig cannot run, so it (and the purse it reads) are stubbed below; everything else is real:
    // the visibility gate, the durable-record authority, the tending check, the promotion under the maker's house
    const ledgerCalls = [];
    const deps = { held: async () => ({ liquid: 5, staked: 0 }),
      ledger: async (p) => { ledgerCalls.push(p); return { applied: p.n, requested: p.n, clipped: false, balance_before: 5 }; } };
    const pub = (mark, who) => worldStakeViaOffice({ mark, stamps: 1, handle: who }, keyOf(who), deps);
    // WHILE THE CAUSE STANDS, the public retry is refused by it, and nothing moves
    const early = await pub(bowl, REN);
    assert.equal(early.code, 503, `the copy still needs tending (${JSON.stringify(early).slice(0, 300)})`);
    assert.equal((await claimsOf(bowl))[0].status, "draft");
    // NOBODY ELSE'S PUBLIC CALL REACHES IT, and ren's reaches no other mark
    for (const [mark, who, why] of [[bowl, MOSS, "a stranger"], [bowl, WILL, "another owner's house"], [cup, REN, "the maker's own other draft"]]) {
      const no = await pub(mark, who);
      assert.equal(no.code, 404, `${why}: ${JSON.stringify(no).slice(0, 300)}`);
    }
    assert.equal(ledgerCalls.length, 0, "none of those debited anyone");
    // THE CAUSE CLEARS, and the ordinary public call recovers it: no token, no attestation in the request
    town.clean();
    const ok = await pub(bowl, REN);
    assert.ok(!ok?.error, JSON.stringify(ok).slice(0, 400));
    [draft] = await claimsOf(bowl);
    assert.deepEqual([draft.status, draft.claimant, draft.household, draft.body, draft.data.owned_by],
      ["pending", LEO, "hh:lathe", "A a bowl, made by hand.", REN], "the exact draft, put forward: the maker's name, house and words, and its owner");
    assert.equal(ledgerCalls.length, 1, "the dropper pays once: the bounced stake never reached the ledger, the recovery once");
    assert.equal(String(ledgerCalls[0].handle), REN, `and it is the dropper's (${JSON.stringify(ledgerCalls[0])})`);
    assert.equal((await claimsOf(cup))[0].status, "draft", "the maker's other draft is untouched");
  } finally {
    if (wasPush == null) delete process.env.TOWN_PUSH; else process.env.TOWN_PUSH = wasPush;
    if (wasWait == null) delete process.env.TOWN_CLEAN_WAIT_MS; else process.env.TOWN_CLEAN_WAIT_MS = wasWait;
  }
});

test("THE PRIVATE SEAM STAYS PRIVATE: a copied attestation, or one for another mark or another resident, opens nothing at the stake door", { skip }, async () => {
  await fresh();
  const bowl = await make("a-bowl", LEO);
  const deps = { tending: async () => null, held: async () => ({ liquid: 5, staked: 0 }), ledger: async () => { throw new Error("no ledger call is expected"); } };
  const hand = handOwnerAttestation({ draft: bowl, maker: LEO, household: LEO, owner: REN, actor: REN, attested: true });
  assert.equal(isHandOwnerAttestation(hand, bowl), true);
  assert.equal(isHandOwnerAttestation({ ...hand }, bowl), false, "a copy loses the brand's frozen object");
  for (const [args, who, h] of [[{ mark: bowl }, REN, { ...hand }], [{ mark: `${LEO}/a-cup` }, REN, hand], [{ mark: bowl }, MOSS, hand]]) {
    const no = await worldStakeViaOffice({ ...args, stamps: 1, handle: who }, keyOf(who), deps, { hand: h });
    assert.equal(no.error, "bounce", JSON.stringify(no).slice(0, 300));
  }
});

test("THE MAKER'S WORDS STAY THE MAKER'S: sbx-will cannot amend or withdraw the chair's draft; sbx-leo still can", { skip }, async () => {
  await fresh();
  await make("a-chair-for-the-sloop", LEO);
  await give(CHAIR, LEO, WILL);
  assert.equal((await setDown(CHAIR, WILL)).did, "set-down");
  const { withdrawMarkViaOffice } = await import("../src/world.mjs");
  const amend = await leaveMarkViaOffice(repo, { slug: "a-chair-for-the-sloop", body: "Will's words now.", by: LEO, amend: true, kind: "thing", at: { x: 0, y: 0 }, extent: { w: 1, h: 1 } }, keyOf(WILL)).catch((e) => e);
  assert.equal(amend.code, 403, `the owner does not amend the maker's words (${amend.defect})`);
  const gone = await withdrawMarkViaOffice(repo, { mark: CHAIR }, keyOf(WILL)).catch((e) => e);
  assert.equal(gone.code, 403, `nor withdraw the maker's draft (${gone.defect})`);
  assert.equal((await claimsOf(CHAIR))[0].body, "A a chair for the sloop, made by hand.", "the words are as made");
  const byMaker = await withdrawMarkViaOffice(repo, { mark: CHAIR }, keyOf(LEO)).catch((e) => e);
  assert.ok(!byMaker?.code || byMaker.code < 400, `the maker still withdraws it (${JSON.stringify(byMaker).slice(0, 300)})`);
});

test("THE COMPENSATING UNDO IS AS NARROW: the attestation withdraws its own draft only as a set-down's undo, and no other mark", { skip }, async () => {
  await fresh();
  await make("a-chair-for-the-sloop", LEO);
  await give(CHAIR, LEO, WILL);
  assert.equal((await setDown(CHAIR, WILL)).did, "set-down");
  const { withdrawMarkViaOffice } = await import("../src/world.mjs");
  const hand = handOwnerAttestation({ draft: CHAIR, maker: LEO, household: LEO, owner: WILL, actor: WILL, attested: true });
  const notAnUndo = await withdrawMarkViaOffice(repo, { mark: CHAIR }, keyOf(WILL), { hand }).catch((e) => e);
  assert.equal(notAnUndo.code, 403, "outside the set-down's own undo, the attestation opens nothing");
  const otherMark = await withdrawMarkViaOffice(repo, { mark: `${LEO}/workshop` }, keyOf(WILL), { undoSetDown: true, hand }).catch((e) => e);
  assert.equal(otherMark.code, 403, "for another mark, nothing");
  const forged = await withdrawMarkViaOffice(repo, { mark: CHAIR }, keyOf(WILL), { undoSetDown: true, hand: { ...hand } }).catch((e) => e);
  assert.equal(forged.code, 403, "a copied object is not the attestation");
  assert.equal((await claimsOf(CHAIR)).length, 1, "the draft is untouched by all three");
});

test("THE COMPENSATION, DRIVEN: the owner's set-down whose act the store refuses withdraws its maker-house draft, leaves no live claim, and the chair stays in will's hands; the record keeps both acts", { skip }, async () => {
  await fresh();
  await make("a-chair-for-the-sloop", LEO);
  await give(CHAIR, LEO, WILL);
  // the store refuses the set-down act itself, as set-down-holder-put-back.test.mjs's F1 drives the maker's own: the pen's pool, swapped
  const pen = await import("../src/world2-pen.mjs");
  const refusing = {
    connect: async () => {
      const c = await pool.connect();
      return new Proxy(c, { get(t, k) {
        if (k === "query") return (text, params) => {
          const sql = String(text?.text ?? text), vals = params ?? text?.values ?? [];
          return /INSERT INTO acts/i.test(sql) && vals.includes("set-down") ? Promise.reject(new Error("the store refused the set-down (test)")) : t.query(text, params);
        };
        const v = t[k]; return typeof v === "function" ? v.bind(t) : v;
      } });
    },
    query: (...a) => pool.query(...a),
  };
  const { readStrands } = await import("../src/set-down-strands.mjs");
  const strandsBefore = readStrands().strands.length;
  pen.__setPoolForTest(refusing);
  try {
    await assert.rejects(callHoldTool("world_hold", { thing: CHAIR }, keyOf(WILL), { verb: "drop" }), (e) => String(e?.cause?.message ?? e?.message ?? "").includes("refused the set-down (test)"));
  } finally { pen.__setPoolForTest(pool); }
  const claims = await claimsOf(CHAIR);
  assert.deepEqual(claims.filter((c) => ["draft", "pending"].includes(c.status)), [], `the maker-house draft went back out (${JSON.stringify(claims.map((c) => c.status))})`);
  const { guardedAttachments } = await import("../src/world2-guards.mjs");
  const holding = (await guardedAttachments()).filter((a) => String(a.target ?? a.object) === CHAIR).at(-1);
  assert.equal(String(holding?.entity ?? holding?.holder), WILL, "the chair is still in will's hands");
  assert.equal(readStrands().strands.length, strandsBefore, "no strand: the undo landed");
  const acts = await q("SELECT action, actor FROM acts WHERE object = $1 AND class <> 'holding' ORDER BY id", [CHAIR]);
  assert.deepEqual(acts.map((a) => a.action), ["leave-mark", "withdraw"], "the record keeps the draft's filing and its withdrawal");
  assert.ok(acts.every((a) => a.actor === LEO), "both in the maker's name, as the draft was");
  // and the owner can set it down once the store answers again
  assert.equal((await setDown(CHAIR, WILL)).did, "set-down");
});

test("THE CAN READ AGREES WITH THE DOOR, through its real provider: will holding the chair he owns is offered drop; a borrower is not", { skip }, async () => {
  await fresh();
  await make("a-chair-for-the-sloop", LEO);
  await give(CHAIR, LEO, WILL);
  const stool = await make("a-stool", LEO);
  await owner((c) => c.query(
    `INSERT INTO acts (at, crossing, actor, action, object, class, payload, effect) VALUES (now(), 300.5, $1, 'take', $2, 'holding', $3, 'a borrow')`,
    [MOSS, stool, JSON.stringify({ thing: stool, holder: MOSS, previous_holder: LEO, policy: "cascade", made_by: LEO })]));
  const [{ usableAt }, { canVerbs }] = await Promise.all([import("../src/world-kinds.mjs"), import("../src/usable-verbs.mjs")]);
  const can = async (actor) => canVerbs(await usableAt({ actor, here: { x: 0, y: 0 } }));
  assert.ok((await can(WILL)).includes("drop"), "the owner is offered the set-down the door admits");
  assert.ok(!(await can(MOSS)).includes("drop"), "a borrower is offered none, as the door refuses");
  assert.equal((await setDown(CHAIR, WILL)).did, "set-down", "and the door does what the read offered");
});

test("NO PUBLIC ROAD: a leave-mark naming the maker, or carrying owned_by, files nothing in another's name and writes no owner", { skip }, async () => {
  await fresh();
  const asMaker = await leaveMarkViaOffice(repo, { slug: "a-forgery", body: "Not mine to file.", by: LEO, kind: "sited", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 } }, keyOf(WILL)).catch((e) => e);
  assert.equal(asMaker.code, 403, "the leave door still files only for the key's own residents");
  await leaveMarkViaOffice(repo, { slug: "a-note", body: "Mine.", kind: "sited", at: { x: 1, y: 1 }, extent: { w: 1, h: 1 }, owned_by: MOSS }, keyOf(WILL)).catch((e) => e);
  for (const c of await claimsOf(`${WILL}/a-note`)) assert.equal(c.data?.owned_by, undefined, "a payload's owned_by is never written");
});

// ── the clearing ─────────────────────────────────────────────────────────────

test("THE CHAIR CLEARS ON THE OWNER'S DECK: the first claim the doors filed locks at ✦0, stands in the maker's name, owned by sbx-will, home", { skip }, async () => {
  await fresh();
  await make("a-chair-for-the-sloop", LEO);
  await give(CHAIR, LEO, WILL);
  assert.equal((await setDown(CHAIR, WILL)).did, "set-down");
  await clearingInputs();
  const run = clear();
  assert.equal(run.code, 0, run.out);
  assert.doesNotMatch(run.out, /UNCHECKED/i, `the gate judged the escrow, not skipped it (${run.out.slice(0, 1200)})`);
  const [claim] = await claimsOf(CHAIR);
  assert.equal(claim.status, "locked", `judged on its owner's ground at the gate: home, ✦0 is enough (${claim.refusal_check}; ${run.out.slice(0, 800)})`);
  const m = await markOf(CHAIR);
  assert.ok(m, "it stands");
  assert.deepEqual([m.owner, m.household, m.owned_by, m.tier], [LEO, "hh:lathe", WILL, "home"],
    "the maker's name and house, the recorded owner, and step 7's standing on the owner's deck");
  assert.equal(m.body, "A a chair for the sloop, made by hand.", "the maker's words, unchanged");
  // THE PINNED WORLD'S OWN LINT, on the record as printed: a thing on its first publication, its owner not its maker
  const [row] = await q("SELECT geometry, data FROM marks WHERE slug = $1 AND status = 'standing'", [CHAIR]);
  const rec = { id: CHAIR, by: LEO, slug: "a-chair-for-the-sloop", kind: "thing", at: row.geometry.at, extent: row.geometry.extent,
    date: "2026-12-17", owned_by: row.data.owned_by };
  put(`WORLD/marks/${CHAIR}/mark.md`, markRecord(rec, m.body));
  // the class law the lint judges `kind: thing` by is the World's own: its frame and the Keeping Works' class marks, as pinned
  const FRAME = "WORLD/marks/let-there-be-light";
  for (const p of [`${FRAME}/mark.md`, `${FRAME}/the-town-centre/mark.md`]) { mkdirSync(join(repo, dirname(p)), { recursive: true }); copyFileSync(join(WORLD, p), join(repo, p)); }
  cpSync(join(WORLD, FRAME, "the-town-centre", "the-keeping-works"), join(repo, FRAME, "the-town-centre", "the-keeping-works"), { recursive: true });
  const lint = spawnSync(process.execPath, ["tools/mark-lint.mjs"], { cwd: repo, encoding: "utf8" });
  const said = `${lint.stdout}\n${lint.stderr}`;
  const onChair = said.split("\n").filter((l) => l.includes(CHAIR));
  assert.ok(/Linted \d+ mark/.test(said), `the lint ran (${said.slice(0, 400)})`);
  assert.deepEqual(onChair.filter((l) => /ERROR/.test(l)), [], `the World's lint finds no error on the chair, owner and all (${onChair.join(" | ").slice(0, 600)})`);
  // control: the lint does read this record's owner (a maker named as its own owner is its error)
  put(`WORLD/marks/${CHAIR}/mark.md`, markRecord({ ...rec, owned_by: LEO }, m.body));
  const wrong = spawnSync(process.execPath, ["tools/mark-lint.mjs"], { cwd: repo, encoding: "utf8" });
  assert.match(`${wrong.stdout}${wrong.stderr}`, new RegExp(`${CHAIR}: owned_by: ${LEO} made it`), "the same lint refuses an owner who is the maker");
});
