// stamp-path-writers.test.mjs — EVERY STAMP WRITER LANDS THROUGH THE STORE (POS-1309), on a real Postgres.
//
//   node --test test/stamp-path-writers.test.mjs
//
// Darko, 2026-12-08 (POS-1309/b): "finish the store path". With STAMP_LINES=store every supported successful stamp landing leaves
// the store's chain and its signed export at the same verified head, and the readers of that chain read the committed record.
// This file holds the pieces the rest of the suite does not:
//
//   THE LANDING      src/stamp-landing.mjs § landLedger, the one supported landing for lines a town verb wrote (tools/stamp-land.mjs,
//                    bug-stage-plan --land, the ferry's guard): it lands an append through the store with the switch on, and with
//                    the switch off it is the pen commit and the store is never touched (the switch is never turned on here); a
//                    ledger whose past moved, or a red verifier, lands nothing.
//   THE ONE WINDOW   git lands and the store's COMMIT then fails: the act is LANDED and UNRECORDED, at the helper and at its callers,
//                    never a plain success and never a refusal a caller would retry (and pay twice); a refusal before git stays a
//                    refusal; the store is behind until a --sync records the existing suffix, which then appears ONCE.
//   THE WARM READER  the public bug history's chain memo (post-history.mjs), warm at 72 paid stage stamps with gifts beside them,
//                    reads 77 after a stage line lands through the store, without the memo being reset (Lyra's regression).
//   THE CENSUS       every office file that writes stamp lines (or drives a town verb that does) is named below with how its lines
//                    land: through the store's seam, or written only and landed by a named caller, or only named. A new writer
//                    is red until it is classified; a lander that loses its seam is red.
//
// The ledgers here are signed by the town's own engine under a throwaway key; the stage lines are the real grammar
// (src/bugs.mjs § stagePaidOf), the stamps invented.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { NO_STORE, startStore } from "./helpers/embedded-store.mjs";
import { LANDED_UNRECORDED, landStamped, landStampedTold, stampedCommit, syncStampLinesVia, verifyStampLinesVia } from "../src/stamp-lines.mjs";
import { landLedger, ledgerAppendOf } from "../src/stamp-landing.mjs";
import { postPaymentsVia } from "../src/post-history.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLONE = join(ROOT, "town-clone");
const skip = existsSync(join(CLONE, "tools", "stamp-mint.mjs")) ? false : "no town-clone beside the office: the town's engine signs the fixtures";
const LEDGER = join("WHITE_PAGES", "stamp-ledger.md");

const tmp = tempDir("stamp-path-writers-");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const PRIV = privateKey.export({ type: "pkcs8", format: "pem" });
const PUB = publicKey.export({ type: "spki", format: "pem" });
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const GREEN = async () => ({ ok: true, problems: [] }); // the landing's verifier, for fixtures whose throwaway key the pins cannot know
let n = 0;

let engine, store, office, owner;
const ON = () => ({ ...process.env, STAMP_LINES: "store" });
const OFF = () => { const e = { ...process.env }; delete e.STAMP_LINES; return e; };

/** A town whose ledger holds `canonicals`, signed, committed and pushed to a bare origin beside it. */
function town(canonicals) {
  const dir = join(tmp, `town-${++n}`);
  mkdirSync(join(dir, "tools"), { recursive: true });
  mkdirSync(join(dir, "WHITE_PAGES"), { recursive: true });
  writeFileSync(join(dir, "tools", "stamp-pubkey.pem"), PUB);
  engine.appendSigned(dir, canonicals, PRIV);
  git(dir, "init", "-q", "-b", "main"); git(dir, "config", "core.autocrlf", "false");
  git(dir, "add", "-A"); git(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "seed");
  const origin = `${dir}.git`;
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  git(dir, "remote", "add", "origin", origin); git(dir, "push", "-q", "-u", "origin", "main");
  return dir;
}
const rules = (i) => `- 2026-07-0${1 + (i % 9)} · rules: stamps-v1-${i}`;
const stage = (date, handle, n, post, st) => `- ${date} · MINT → ${handle} · ${n} · for: post:${post}/${st} · by: the-town`;
const gift = (date, handle, n, slug) => `- ${date} · MINT → ${handle} · ${n} · for: gift:${slug} · by: keemin`;
const held = async () => Number((await office.query("SELECT count(*) n FROM stamp_lines")).rows[0].n);
const exported = (dir) => engine.parseStampLedger(readFileSync(join(dir, LEDGER), "utf8")).length;
const originLedger = (dir) => execFileSync("git", ["-C", `${dir}.git`, "show", `main:${LEDGER.split("\\").join("/")}`], { encoding: "utf8" });
const sync = async (dir) => { await office.query("BEGIN"); try { const r = await syncStampLinesVia(office, dir, { engine }); await office.query("COMMIT"); return r; } catch (e) { await office.query("ROLLBACK"); throw e; } };
const reset = () => owner.query("DELETE FROM stamp_lines");

before(async () => {
  if (skip) return;
  engine = await import(pathToFileURL(join(CLONE, "tools", "stamp-mint.mjs")).href);
  store = await startStore({ db: "stamp_path_writers" }).catch((e) => ({ failed: e }));
  if (store.failed) return;
  office = await store.connect("office_api");
  owner = await store.connect("world2_owner");
  Object.assign(process.env, { WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), TOWN_PUSH: "1",
    BOT_NAME: "postmark-office[bot]", BOT_EMAIL: "office@postmark.invalid" });
  delete process.env.STAMP_LINES;
});
after(async () => {
  for (const c of [office, owner]) if (c) await c.end().catch(() => {});
  if (store?.stop) await store.stop();
  rmSync(tmp, { recursive: true, force: true });
});
const needStore = (t) => { if (skip) { t.skip(skip); return false; } if (store?.failed) assert.fail(`${NO_STORE}: ${store.failed.message}`); return true; };

// ── THE LANDING ──────────────────────────────────────────────────────────────

test("THE LANDING · with STAMP_LINES=store a town verb's lines land through the store: the store's head is the export's, on the town's main", async (t) => {
  if (!needStore(t)) return;
  await reset();
  const dir = town([rules(0), rules(1), rules(2)]);
  await sync(dir);
  engine.appendSigned(dir, [gift("2026-12-01", "ada", 5, "a-lantern")], PRIV); // what `stamp-mint.mjs --gift` writes: the file only
  assert.deepEqual(ledgerAppendOf(dir).appended?.length, 1);
  const out = await landLedger(dir, { message: "gift: a lantern for ada (by hand)", env: ON(), verify: GREEN, engine, log: () => {} });
  assert.equal(out.landed, true, JSON.stringify(out));
  assert.equal(out.through, "store");
  assert.equal(await held(), 4, "the store holds the line");
  assert.equal(exported(dir), 4);
  assert.match(originLedger(dir), /gift:a-lantern/, "and it is on the town's main");
  const v = await verifyStampLinesVia(office, dir, { engine, pubkeyPem: PUB });
  assert.deepEqual(v.problems, [], "the store's chain verifies and is its export byte for byte");
  assert.deepEqual(await landLedger(dir, { message: "again", env: ON(), verify: GREEN, engine, log: () => {} }), { landed: false, nothing: true }, "nothing new: nothing lands");
});

test("THE LANDING · with the switch OFF it is the pen commit, and the store is never written (the switch is never turned on here)", async (t) => {
  if (!needStore(t)) return;
  await reset();
  const dir = town([rules(0), rules(1)]);
  await sync(dir);
  engine.appendSigned(dir, [gift("2026-12-01", "ada", 5, "a-kettle")], PRIV);
  const out = await landLedger(dir, { message: "gift: a kettle (switch off)", env: OFF(), verify: GREEN, engine, log: () => {} });
  assert.deepEqual([out.landed, out.through], [true, "git"]);
  assert.match(originLedger(dir), /gift:a-kettle/);
  assert.equal(await held(), 2, "the store did not move: with the switch off nothing writes it");
});

test("THE LANDING · a ledger whose past moved, or a red verifier, lands nothing and records nothing", async (t) => {
  if (!needStore(t)) return;
  await reset();
  const dir = town([rules(0), rules(1)]);
  await sync(dir);
  // the past moved: the committed bytes are no longer a prefix of the disk's
  const path = join(dir, LEDGER);
  writeFileSync(path, readFileSync(path, "utf8").replace("stamps-v1-0", "stamps-v1-X"));
  const moved = await landLedger(dir, { message: "x", env: ON(), verify: GREEN, engine, log: () => {} });
  assert.equal(moved.landed, false);
  assert.match(moved.refused, /its past moved/);
  git(dir, "checkout", "--", LEDGER);
  // a red verifier
  engine.appendSigned(dir, [gift("2026-12-01", "ada", 5, "a-red-one")], PRIV);
  const red = await landLedger(dir, { message: "x", env: ON(), verify: async () => ({ ok: false, problems: ["line 3: invented red"] }), log: () => {} });
  assert.equal(red.landed, false);
  assert.match(red.refused, /stamp-verify is red .*invented red/);
  assert.equal(await held(), 2);
  assert.doesNotMatch(originLedger(dir), /a-red-one/, "nothing reached the town's main");
});

// ── THE ONE WINDOW: GIT LANDED, THE STORE'S COMMIT FAILED ────────────────────

test("THE ONE WINDOW · git lands and the store's COMMIT fails: LANDED and UNRECORDED at the helper and at its callers (never a success, never a refusal to retry); a pre-Git refusal stays a refusal; --sync records the existing suffix once", async (t) => {
  if (!needStore(t)) return;
  await reset();
  // a COMMIT-time failure for marked lines: a deferred constraint trigger, the store's own way to fail at COMMIT
  await owner.query(`CREATE OR REPLACE FUNCTION stamp_path_fail_at_commit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.canonical LIKE '%FAIL-AT-COMMIT%' THEN RAISE EXCEPTION 'invented COMMIT failure (POS-1309 fixture)'; END IF; RETURN NULL; END $$`);
  await owner.query(`CREATE CONSTRAINT TRIGGER stamp_path_fail_at_commit AFTER INSERT ON stamp_lines DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION stamp_path_fail_at_commit()`);
  const tip = (dir) => execFileSync("git", ["-C", `${dir}.git`, "rev-parse", "main"], { encoding: "utf8" }).trim();
  try {
    const dir = town([rules(0), rules(1), rules(2)]);
    await sync(dir);
    const acts = ["lamp", "kettle", "bell", "cup"].map((s, i) => gift(`2026-12-0${2 + i}`, "ada", 7, `FAIL-AT-COMMIT-${s}`));
    const opts = (said) => ({ env: ON(), engine, log: (l) => said.push(l) });

    // THE HELPER: the act's commit is on the town's main, and the answer is neither a sha (a success) nor a refusal
    engine.appendSigned(dir, [acts[0]], PRIV);
    const said = [];
    const thrown = await stampedCommit(dir, [join(dir, LEDGER)], "gift: a lamp", opts(said)).then(() => null, (e) => e);
    assert.equal(thrown?.pen, LANDED_UNRECORDED, "stampedCommit never answers this window as a plain success");
    assert.equal(thrown.commit, tip(dir), "it carries the commit that landed, which is the town's main");
    assert.match(thrown.hint, /do NOT retry/);
    assert.match(said.join("\n"), /LANDED, NOT RECORDED: commit [0-9a-f]{40} .*invented COMMIT failure.* nothing is appended or paid again/);
    assert.equal(await held(), 3, "the store is behind its export by the one line");

    // landStamped (the door execs' seam) never turns the window into the `{ error }` a door would answer as not-landed
    engine.appendSigned(dir, [acts[1]], PRIV);
    const viaDoorSeam = await landStamped(dir, [join(dir, LEDGER)], "gift: a kettle", opts([])).then((v) => ({ value: v }), (e) => ({ thrown: e }));
    assert.equal(viaDoorSeam.thrown?.pen, LANDED_UNRECORDED, `not a refusal and not a success: ${JSON.stringify(viaDoorSeam.value ?? null)}`);
    assert.equal(viaDoorSeam.thrown.commit, tip(dir));

    // a caller that names the window: landed, with the unrecorded store said
    engine.appendSigned(dir, [acts[2]], PRIV);
    const told = await landStampedTold(dir, [join(dir, LEDGER)], "gift: a bell", opts([]));
    assert.deepEqual(Object.keys(told), ["unrecorded"]);
    assert.deepEqual([told.unrecorded.code, told.unrecorded.commit], [LANDED_UNRECORDED, tip(dir)]);

    // THE ACTUAL CALLER of stamp-land, bug-stage-plan --land and the ferry's guard: landed, through git, and unrecorded
    engine.appendSigned(dir, [acts[3]], PRIV);
    const landed = await landLedger(dir, { message: "gift: a cup (by hand)", env: ON(), verify: GREEN, engine, log: () => {} });
    assert.deepEqual([landed.landed, landed.through, landed.commit, landed.unrecorded?.code], [true, "git", tip(dir), LANDED_UNRECORDED],
      "never `through: store`: the store did not record it");
    assert.equal(await held(), 3, "four acts landed, none recorded: the store is behind by exactly those four lines");

    // A PRE-GIT REFUSAL STAYS A REFUSAL: the town's remote refuses the push, so nothing lands and nothing is recorded
    await owner.query("DROP TRIGGER stamp_path_fail_at_commit ON stamp_lines");
    const hook = join(`${dir}.git`, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'invented: the town refuses this push' >&2\nexit 1\n", { mode: 0o755 });
    const before = tip(dir);
    engine.appendSigned(dir, [gift("2026-12-06", "ada", 5, "refused-before-git")], PRIV);
    const refused = await landStampedTold(dir, [join(dir, LEDGER)], "gift: refused before git", opts([]));
    assert.ok(refused?.error && !refused.unrecorded, `a refusal, not the window: ${JSON.stringify(refused)}`);
    assert.equal(tip(dir), before, "nothing reached the town's main");
    assert.equal(await held(), 3, "and nothing was recorded: the store rolled back with the push");
    rmSync(hook);
    git(dir, "checkout", "--", LEDGER);

    // RECOVERY records the EXISTING signed suffix, once: nothing is appended or paid again
    assert.deepEqual(await sync(dir), { held: 3, inserted: 4 });
    for (const act of acts) {
      const inStore = (await office.query("SELECT count(*) n FROM stamp_lines WHERE canonical = $1", [act])).rows[0].n;
      const inExport = originLedger(dir).split("\n").filter((l) => l.startsWith(`${act} · sig:`)).length;
      assert.deepEqual([Number(inStore), inExport], [1, 1], `${act.slice(0, 60)}… is recorded once and exported once`);
    }
    assert.equal(exported(dir), 7);
    assert.deepEqual((await verifyStampLinesVia(office, dir, { engine, pubkeyPem: PUB })).problems, []);
  } finally {
    await owner.query("DROP TRIGGER IF EXISTS stamp_path_fail_at_commit ON stamp_lines");
    await owner.query("DROP FUNCTION IF EXISTS stamp_path_fail_at_commit()");
  }
});

// ── THE WARM READER: 72, THEN 77, GIFTS APART ────────────────────────────────

test("THE WARM READER · the bug history's chain memo, warm at 72 paid stage stamps with gifts beside them, reads 77 after a stage lands through the store, never reset", async (t) => {
  if (!needStore(t)) return;
  await reset();
  // lyra's history: 24 confirmed stages (2 each) and 8 reproduced (3 each) = 72, with three gifts (10 each) interleaved that are not stage pay
  const lines = [rules(0)];
  for (let i = 1; i <= 24; i++) {
    lines.push(stage("2026-10-01", "lyra", 2, `lyra/bug-${i}`, "confirmed"));
    if (i <= 8) lines.push(stage("2026-10-02", "lyra", 3, `lyra/bug-${i}`, "reproduced"));
    if (i % 8 === 0) lines.push(gift("2026-10-03", "lyra", 10, `thanks-${i}`));
  }
  const dir = town(lines);
  await sync(dir);
  const lyraTotal = (paid) => [...paid].filter(([k]) => k.startsWith("lyra/")).reduce((s, [, v]) => s + v, 0);
  // WARM: the memo has read the whole chain (this process's first read, or a later one: either way it is not reset below)
  const warm = await postPaymentsVia(office);
  assert.equal(warm.unavailable, null);
  assert.equal(lyraTotal(warm.paid), 72, "72 stage stamps, the three gifts apart");
  assert.ok(![...warm.paid.keys()].some((k) => k.includes("thanks")), "no gift is read as stage pay");
  // the tick pays bug-9's diagnosis: 5 more, landed through the store as the keep and bug-stage-plan --land land it
  engine.appendSigned(dir, [stage("2026-12-04", "lyra", 5, "lyra/bug-9", "diagnosed"), gift("2026-12-04", "lyra", 10, "thanks-again")], PRIV);
  const out = await landLedger(dir, { message: "mint: bug stage pass", env: ON(), verify: GREEN, engine, log: () => {} });
  assert.equal(out.through, "store");
  // the same memo, warm, never reset: the delta read finds the new head and reads only past it
  const after77 = await postPaymentsVia(office);
  assert.equal(lyraTotal(after77.paid), 77, "77: the new stage, read from the committed chain without resetting the memo");
  assert.equal(after77.paid.get("lyra/bug-9/diagnosed"), 5);
  assert.ok(![...after77.paid.keys()].some((k) => k.includes("thanks")), "and the gifts still apart");
});

// ── THE CENSUS ───────────────────────────────────────────────────────────────
//
// Every office file that writes stamp-ledger lines, or names a verb that does, and how its lines land. "lands": the file itself
// lands through the store's seam, and must keep naming it. "writes": it only writes (or plans) lines; `by` names the caller that
// lands them. "names": a comment, a reader, a runner or a report: no line is written here. CAN-FAIL: a writer added anywhere in
// src/, tools/, world2/tools/ or deploy/ without a row is red; a "lands" row whose file no longer names the seam is red.

const APPENDS = /appendHouseKey\b|appendSigned\(|writeFirstIdeaSweep\(|signedRegistryLines\b|carryApply\b|clipApply\(|world(Stake|Unstake|TownReturn)Apply\(|--stage-mint|--stage-recredit|"--welcome"|--invite-mint|"--gift"|--quest-mint|--award-mint|--town-issuance|epoch-close|--meep-correction|"--first-idea"|town-tool\.mjs run stamp-mint\.mjs/;
const SEAM = /landStamped(Told)?\b|stampedCommit\b|landPlannedVia\b|landLedger\b|stamp-land\.mjs|stamp-mint-run|landPlannedMint\b|mintFromStore\b/;

const CENSUS = {
  // through the store's seam
  "deploy/office-keep.sh": { lands: "every store-mode candidate through stamp-mint-run --land (POS-1309); the raw commit is the switch-off road" },
  "deploy/postmark-ferry.service": { lands: "the store mint (stamp-mint-run --append); a dirty ledger before a catch-all commit through stamp-land.mjs" },
  "src/ballots-store.mjs": { lands: "stakes and vote mints with landPlannedVia, in the post's transaction" },
  "src/declare-exec.mjs": { lands: "the house's key line with landStamped (POS-1309)" },
  "src/event-sparks.mjs": { lands: "event stakes and returns with landPlannedVia" },
  "src/fund-exec.mjs": { lands: "the funding receipt with landStamped" },
  "src/gift-exec.mjs": { lands: "the gift with landStamped" },
  "src/join-bind.mjs": { lands: "the house's key line with landStamped (POS-1309)" },
  "src/month-close.mjs": { lands: "the close's rows with planStampedCommit + landPlannedVia; refuses with the switch off" },
  "src/parcel-room-exec.mjs": { lands: "the parcel burn with landStamped" },
  "src/post-stake-exec.mjs": { lands: "post stakes with landStamped" },
  "src/pot-stake-exec.mjs": { lands: "pot stakes with landStamped" },
  "src/settle-join.mjs": { lands: "the house's key line with landStamped (POS-1309), door and keep settle-pass" },
  "src/stamp-landing.mjs": { lands: "landLedger: the supported landing for a town verb's lines (POS-1309)" },
  "src/town-return-exec.mjs": { lands: "town returns with landStamped" },
  "src/world-stake-exec.mjs": { lands: "world stakes with landStamped" },
  "tools/bug-stage-plan.mjs": { lands: "a hand-run pass with --land (landLedger, POS-1309); the tick lands its own" },
  "tools/convert-idea-marks.mjs": { lands: "stake carries with landStamped" },
  "tools/move-resident.mjs": { lands: "the key line with stampedCommit, the default commit (POS-1309)" },
  "tools/post-award-plan.mjs": { lands: "award mints with landStamped" },
  "tools/quest-pay-plan.mjs": { lands: "quest mints with landStamped" },
  "tools/rekey-household.mjs": { lands: "the re-key lines with landStamped (POS-1309)" },
  "tools/stamp-land.mjs": { lands: "the operator's landLedger CLI (POS-1309)" },
  "world2/tools/stamp-mint-run.mjs": { lands: "mints with mintFromStore / landPlannedMint, the store committing last" },
  // written here, landed by a named caller
  "deploy/invite-pass.mjs": { writes: "invite mints on the keep's snapshot", by: "deploy/office-keep.sh" },
  "deploy/welcome-pass.mjs": { writes: "welcome mints on the keep's snapshot", by: "deploy/office-keep.sh" },
  "src/first-idea-sweep.mjs": { writes: "first-idea mints", by: "src/town-bridge.mjs (the drain's first-idea commit)" },
  "src/house-key.mjs": { writes: "appendHouseKey, the key line helper", by: "each admission and key road above (and src/town-bridge.mjs for the drain)" },
  "src/ledger-pen.mjs": { writes: "signedRegistryLines: signs, appends nothing", by: "its callers" },
  "src/post-stake-engine.mjs": { writes: "carryApply and post stake lines", by: "src/post-stake-exec.mjs, tools/convert-idea-marks.mjs" },
  "src/town-drain.mjs": { writes: "the drain's key lines", by: "src/town-bridge.mjs (the drain's commit)" },
  "src/town-bridge.mjs": { lands: "the drain's commit and the first-idea commit with stampedCommit (POS-1309; landed-unrecorded named in stamp_unrecorded)" },
  "src/town-return.mjs": { writes: "worldTownReturnApply", by: "src/town-return-exec.mjs" },
  "tools/stamp-sandbox-script.mjs": { writes: "the sandbox's scripted events", by: "the sandbox's own throwaway clone (no remote, nothing pushes)" },
  "tools/stamp-sandbox.mjs": { writes: "the sandbox", by: "its throwaway clone (no remote, nothing pushes)" },
  // only named
  "deploy/postmark-paypal-watch.service": { names: "the watcher's docs (it lands through src/fund-exec.mjs)" },
  "deploy/postmark-stripe-watch.service": { names: "the watcher's docs (it lands through src/fund-exec.mjs)" },
  "src/bugs.mjs": { names: "the stage ladder's comments and readers" },
  "src/fund.mjs": { names: "the funding plan's comments (fund-exec lands)" },
  "src/funding.mjs": { names: "the funding grammar's reader" },
  "src/invite-facts.mjs": { names: "the invite plan's reader" },
  "src/quest-standing.mjs": { names: "the quest evidence reader" },
  "src/town-tool.mjs": { names: "the pinned town-tool runner's list (its callers land)" },
  "src/usdc-witness.mjs": { names: "the witness's comments (fund-exec lands)" },
  "tools/funding-report.mjs": { names: "a report" },
  "tools/month-close.mjs": { names: "the close's CLI (src/month-close.mjs lands)" },
  "tools/paypal-watch.mjs": { names: "the watcher (src/fund-exec.mjs lands)" },
  "tools/stripe-watch.mjs": { names: "the watcher (src/fund-exec.mjs lands)" },
  "tools/town-pins.mjs": { names: "the pin list of town tools" },
};

function sourceFiles() {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) { if (rel !== "src/town-pins") walk(rel); continue; }
      if (/\.(mjs|sh|service)$/.test(e.name)) out.push(rel);
    }
  };
  for (const d of ["src", "tools", "world2/tools", "deploy"]) if (existsSync(join(ROOT, d)) && statSync(join(ROOT, d)).isDirectory()) walk(d);
  return out.sort();
}

test("THE CENSUS · every office file that writes stamp lines is named with how they land; every lander still names the store's seam", () => {
  const writers = sourceFiles().filter((f) => APPENDS.test(readFileSync(join(ROOT, f), "utf8")));
  const unnamed = writers.filter((f) => !CENSUS[f]);
  assert.deepEqual(unnamed, [], "a stamp writer the census does not name: say how its lines land (and land them through the store)");
  const stale = Object.keys(CENSUS).filter((f) => !writers.includes(f));
  assert.deepEqual(stale, [], "a census row whose file no longer writes or names stamp lines: take the row out");
  const lost = Object.entries(CENSUS).filter(([, c]) => c.lands).map(([f]) => f).filter((f) => !SEAM.test(readFileSync(join(ROOT, f), "utf8")));
  assert.deepEqual(lost, [], "a lander that no longer names the store's seam");
  for (const [f, c] of Object.entries(CENSUS)) {
    if (c.writes) assert.ok(c.by, `${f}: a writer names the caller that lands its lines`);
    if (c.writes && c.by.startsWith("src/") || c.by?.startsWith("deploy/")) {
      const lander = c.by.split(" ")[0].replace(/,$/, "");
      if (existsSync(join(ROOT, lander))) assert.ok(SEAM.test(readFileSync(join(ROOT, lander), "utf8")) || CENSUS[lander]?.writes, `${f}: its lander ${lander} names the seam`);
    }
  }
});
