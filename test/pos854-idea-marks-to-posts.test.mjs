// pos854-idea-marks-to-posts.test.mjs — the Think Tank's idea marks become their authors' idea posts (POS-854).
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --test test/pos854-idea-marks-to-posts.test.mjs
//
// THE RULING (Darko, 2026-11-16 22:44 EST, POS-844's sitting): "Oh, yeah, no consent chase. And the idea, stakes
// carry over, exactly, like you said." Each standing resident idea mark becomes its author's own idea post, its
// provenance kept, the author told; the escrow on the mark moves to the post with each staker's position intact.
//
// WHAT THESE PIN, over a scratch town (a real signed ledger, the town's own grammar and verifier) and a scratch
// world (a real git repo): the stake on a post is a ledger line, clipped like a mark's; the carry is conservative
// (nothing minted or lost, every handle's liquid stamps equal, the staked total equal) and is refused when its
// positions are not the ones a reviewer read; the plan keeps provenance, never cuts a body, leaves what it cannot
// carry whole standing, and finds its own posts on a rerun; the tool's dry run writes nothing, and its apply
// writes only the plan whose digest it was given.
//
// Synthetic handles, marks and posts throughout.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { townClone, NO_TOWN } from "./fixture-paths.mjs";
import { copyTownTools } from "./helpers/town-tools.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { pinTown } from "./helpers/pinned-town.mjs";
import { importTownTool } from "../src/town-tool.mjs";

const TOWN = townClone();
const skip = NO_TOWN && !TOWN ? "no town clone here" : false;
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const ident = ["-c", "user.name=fixture", "-c", "user.email=fixture@test.invalid"];

// ── the scratch town: a signed ledger the town's own tools wrote ─────────────
const ANA = "sbx-ana", BO = "sbx-bo", CY = "sbx-cy", MEEP = "sbx-meep";
const DAY = "2026-11-10";
let town, pem, keyFile, M;
const ledgerPath = () => join(town, "WHITE_PAGES", "stamp-ledger.md");
const entries = () => M.parseStampLedger(readFileSync(ledgerPath(), "utf8"));

if (!skip) {
  town = tempDir("pos854-town-");
  for (const h of [ANA, BO, CY]) {   // their rooms: the residents' roll the authors are read against (POS-2138)
    mkdirSync(join(town, "WHITE_PAGES", h), { recursive: true });
    writeFileSync(join(town, "WHITE_PAGES", h, "ADDRESS.md"), `# ${h}\n`);
  }
  copyTownTools(TOWN, town);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(join(town, "tools", "stamp-pubkey.pem"), publicKey.export({ type: "spki", format: "pem" }));
  pem = privateKey.export({ type: "pkcs8", format: "pem" });
  keyFile = join(tempDir("pos854-key-"), "stamp-key.pem");
  writeFileSync(keyFile, pem);
  execFileSync("git", ["init", "-q", "-b", "main", town]);
  process.env.TOWN_PINS_DIR = pinTown(town);   // the fixture town's own files, pinned to themselves (it has its own pubkey), as a box clone is
  M = await importTownTool(town, "stamp-mint.mjs");
}

/** A fresh ledger: gifts, then the stakes the carry will move. Rewrites the file whole (scratch only). */
function seed({ extra = [] } = {}) {
  writeFileSync(ledgerPath(), "");
  const gift = (handle, n) => M.giftLine({ date: "2026-09-01", handle, n, slug: `seed-${handle}`, by: "the-town" });
  const lines = [M.rulesLine("2026-06-12"), gift(ANA, 100), gift(BO, 100), gift(CY, 100),
    M.worldStakeLine({ date: DAY, handle: ANA, mark: "sbx-ana/m1", n: 3, via: "api" }),
    M.worldStakeLine({ date: DAY, handle: BO, mark: "sbx-ana/m1", n: 2, via: "api" }),
    M.worldStakeLine({ date: DAY, handle: ANA, mark: "sbx-ana/m2", n: 1, via: "api" }),
    M.worldStakeLine({ date: DAY, handle: CY, mark: "sbx-cy/other", n: 7, via: "api" }), ...extra];
  M.appendSigned(town, lines, pem);
  git(town, "add", "-A"); git(town, ...ident, "commit", "-q", "--allow-empty", "-m", "fixture ledger");
}
const bal = (h) => M.foldBalances(entries()).get(h) ?? 0;
const verify = () => spawnSync(process.execPath, [join(town, "tools", "stamp-verify.mjs"), "--repo", town], { encoding: "utf8" });

const ENG = await import("../src/post-stake-engine.mjs");

// ── the stake on a post, at the ledger ───────────────────────────────────────

test("a stake on a post is a ledger line, clipped to the staker's balance, and its position and escrow are the ledger's", { skip }, () => {
  seed();
  const before = bal(ANA);
  const r = ENG.postStakeApply(M, town, { handle: ANA, post: "sbx-ana/p1", n: 5, date: DAY }, pem);
  assert.deepEqual([r.applied, r.clipped, r.post_escrow_after, r.position_after], [5, false, 5, 5]);
  assert.equal(bal(ANA), before - 5, "the stamps left the staker's liquid balance");
  const state = ENG.postStakeState(M, entries());
  assert.deepEqual(state.positions.get("sbx-ana/p1|sbx-ana"), { n: 5, side: "for" });
  assert.equal(state.escrow.get("sbx-ana/p1"), 5);
  // the clip: ask for more than is held
  const big = ENG.postStakeApply(M, town, { handle: CY, post: "sbx-ana/p1", n: 5000, date: DAY }, pem);
  assert.deepEqual([big.requested, big.applied, big.clipped], [5000, bal(CY) + big.applied, true], "a stake past the balance is clipped to it, and says so");
  assert.equal(bal(CY), 0);
  const none = ENG.postStakeApply(M, town, { handle: CY, post: "sbx-ana/p1", n: 1, date: DAY }, pem);
  assert.equal(none.applied, 0); assert.match(none.reason, /no stamps free/, "an empty purse moves nothing and says why");
  assert.equal(verify().status, 0, `the town's verifier reads the ledger lawful: ${verify().stdout}${verify().stderr}`);
});

test("an unstake clips to the staker's OWN position, never another resident's", { skip }, () => {
  seed();
  ENG.postStakeApply(M, town, { handle: ANA, post: "sbx-ana/p1", n: 3, date: DAY }, pem);
  ENG.postStakeApply(M, town, { handle: BO, post: "sbx-ana/p1", n: 4, date: DAY }, pem);
  const r = ENG.postUnstakeApply(M, town, { handle: ANA, post: "sbx-ana/p1", n: 99, date: DAY }, pem);
  assert.deepEqual([r.applied, r.clipped, r.position_after], [3, true, 0], "ana takes out what she put in, no more");
  const state = ENG.postStakeState(M, entries());
  assert.equal(state.positions.get("sbx-ana/p1|sbx-bo").n, 4, "bo's stake stands: an unstake is the staker's own act");
  assert.equal(state.escrow.get("sbx-ana/p1"), 4);
  const stranger = ENG.postUnstakeApply(M, town, { handle: CY, post: "sbx-ana/p1", n: 1, date: DAY }, pem);
  assert.equal(stranger.applied, 0); assert.match(stranger.reason, /no stamps staked on/);
});

test("a meep's stake is refused, and a position stays on the side it was taken", { skip }, () => {
  seed({ extra: [M.rulesV2Line("2026-10-01", [MEEP])] });
  assert.throws(() => ENG.postStakeApply(M, town, { handle: MEEP, post: "sbx-ana/p1", n: 1, date: DAY }, pem), (e) => e.code === 403 && /meep/.test(e.defect));
  // a position taken against cannot be added to for: the door never offers it, the engine still refuses
  M.appendSigned(town, [M.postStakeLine({ date: DAY, handle: BO, post: "sbx-ana/p1", n: 1, side: "against", via: "api" })], pem);
  assert.throws(() => ENG.postStakeApply(M, town, { handle: BO, post: "sbx-ana/p1", n: 1, date: DAY }, pem), (e) => e.code === 409 && /one side/.test(e.defect));
});

// ── the carry: nothing minted, nothing lost, nothing moved that was not read ─

test("THE CARRY moves each staker's escrow from the mark to the post, whole: balances equal, staked total equal, the town's verifier lawful", { skip }, () => {
  seed();
  const before = M.foldBalances(entries());
  const r = ENG.carryApply(M, town, [{ mark: "sbx-ana/m1", post: "sbx-ana/p1" }, { mark: "sbx-ana/m2", post: "sbx-ana/p2" }],
    { date: DAY, expect: new Map([["sbx-ana/m1|sbx-ana", 3], ["sbx-ana/m1|sbx-bo", 2], ["sbx-ana/m2|sbx-ana", 1]]) }, pem);
  assert.equal(r.appended, 6, "a world-unstake and a post-stake for each of three positions");
  assert.deepEqual(r.moves.map((m) => [m.mark, m.handle, m.n]), [["sbx-ana/m1", "sbx-ana", 3], ["sbx-ana/m1", "sbx-bo", 2], ["sbx-ana/m2", "sbx-ana", 1]]);
  const after = M.foldBalances(entries());
  for (const h of [ANA, BO, CY]) assert.equal(after.get(h), before.get(h), `${h}'s liquid stamps are what they were`);
  assert.equal(after.get("MINT"), before.get("MINT"), "nothing minted");
  assert.equal(after.get("BURN") ?? 0, before.get("BURN") ?? 0, "nothing burned");
  const marks = M.foldWorldMarkPositions(entries());
  assert.equal(marks.get("sbx-ana/m1|sbx-ana"), undefined, "the mark holds no stake of ana's now");
  assert.equal(marks.get("sbx-cy/other|sbx-cy"), 7, "a stake on a mark nobody converted is untouched");
  const posts = ENG.postStakeState(M, entries());
  assert.deepEqual([...posts.positions].map(([k, v]) => [k, v.n, v.side]).sort(),
    [["sbx-ana/p1|sbx-ana", 3, "for"], ["sbx-ana/p1|sbx-bo", 2, "for"], ["sbx-ana/p2|sbx-ana", 1, "for"]], "each position is where it was, with its own n");
  assert.equal(r.proof.carried, 6);
  assert.deepEqual(r.proof.staked_before, { marks: 13, posts: 0 }); assert.deepEqual(r.proof.staked_after, { marks: 7, posts: 6 });
  assert.equal(verify().status, 0, `the town's verifier reads the carried ledger lawful: ${verify().stdout}${verify().stderr}`);
  // run again: nothing left on those marks, so nothing to carry
  assert.equal(ENG.carryApply(M, town, [{ mark: "sbx-ana/m1", post: "sbx-ana/p1" }], { date: DAY }, pem).appended, 0, "a rerun moves nothing");
});

test("the carry REFUSES positions that are not the ones the manifest read, and writes nothing", { skip }, () => {
  seed();
  const head = readFileSync(ledgerPath(), "utf8");
  assert.throws(() => ENG.carryApply(M, town, [{ mark: "sbx-ana/m1", post: "sbx-ana/p1" }], { date: DAY, expect: new Map([["sbx-ana/m1|sbx-ana", 3], ["sbx-ana/m1|sbx-bo", 9]]) }, pem),
    (e) => e.code === 409 && /not what the manifest read/.test(e.defect));
  assert.throws(() => ENG.carryApply(M, town, [{ mark: "sbx-ana/m1", post: "sbx-ana/p1" }], { date: DAY, expect: new Map([["sbx-ana/m1|sbx-ana", 3]]) }, pem),
    (e) => e.code === 409 && /does not list/.test(e.defect), "a staker the manifest never saw refuses it too");
  assert.equal(readFileSync(ledgerPath(), "utf8"), head, "a refused carry leaves the ledger byte for byte as it was");
});

// ── the plan ────────────────────────────────────────────────────────────────
const CONV = await import("../src/idea-mark-conversion.mjs");
const mk = (by, slug, body, over = {}) => ({ mark: `${by}/${slug}`, by, kind: "sited", date: "2026-10-01T00:00:00.000Z", body, path: `WORLD/marks/${by}/${slug}/mark.md`, ...over });
const meepLaw = () => M.meepChecker(M.parseLaws(entries()).laws);
const plan = (marks, over = {}) => CONV.planConversion({ marks, M, entries: entries(), date: DAY, isMeep: (h, d) => meepLaw()(h, d), ...over });

test("THE PLAN keeps each mark's provenance, mints an id that is not the mark's, and carries the stakes it read", { skip }, () => {
  seed();
  const p = plan([mk(ANA, "m1", "A lantern on the quay: the quay is dark after the late ferry."), mk(ANA, "m2", "Ring a bell.")]);
  assert.deepEqual([p.totals.planned, p.totals.to_create, p.totals.stamps_carried, p.totals.stake_positions], [2, 2, 6, 3]);
  const [a] = p.items;
  assert.equal(a.title, "A lantern on the quay"); assert.equal(a.post, "sbx-ana/a-lantern-on-the-quay");
  assert.notEqual(a.post, a.mark, "a post never takes the mark's id: the mark stands until the world half withdraws it");
  assert.deepEqual(a.stakes, [{ handle: ANA, n: 3 }, { handle: BO, n: 2 }]);
  assert.equal(a.origin.mark, "sbx-ana/m1"); assert.equal(a.origin.date, "2026-10-01T00:00:00.000Z");
  assert.equal(a.origin.body_sha256, createHash("sha256").update(a.body).digest("hex"), "the body is carried whole, and its digest is on the post");
  assert.deepEqual(p.proof.staked_after, { marks: 7, posts: 6 });
  assert.ok(p.proof.liquid.every((l) => l.before === l.after));
});

test("a mark it cannot carry whole stays standing, named: a body over the limit, a meep's, no title, an id that will not mint", { skip }, () => {
  seed({ extra: [M.rulesV2Line("2026-10-01", [MEEP])] });
  const long = "x".repeat(601);
  const p = plan([mk(ANA, "long", long), mk(MEEP, "mine", "A meep's thought."), mk(ANA, "cjk", "镇上该有一份路程册"), mk(ANA, "ok", "A fine idea. With a second sentence.")], { heldIds: new Set(["sbx-ana/cjk"]) });
  assert.deepEqual(p.items.map((i) => i.mark), ["sbx-ana/cjk", "sbx-ana/ok"], "only what can be carried whole is planned (a title with no letters takes its id from the mark's own slug, not a refusal)");
  const why = Object.fromEntries(p.problems.map((x) => [x.mark, x.reason]));
  assert.match(why["sbx-ana/long"], /601 characters.*not cut, not summarised/);
  assert.match(why["sbx-meep/mine"], /meep/);
  assert.equal(why["sbx-ana/cjk"], undefined);
});

test("ids are collision-safe offline and a rerun finds its own post by the mark it came from", { skip }, () => {
  seed();
  const marks = [mk(ANA, "a", "Same title. One"), mk(ANA, "b", "Same title. Two")];
  const p = plan(marks);
  assert.deepEqual(p.items.map((i) => i.post), ["sbx-ana/same-title", "sbx-ana/same-title-2"], "two marks with one title get two ids, in order");
  const held = plan(marks, { heldIds: new Set(["sbx-ana/same-title"]) });
  assert.deepEqual(held.items.map((i) => i.post), ["sbx-ana/same-title-2", "sbx-ana/same-title-3"], "an id a post or mark already holds is skipped");
  const again = plan(marks, { posts: new Map([["sbx-ana/a", "sbx-ana/same-title"], ["sbx-ana/b", "sbx-ana/same-title-2"]]), heldIds: new Set(["sbx-ana/same-title", "sbx-ana/same-title-2"]) });
  assert.deepEqual(again.items.map((i) => [i.post, i.state]), [["sbx-ana/same-title", "posted"], ["sbx-ana/same-title-2", "posted"]], "its own posts are found, never minted again");
  const sha = CONV.manifestSha(p, { ledgerHead: "h", ref: "r" });
  assert.equal(sha, CONV.manifestSha(plan(marks), { ledgerHead: "h", ref: "r" }), "the digest is stable");
  assert.notEqual(sha, CONV.manifestSha(plan([mk(ANA, "a", "Same title. One!"), marks[1]]), { ledgerHead: "h", ref: "r" }), "a changed body changes the digest");
  assert.notEqual(sha, CONV.manifestSha(p, { ledgerHead: "h2", ref: "r" }), "a moved ledger changes the digest");
});

test("each author gets one drafted notice naming every idea, its new id and the stamps that moved with it", { skip }, () => {
  seed();
  const p = plan([mk(ANA, "m1", "Lantern. Quay."), mk(ANA, "m2", "Bell. Ferry."), mk(BO, "z", "Solo. Idea.")]);
  assert.deepEqual(p.notices.map((n) => n.to), [ANA, BO]);
  const ana = p.notices[0];
  assert.match(ana.subject, /Your 2 ideas are now posts/);
  assert.match(ana.body, /sbx-ana\/m1/); assert.match(ana.body, /✦5 staked behind it moved with it/); assert.match(ana.body, /sbx-ana\/m2/);
  assert.equal(p.notices[1].subject, "Your idea is now a post");
});

// ── the world reader ────────────────────────────────────────────────────────

test("the reader takes the standing idea marks at a ref through git, leaves the class mark out, and names a predicate's parent", { skip }, () => {
  const world = tempDir("pos854-world-");
  const put = (path, fm, body) => { mkdirSync(join(world, path, ".."), { recursive: true }); writeFileSync(join(world, path), `---\n${fm}\n---\n\n${body}\n`); };
  execFileSync("git", ["init", "-q", "-b", "main", world]);
  put("WORLD/marks/sbx-ana/m1/mark.md", "kind: sited\nby: sbx-ana\ndate: 2026-10-01T00:00:00.000Z\nclass: idea", "A sited idea.");
  put("WORLD/marks/sbx-ana/not-an-idea/mark.md", "kind: sited\nby: sbx-ana\nclass: home", "A home.");
  put("WORLD/marks/the-town/the-parent/mark.md", "kind: sited\nby: the-town\nclass: home", "The parent.");
  put("WORLD/marks/the-town/the-parent/sbx-bo-claim/mark.md", "kind: predicated\nby: sbx-bo\nclass: idea", "A claim about the parent.");
  put("WORLD/marks/the-town/the-keeping-works/idea/mark.md", "kind: class\nby: the-town\nclass: idea", "The class itself.");
  git(world, "add", "-A"); git(world, ...ident, "commit", "-q", "-m", "w");
  const marks = CONV.readIdeaMarks({ worldClone: world, ref: "HEAD" });
  assert.deepEqual(marks.map((m) => [m.mark, m.kind, m.by, m.of ?? null]),
    [["sbx-ana/m1", "sited", "sbx-ana", null], ["sbx-bo/sbx-bo-claim", "predicated", "sbx-bo", "the-town/the-parent"]],
    "two ideas: the class mark is not an idea, a home is not an idea, and the predicate names the mark it stands under");
  assert.equal(marks[0].body, "A sited idea."); assert.equal(marks[0].date, "2026-10-01T00:00:00.000Z");
});

// ── the tool ────────────────────────────────────────────────────────────────

const TOOL = await import("../tools/convert-idea-marks.mjs");
const run = async (argv, deps = {}) => {
  const out = [], errs = [];
  const code = await TOOL.main(argv, { log: (s) => out.push(s), err: (s) => errs.push(s), env: { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: undefined, BOT_NAME: "fixture", BOT_EMAIL: "fixture@test.invalid", OFFICE_KEEP: undefined, INVOCATION_ID: undefined, IDEA_POSTS: "1" }, ...deps });
  return { code, text: out.join("\n"), err: errs.join("\n") };
};
const MARKS = () => [mk(ANA, "m1", "A lantern on the quay: dark after the ferry."), mk(ANA, "m2", "Ring a bell.")];
const STORE = () => ({ posts: new Map(), held: new Set() });   // a posts store that was read and holds nothing
const digestOf = (t) => /^digest: ([0-9a-f]{64})$/m.exec(t)[1];
const dir = (p) => join(tempDir("pos854-out-"), p);
const listOf = (...ids) => { const f = dir("list.txt"); writeFileSync(f, `${ids.join("\n")}\n`); return f; };
const LIST = listOf("sbx-ana/m1", "sbx-ana/m2");   // the chosen list the tests below carry: both of MARKS

test("THE DRY RUN writes nothing, signs nothing, and prints what it would do with its digest and the one command that applies it", { skip }, async () => {
  seed();
  const ledger = readFileSync(ledgerPath(), "utf8"), head = git(town, "rev-parse", "HEAD");
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town) });
  assert.equal(r.code, 0, r.err);
  assert.match(r.text, /2 idea mark\(s\) become their authors' idea posts \(2 to create, 0 already posted\)/);
  assert.match(r.text, /STAKES {2}2 mark\(s\) carry stamps: 3 position\(s\), ✦6 to carry/);
  assert.match(r.text, /PROOF .*staked before: marks 13, posts 0; after: marks 7, posts 6; 2 staker\(s\)' liquid stamps unchanged: yes; minted 0, burned 0/);
  assert.match(r.text, /make {2}sbx-ana\/m1 {2}→ {2}sbx-ana\/a-lantern-on-the-quay/);
  assert.match(r.text, /posts store: read \(0 idea post/); assert.doesNotMatch(r.text, /STILL TO DO|LEFT/);
  const off = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), env: { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: undefined, OFFICE_KEEP: undefined, IDEA_POSTS: undefined } });
  assert.equal(off.code, 0); assert.match(off.text, /STILL TO DO before the apply: idea posts are switched off here/, "the dry run names what the apply would stop at");
  assert.match(r.text, /NOTICES {2}1 drafted, none sent/);
  assert.match(r.text, /--apply --key .* --expect [0-9a-f]{64}/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), ledger, "the ledger is byte for byte what it was");
  assert.equal(git(town, "rev-parse", "HEAD"), head, "no commit");
});

test("the tool refuses to run from the tick, and an apply with no digest, no key or an existing receipt writes nothing", { skip }, async () => {
  seed();
  const base = ["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY];
  assert.equal((await run(base, { env: { OFFICE_KEEP: "1" } })).code, 2);
  assert.match((await run([...base, "--apply"], { marks: MARKS() })).err, /--apply needs --key/);
  assert.match((await run([...base, "--apply", "--key", keyFile], { marks: MARKS() })).err, /--apply needs --expect/);
  assert.match((await run([...base, "--apply", "--key", keyFile, "--expect", "x"], { marks: MARKS() })).err, /--apply needs --receipt/);
  const have = dir("receipt.json"); writeFileSync(have, "{}");
  assert.match((await run([...base, "--apply", "--key", keyFile, "--expect", "x", "--receipt", have], { marks: MARKS() })).err, /already exists/);
});

// ── POS-1674: the tick is refused by its own mark, and the operator's systemd-run unit is not ───────────────────────────────────────────
// deploy/office-keep.sh exports OFFICE_KEEP=1; systemd sets INVOCATION_ID on every unit, the operator's transient one included (DEPLOY.md's
// `systemd-run … -p EnvironmentFile=…` route). Every dependency below is a tripwire, so "refused before anything is read" is observed.
const TRIP = (what) => new Proxy({}, { get: (_, k) => { if (k === "then") return undefined; throw new Error(`the refused run touched ${what}.${String(k)}`); } });
const tripwires = () => ({ facts: TRIP("facts"), marks: TRIP("marks"), store: TRIP("store"),
  convert: async () => { throw new Error("the refused run converted"); }, carry: async () => { throw new Error("the refused run carried"); } });

test("POS-1674 · the keeping tick is refused before any fact, store, clone or writer is touched, whether or not systemd also set INVOCATION_ID", async () => {
  // no town clone exists at this path: the refusal comes before the clone is even looked for
  const base = ["--town", join(tempDir("pos1674-"), "no-town"), "--world", "unused", "--marks", LIST, "--date", DAY];
  for (const env of [{ OFFICE_KEEP: "1" }, { OFFICE_KEEP: "1", INVOCATION_ID: "0123456789abcdef0123456789abcdef" }]) {
    for (const argv of [base, [...base, "--apply", "--key", "k", "--expect", "x", "--receipt", "r"]]) {
      const r = await run(argv, { env, ...tripwires() });
      assert.equal(r.code, 2, `${JSON.stringify(env)} ${argv.includes("--apply") ? "apply" : "dry"}: ${r.err}`);
      assert.match(r.err, /refused — OFFICE_KEEP is set, so this is the keeping tick, and the conversion never runs from the tick.*Nothing read, nothing written\./);
    }
  }
  assert.equal(TOOL.scheduled({ OFFICE_KEEP: "1", INVOCATION_ID: "x" }), "OFFICE_KEEP is set, so this is the keeping tick");
});

test("POS-1674 · the operator's systemd-run unit (INVOCATION_ID set, OFFICE_KEEP absent) reaches the ordinary dry run, its id left as systemd set it", { skip }, async () => {
  seed();
  const ledger = readFileSync(ledgerPath(), "utf8"), head = git(town, "rev-parse", "HEAD");
  const env = { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: undefined, BOT_NAME: "fixture", BOT_EMAIL: "fixture@test.invalid",
    OFFICE_KEEP: undefined, INVOCATION_ID: "0123456789abcdef0123456789abcdef", IDEA_POSTS: "1" };
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { env, marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town) });
  assert.equal(r.code, 0, r.err);
  assert.equal(env.INVOCATION_ID, "0123456789abcdef0123456789abcdef", "the unit's id is not cleared to get past the guard");
  assert.match(r.text, /2 idea mark\(s\) become their authors' idea posts/);
  assert.match(r.text, /NOTICES {2}1 drafted, none sent/);
  assert.match(r.text, /--apply --key .* --expect [0-9a-f]{64}/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), ledger, "a dry run writes nothing");
  assert.equal(git(town, "rev-parse", "HEAD"), head, "no commit");
  assert.equal(TOOL.scheduled({ INVOCATION_ID: "x" }), null);
  // and the unit's apply keeps every prerequisite: no key, no digest, no receipt, an existing receipt, each refused by name, nothing made
  const made = [];
  const deps = { env, marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert: async (m) => { made.push(m.mark); return { existed: false }; } };
  const base = ["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY, "--apply"];
  assert.match((await run(base, deps)).err, /--apply needs --key/);
  assert.match((await run([...base, "--key", keyFile], deps)).err, /--apply needs --expect/);
  assert.match((await run([...base, "--key", keyFile, "--expect", "x"], deps)).err, /--apply needs --receipt/);
  const have = dir("receipt.json"); writeFileSync(have, "{}");
  assert.match((await run([...base, "--key", keyFile, "--expect", "x", "--receipt", have], deps)).err, /already exists/);
  const wrong = await run([...base, "--key", keyFile, "--expect", "0".repeat(64), "--receipt", dir("receipt.json")], deps);
  assert.equal(wrong.code, 1); assert.match(wrong.err, /not the plan that was reviewed/);
  assert.deepEqual(made, [], "the unit made no post past any of them");
});

test("THE APPLY writes only the plan whose digest it was handed: a wrong digest writes nothing; the right one makes the posts, carries the stakes, lands, and leaves a receipt", { skip }, async () => {
  seed();
  const facts = await TOOL.townFacts(town);
  const dry = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts });
  const digest = digestOf(dry.text);
  const ledger = readFileSync(ledgerPath(), "utf8");
  const receipt = dir("receipt.json");
  const made = [];
  const convert = async (m, o) => { made.push([m.mark, m.title, o.planned, o.hand, m.origin.mark]); return { existed: false, post: o.planned, act_id: made.length }; };
  const args = (expect) => ["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY, "--apply", "--key", keyFile, "--expect", expect, "--receipt", receipt];

  const wrong = await run(args("0".repeat(64)), { marks: MARKS(), store: STORE(), facts, convert });
  assert.equal(wrong.code, 1); assert.match(wrong.err, /not the plan that was reviewed/);
  assert.equal(made.length, 0, "a wrong digest made no post"); assert.equal(readFileSync(ledgerPath(), "utf8"), ledger, "…and moved no stamp"); assert.ok(!existsSync(receipt));

  const ok = await run(args(digest), { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert });
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(made.map((m) => [m[0], m[2], m[3], m[4]]), [["sbx-ana/m1", "sbx-ana/a-lantern-on-the-quay", "wright", "sbx-ana/m1"], ["sbx-ana/m2", "sbx-ana/ring-a-bell", "wright", "sbx-ana/m2"]],
    "each post is put up by the town's hand at the id the plan named, carrying the mark it was");
  const posts = ENG.postStakeState(M, entries());
  assert.equal(posts.escrow.get("sbx-ana/a-lantern-on-the-quay"), 5); assert.equal(posts.escrow.get("sbx-ana/ring-a-bell"), 1);
  assert.equal(M.foldWorldMarkPositions(entries()).get("sbx-ana/m1|sbx-bo"), undefined, "the mark's stake is gone from the mark");
  assert.equal(verify().status, 0, "the ledger is lawful after the carry");
  assert.match(git(town, "log", "-1", "--format=%s"), /^convert: 3 stake position\(s\) carried from idea marks to idea posts · ✦6 \(POS-854\)$/, "one commit, one carry");
  const rec = JSON.parse(readFileSync(receipt, "utf8"));
  assert.equal(rec.digest, digest); assert.equal(rec.notices_sent, 0); assert.equal(rec.notices_drafted.length, 1);
  assert.deepEqual([rec.stakes.proof.carried, rec.stakes.moves.length], [6, 3]);
  // a second apply of the same digest: the receipt exists, and the digest would differ anyway (the stakes moved)
  const again = await run(args(digest), { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert });
  assert.equal(again.code, 1);
});

test("an apply whose carry is refused makes no post and moves no stamp: the stakes are signed and passed before the first post (POS-2138)", { skip }, async () => {
  seed();
  const facts = await TOOL.townFacts(town);
  const digest = digestOf((await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts })).text);
  const ledger = readFileSync(ledgerPath(), "utf8");
  const refusing = () => { throw Object.assign(new Error("x"), { code: 409, defect: "the stakes moved", hint: "again" }); };
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY, "--apply", "--key", keyFile, "--expect", digest, "--receipt", dir("r.json")],
    { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert: async () => { throw new Error("a post was asked for"); }, carry: refusing });
  assert.equal(r.code, 1); assert.match(r.err, /the stakes were refused: the stakes moved.*No post is made, no stamp has moved/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), ledger);
});

// ── review round (Truey on 25cd34b0) ────────────────────────────────────────

test("THE GHOST PROBE: a post that already exists under another id than the plan's is never staked onto the plan's id; nothing moves", { skip }, async () => {
  seed();
  const facts = await TOOL.townFacts(town);
  const digest = digestOf((await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts })).text);
  const ledger = readFileSync(ledgerPath(), "utf8");
  // the real convertMarkToIdeaPost answers { existed: true, post: <the id it already holds> } for a mark that already has a post
  const convert = async (m) => ({ existed: true, post: `${m.by}/${m.mark.split("/")[1]}-existing`, mark: m.mark });
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY, "--apply", "--key", keyFile, "--expect", digest, "--receipt", dir("r.json")],
    { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert });
  assert.equal(r.code, 1, "the apply stops");
  assert.match(r.err, /already has the post sbx-ana\/m1-existing, and the plan named sbx-ana\/a-lantern-on-the-quay: no stamp is carried onto an id that is not the post/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), ledger, "no stamp moved: nothing is escrowed on an id with no post row");
  assert.equal(ENG.postStakeState(M, entries()).escrow.size, 0);
});

test("with the posts store unread the dry run and the apply are both refused, writing nothing: neither could say what is carried already", { skip }, async () => {
  seed();
  const facts = await TOOL.townFacts(town);
  const dry = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: null, facts });
  assert.equal(dry.code, 1); assert.match(dry.err, /the posts store must be read, by the dry run too/); assert.equal(dry.text, "");
  const ledger = readFileSync(ledgerPath(), "utf8");
  const made = [];
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY, "--apply", "--key", keyFile, "--expect", "0".repeat(64), "--receipt", dir("r.json")],
    { marks: MARKS(), store: null, facts: await TOOL.townFacts(town), convert: async (m, o) => { made.push(m.mark); return { post: o.planned }; } });
  assert.equal(r.code, 1); assert.match(r.err, /the posts store must be read/);
  assert.deepEqual(made, [], "no post made"); assert.equal(readFileSync(ledgerPath(), "utf8"), ledger);
});

test("a title with no letters mints its id from the mark's own slug (-2 while the mark holds it), keeps the author's words, and carries the place", { skip }, () => {
  seed();
  const cjk = mk(ANA, "the-road-book", "镇上该有一份路程册：每一户门朝哪边、到渡口多少步。", { at: { x: 293, y: -183 }, extent: { w: 1, h: 1 } });
  const pred = mk(BO, "a-claim", "A claim about the parent. More.", { kind: "predicated", of: "the-town/the-parent" });
  const held = { heldIds: new Set(["sbx-ana/the-road-book", "sbx-bo/a-claim", "sbx-ana/plain"]) };   // the marks themselves, as the store holds them
  const p = plan([cjk, pred, mk(ANA, "plain", "Plain. Words.")], held);
  assert.deepEqual(p.problems, [], "nothing is left standing");
  assert.match(plan([cjk]).problems[0].reason, /would take the mark's own id/, "a mark the store doesn't hold is refused, never given its own id twice");
  const [a, b, c] = p.items;
  assert.equal(a.post, "sbx-ana/the-road-book-2", "the mark's own slug is the base, and the mark holds the bare id");
  assert.equal(a.id_base, "the-road-book"); assert.equal(a.body, cjk.body, "the original words, whole");
  assert.deepEqual(a.place, { x: 293, y: -183 }); assert.deepEqual(a.origin.at, { x: 293, y: -183 }); assert.equal(a.origin.mark, "sbx-ana/the-road-book");
  assert.deepEqual(b.place, { mark: "the-town/the-parent" }, "a predicated idea stands on the mark it is about");
  assert.equal(c.place, undefined); assert.equal(c.id_base, undefined);
  assert.match(p.notices[0].body, /Where it stood is kept on the post/);
  const again = CONV.manifestSha(p, { ledgerHead: "h", ref: "r" });
  assert.notEqual(again, CONV.manifestSha(plan([{ ...cjk, at: { x: 1, y: 1 } }, pred, mk(ANA, "plain", "Plain. Words.")], held), { ledgerHead: "h", ref: "r" }), "the place is in the digest a reviewer read");
});

test("the dry run prints a TITLES list, mark → post title, before the apply", { skip }, async () => {
  seed();
  const r = await run(["--town", town, "--world", "unused", "--marks", LIST, "--date", DAY], { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town) });
  const block = r.text.slice(r.text.indexOf("TITLES"), r.text.indexOf("NOTICES"));
  assert.match(block, /sbx-ana\/m1 {2}→ {2}"A lantern on the quay"/); assert.match(block, /sbx-ana\/m2 {2}→ {2}"Ring a bell"/);
});

test("the reader takes a sited mark's place from its frontmatter", { skip }, () => {
  const f = CONV.parseMarkFile("---\nkind: sited\nby: a\ndate: 2026-10-01\nat: { x: 297, y: -176 }\nextent: { w: 2, h: 3 }\nclass: idea\n---\n\nBody.\n");
  assert.deepEqual([f.at, f.extent], [{ x: 297, y: -176 }, { w: 2, h: 3 }]);
});

// ── POS-1899: the run carries a chosen list and leaves every other mark as it stands ─────────────────────────────────────────────────────
// An invented world (a real git repo) and the scratch town's signed ledger. `store` stands in for the posts table: what `convert` makes, the
// next run reads, as the real one does (idea-store.mjs § convertMarkToIdeaPost is idempotent by the mark's id).

/** Five marks: three ideas with stamps behind them (seed's), one idea with none, one home; and the class mark itself. */
function inventedWorld(more = {}) {
  const world = tempDir("pos1899-world-");
  const put = (path, fm, body) => { mkdirSync(join(world, "WORLD/marks", path), { recursive: true }); writeFileSync(join(world, "WORLD/marks", path, "mark.md"), `---\n${fm}\n---\n\n${body}\n`); };
  execFileSync("git", ["init", "-q", "-b", "main", world]);
  put("sbx-ana/m1", "kind: sited\nby: sbx-ana\ndate: 2026-10-01T00:00:00.000Z\nclass: idea", "A lantern on the quay: dark after the ferry.");
  put("sbx-ana/m2", "kind: sited\nby: sbx-ana\ndate: 2026-10-02T00:00:00.000Z\nclass: idea", "Ring a bell.");
  put("sbx-cy/other", "kind: sited\nby: sbx-cy\ndate: 2026-10-03T00:00:00.000Z\nclass: idea", "The tide was kind today.");
  put("the-town/the-parent", "kind: sited\nby: the-town\nclass: home", "The parent.");
  put("the-town/the-parent/plain", "kind: predicated\nby: sbx-bo\ndate: 2026-10-04T00:00:00.000Z\nclass: idea", "A bench here.");
  put("the-town/idea", "kind: class\nby: the-town\nclass: idea", "The class itself.");
  for (const [id, body] of Object.entries(more)) put(id, `kind: sited\nby: ${id.split("/")[0]}\ndate: 2026-10-05T00:00:00.000Z\nclass: idea`, body);
  git(world, "add", "-A"); git(world, ...ident, "commit", "-q", "-m", "w");
  return world;
}
/** Everything a run could change, as bytes: the ledger, the town's head, and every file and the head of the world. */
const standing = (world) => ({ ledger: readFileSync(ledgerPath(), "utf8"), town: git(town, "rev-parse", "HEAD"), dirty: git(town, "status", "--porcelain"),
  world: git(world, "rev-parse", "HEAD"), files: git(world, "status", "--porcelain", "--ignored"), marks: git(world, "ls-files", "-s") });
/** One operator's run over that world: a dry run on the list, then the apply of its digest. */
function operator(world, { store = STORE(), dropsAt = null } = {}) {
  const made = [];
  const convert = async (m, o) => {
    if (store.posts.has(m.mark)) return { existed: true, post: store.posts.get(m.mark), mark: m.mark };
    store.posts.set(m.mark, o.planned); store.held.add(o.planned); made.push(m.mark);
    if (m.mark === dropsAt) throw Object.assign(new Error("x"), { defect: "the store's line dropped", hint: "" });   // made, and its answer lost
    return { existed: false, post: o.planned, act_id: made.length };
  };
  const base = (list) => ["--town", town, "--world", world, "--date", DAY, ...(list ? ["--marks", list] : [])];
  const dry = async (list) => run(base(list), { store, facts: await TOOL.townFacts(town) });
  const apply = async (list, expect, over = {}) => {
    const receipt = dir("receipt.json");
    const r = await run([...base(list), "--apply", "--key", keyFile, "--expect", expect, "--receipt", receipt], { store, facts: await TOOL.townFacts(town), convert, ...over });
    return { ...r, receipt };
  };
  return { made, store, dry, apply };
}
const stakesOn = (mark) => [...M.foldWorldMarkPositions(entries())].filter(([k]) => k.startsWith(`${mark}|`)).map(([k, n]) => [k.split("|")[1], n]).sort();

test("POS-1899 · only the listed mark is carried: every other mark, its stakes and its ledger lines are byte for byte what they were, and the stamps carried add up", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world);
  const before = standing(world), balances = M.foldBalances(entries());
  const dry = await op.dry(listOf("sbx-ana/m1"));
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.text, /LIST {4}1 of the 4 standing idea marks are on .*list\.txt; the other 3 stay as they are, with their stakes/);
  assert.doesNotMatch(dry.text, /sbx-ana\/m2|sbx-cy\/other|sbx-bo\/plain/, "no other mark is in the plan");
  assert.match(dry.text, /--marks \S*list\.txt --ref HEAD/, "the command it prints carries the same list");
  assert.deepEqual(standing(world), before, "the dry run wrote nothing");

  const list = listOf("sbx-ana/m1");
  const ok = await op.apply(list, digestOf(dry.text));
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(op.made, ["sbx-ana/m1"], "one post, the listed mark's");
  const now = standing(world);
  assert.ok(now.ledger.startsWith(before.ledger), "every line that stood in the ledger still stands, byte for byte, in its place");
  const added = now.ledger.slice(before.ledger.length).split("\n").filter(Boolean);
  assert.equal(added.length, 4, "two stakers: a stake out of the mark and one into the post for each, and not a line more");
  for (const l of added) { assert.match(l, /sbx-ana\/(m1|a-lantern-on-the-quay)/); assert.doesNotMatch(l, /sbx-ana\/m2|sbx-cy\/other|sbx-bo\/plain/); }
  assert.deepEqual([now.world, now.files, now.marks], [before.world, before.files, before.marks], "the world is untouched, the carried mark included");
  assert.deepEqual(stakesOn("sbx-ana/m2"), [[ANA, 1]]); assert.deepEqual(stakesOn("sbx-cy/other"), [[CY, 7]]);
  // the sums: what left the mark is what stands on the post, for each staker, and nobody's own stamps moved
  assert.deepEqual(stakesOn("sbx-ana/m1"), []);
  const posts = ENG.postStakeState(M, entries());
  assert.deepEqual([...posts.positions].map(([k, v]) => [k, v.n, v.side]).sort(), [["sbx-ana/a-lantern-on-the-quay|sbx-ana", 3, "for"], ["sbx-ana/a-lantern-on-the-quay|sbx-bo", 2, "for"]]);
  const after = M.foldBalances(entries());
  for (const h of [ANA, BO, CY, "MINT", "BURN"]) assert.equal(after.get(h) ?? 0, balances.get(h) ?? 0, `${h} is what it was`);
  assert.equal([...after.values()].reduce((a, n) => a + n, 0), [...balances.values()].reduce((a, n) => a + n, 0));
  assert.equal(verify().status, 0, "the town's verifier reads it lawful");
  const rec = JSON.parse(readFileSync(ok.receipt, "utf8"));
  assert.deepEqual([rec.marks_listed, rec.stakes.proof.carried, rec.posts.map((p) => p.mark)], [["sbx-ana/m1"], 5, ["sbx-ana/m1"]]);
});

test("POS-1899 · a second run of the same list changes nothing and names the mark; a second list then carries its own, and the whole still adds up", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world), list = listOf("sbx-ana/m1");
  const digest = digestOf((await op.dry(list)).text);
  assert.equal((await op.apply(list, digest)).code, 0);
  const once = standing(world);
  for (const r of [await op.dry(list), await op.apply(list, digest)]) {
    assert.equal(r.code, 1);
    assert.match(r.err, /1 on the list cannot be carried, so nothing is: sbx-ana\/m1: it is already carried: it is the post sbx-ana\/a-lantern-on-the-quay, and no stamp is left on the mark\. Nothing written/);
    assert.doesNotMatch(r.text, /digest:/, "no plan to apply is printed");
    assert.ok(!r.receipt || !existsSync(r.receipt), "no receipt");
  }
  assert.deepEqual(standing(world), once, "nothing moved, not a byte"); assert.deepEqual(op.made, ["sbx-ana/m1"], "no second post");
  // one carried mark on a longer list stops all of it
  const mixed = await op.dry(listOf("sbx-ana/m2", "sbx-ana/m1"));
  assert.equal(mixed.code, 1); assert.match(mixed.err, /sbx-ana\/m1: it is already carried/); assert.doesNotMatch(mixed.err, /sbx-ana\/m2:/);

  const rest = listOf("sbx-ana/m2", "sbx-cy/other");
  assert.equal((await op.apply(rest, digestOf((await op.dry(rest)).text))).code, 0);
  assert.deepEqual(op.made, ["sbx-ana/m1", "sbx-ana/m2", "sbx-cy/other"]);
  const escrow = ENG.postStakeState(M, entries()).escrow;
  assert.equal([...escrow.values()].reduce((a, n) => a + n, 0), 13, "3 + 2, then 1 + 7: all the stamps that stood on the three marks, and no more");
  assert.equal([...M.foldWorldMarkPositions(entries()).values()].reduce((a, n) => a + n, 0), 0);
  assert.equal(verify().status, 0);
});

test("POS-1899 · an id that is no mark, no idea mark, or there twice is refused by name before anything is written, and takes the good ones with it", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world), before = standing(world);
  const good = digestOf((await op.dry(listOf("sbx-ana/m1"))).text);
  const bad = listOf("sbx-ana/m1", "sbx-ana/m9", "not-an-id", "the-town/the-parent", "the-town/idea", "the-town/plain", "sbx-ana/m2", "sbx-ana/m2");
  for (const r of [await op.dry(bad), await op.apply(bad, good)]) {
    assert.equal(r.code, 1);
    assert.match(r.err, /6 on the list cannot be carried, so nothing is: /);
    assert.match(r.err, /sbx-ana\/m9: no mark stands under this id/);
    assert.match(r.err, /not-an-id: no mark stands under this id/);
    assert.match(r.err, /the-town\/the-parent: it is not an idea mark \(its kind is sited, its class home\)/);
    assert.match(r.err, /the-town\/idea: it is not an idea mark \(its kind is class, its class idea\)/);
    assert.match(r.err, /the-town\/plain: no mark stands under this id/, "a mark is named by its own author, not by the folder it stands in");
    assert.match(r.err, /sbx-ana\/m2: it is on the list twice/);
    assert.doesNotMatch(r.err, /sbx-ana\/m1:/); assert.doesNotMatch(r.text, /digest:/);
  }
  assert.deepEqual(standing(world), before); assert.deepEqual(op.made, []);
  // two idea marks under one id: the list cannot say which, so neither goes
  const two = CONV.chooseMarks({ list: ["sbx-ana/m1"], marks: [mk(ANA, "m1", "One."), mk(ANA, "m1", "Two.")] });
  assert.deepEqual(two.refused, [{ mark: "sbx-ana/m1", reason: "two marks answer to this id, so neither the list nor the stakes say which" }]);
  // …and so when the other is no idea at all: the stakes are kept by the id, and could be either's
  const twin = inventedWorld();
  mkdirSync(join(twin, "WORLD/marks/the-town/the-parent/m1"), { recursive: true });
  writeFileSync(join(twin, "WORLD/marks/the-town/the-parent/m1/mark.md"), "---\nkind: predicated\nby: sbx-ana\nclass: home\n---\n\nA home.\n");
  git(twin, "add", "-A"); git(twin, ...ident, "commit", "-q", "-m", "a twin");
  const r = await operator(twin).dry(listOf("sbx-ana/m1"));
  assert.equal(r.code, 1); assert.match(r.err, /sbx-ana\/m1: two marks answer to this id/);
});

test("POS-1899 · no list is a refusal, never \"all\": none given, no such file, or a file that names nothing", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world), before = standing(world);
  const empty = dir("empty.txt"); writeFileSync(empty, "\n# only a remark\n   \n");
  for (const [list, says] of [[null, /--marks <list> is required.*there is no "all"/], [dir("not-there.txt"), /--marks <list> is required and must exist/], [empty, /names no mark, and an empty list is never "all"/]]) {
    for (const r of [await op.dry(list), await op.apply(list, "0".repeat(64))]) {
      assert.equal(r.code, 1); assert.match(r.err, says); assert.equal(r.text, "", "nothing is planned");
    }
  }
  assert.deepEqual(standing(world), before); assert.deepEqual(op.made, []);
});

test("POS-1899 · a run that stopped before the stamps moved is finished by the next one, onto the posts it made", { skip }, async () => {
  seed();
  const world = inventedWorld(), list = listOf("sbx-ana/m1", "sbx-bo/plain");
  const store = STORE();
  const stops = operator(world, { store, dropsAt: "sbx-bo/plain" });
  const before = standing(world);
  const half = await stops.apply(list, digestOf((await stops.dry(list)).text));
  assert.equal(half.code, 1); assert.match(half.err, /the store's line dropped.*Posts made before it stand; no stamp has moved/);
  assert.deepEqual(stops.made, ["sbx-ana/m1", "sbx-bo/plain"]); assert.deepEqual(standing(world), before);

  const op = operator(world, { store });
  const again = await op.dry(list);
  assert.equal(again.code, 1); assert.match(again.err, /1 on the list cannot be carried, so nothing is: sbx-bo\/plain: it is already carried/, "the one with no stamps is finished, and named");
  const left = listOf("sbx-ana/m1");
  const dry = await op.dry(left);
  assert.match(dry.text, /have {2}sbx-ana\/m1 {2}→ {2}sbx-ana\/a-lantern-on-the-quay/);
  assert.equal((await op.apply(left, digestOf(dry.text))).code, 0);
  assert.deepEqual(op.made, [], "no second post"); assert.deepEqual(stakesOn("sbx-ana/m1"), []);
  assert.equal(ENG.postStakeState(M, entries()).escrow.get("sbx-ana/a-lantern-on-the-quay"), 5);
});

test("POS-1899 · the list file: remarks, blank lines, a BOM and Windows line ends are read past, and its order changes nothing", { skip }, async () => {
  assert.deepEqual(CONV.parseMarkList("\uFEFFsbx-ana/m1  # a lantern\r\n\r\n# thoughts stay\r\n  sbx-ana/m2\r\n"), ["sbx-ana/m1", "sbx-ana/m2"]);
  seed();
  const op = operator(inventedWorld());
  const one = digestOf((await op.dry(listOf("sbx-ana/m1", "sbx-ana/m2"))).text);
  assert.equal(digestOf((await op.dry(listOf("sbx-ana/m2", "sbx-ana/m1"))).text), one);
  assert.notEqual(digestOf((await op.dry(listOf("sbx-ana/m1"))).text), one, "a shorter list is another plan, so its digest cannot be applied to this one");
});

// ── POS-2138: what the run could have known stops it before the first post ───────────────────────────────────────────────────────────────

test("POS-2138 · every listed mark is judged first: an author missing from the roll, a meep's, a body too long and a mistyped id are all named in one refusal, and nothing is written", { skip }, async () => {
  seed({ extra: [M.rulesV2Line("2026-10-01", [MEEP])] });
  const world = inventedWorld({ "sbx-gone/last": "A gate by the mill.", "sbx-meep/mine": "A meep's wish.", "sbx-ana/long": "x".repeat(601) });
  const op = operator(world), before = standing(world);
  const good = digestOf((await op.dry(listOf("sbx-ana/m1"))).text);
  // the list whose LAST author is missing: the one a run would only have met after making the first post
  const list = listOf("sbx-ana/m1", "sbx-gone/last");
  for (const r of [await op.dry(list), await op.apply(list, good)]) {
    assert.equal(r.code, 1);
    assert.match(r.err, /1 on the list cannot be carried, so nothing is: sbx-gone\/last: "sbx-gone" is not a resident here\. Nothing written/);
    assert.doesNotMatch(r.text, /digest:/);
  }
  const all = await op.apply(listOf("sbx-gone/last", "sbx-meep/mine", "sbx-ana/m1", "sbx-ana/long", "sbx-ana/m9"), good);
  assert.match(all.err, /4 on the list cannot be carried/);
  for (const why of [/sbx-gone\/last: "sbx-gone" is not a resident/, /sbx-meep\/mine: sbx-meep is a meep/, /sbx-ana\/long: the body is 601 characters/, /sbx-ana\/m9: no mark stands/]) assert.match(all.err, why);
  assert.deepEqual(op.made, [], "no post"); assert.deepEqual(standing(world), before, "no stamp, and not a byte");
});

test("POS-2138 · a wrong key, a ledger already red, a receipt with nowhere to go and the switch off each stop the run before the first post", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world), list = listOf("sbx-ana/m1");
  const digest = digestOf((await op.dry(list)).text), before = standing(world);
  const args = (over = {}) => { const o = { key: keyFile, receipt: dir("receipt.json"), ...over };
    return ["--town", town, "--world", world, "--date", DAY, "--marks", list, "--apply", "--key", o.key, "--expect", digest, "--receipt", o.receipt]; };
  const made = [], convert = async (m) => { made.push(m.mark); return { post: "x" }; };
  const go = async (over, env = {}) => run(args(over), { store: op.store, facts: await TOOL.townFacts(town), convert, env: { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: undefined, OFFICE_KEEP: undefined, IDEA_POSTS: "1", ...env } });
  const wrongKey = join(tempDir("pos2138-key-"), "key.pem");
  writeFileSync(wrongKey, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }));
  const noKey = join(tempDir("pos2138-key-"), "key.pem"); writeFileSync(noKey, "not a key\n");
  for (const [r, says] of [
    [await go({ key: wrongKey }), /stamp-verify is red with the carry on the ledger.*SIGNATURE FAILS.*No post is made, no stamp has moved/],
    [await go({ key: noKey }), /the stakes were refused.*No post is made, no stamp has moved/],
    [await go({ receipt: join(tempDir("pos2138-"), "no-such-folder", "r.json") }), /no receipt could be written at .*its folder is not there/],
    [await go({}, { IDEA_POSTS: undefined }), /idea posts are switched off here.*Nothing written/],
  ]) { assert.equal(r.code, 1); assert.match(r.err, says); }
  assert.deepEqual(standing(world), before);

  // a ledger that is red before the carry (an unlawful line, signed): the run says so and makes nothing
  M.appendSigned(town, [M.worldUnstakeLine({ date: DAY, mark: "sbx-cy/other", handle: BO, n: 4 })], pem);
  git(town, "add", "-A"); git(town, ...ident, "commit", "-q", "-m", "a red ledger");
  assert.notEqual(verify().status, 0);
  const red = readFileSync(ledgerPath(), "utf8"), redDry = await op.dry(list);
  assert.equal(redDry.code, 1); assert.match(redDry.err, /stamp-verify is red before anything is carried/, "the dry run finds it too");
  // (the apply asked with the digest that ledger would have had: past the digest, the verifier still stops it)
  const facts = await TOOL.townFacts(town), plan_ = CONV.planConversion({ marks: CONV.readIdeaMarks({ worldClone: world }).filter((m) => m.mark === "sbx-ana/m1"), M, entries: facts.entries, date: DAY, roll: facts.roll });
  const r = await op.apply(list, CONV.manifestSha(plan_, { ledgerHead: facts.entries.at(-1).sig, ref: "HEAD" }), { convert });
  assert.equal(r.code, 1); assert.match(r.err, /stamp-verify is red with the carry on the ledger.*No post is made/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), red); assert.deepEqual(made, []);
});

test("POS-2138 · the stamps that land are the very bytes the verifier passed, and never onto a ledger that changed meanwhile", { skip }, async () => {
  seed();
  const world = inventedWorld(), op = operator(world), list = listOf("sbx-ana/m1");
  const digest = digestOf((await op.dry(list)).text), before = readFileSync(ledgerPath(), "utf8");
  let during = null;
  const meddled = await op.apply(list, digest, { convert: async (m, o) => { during = readFileSync(ledgerPath(), "utf8"); writeFileSync(ledgerPath(), `${during}\n`); return { post: o.planned }; } });
  assert.equal(during, before, "while the posts are made the ledger is as it was");
  assert.equal(meddled.code, 1); assert.match(meddled.err, /the ledger changed while the posts were made.*no stamp has moved/);
  assert.equal(readFileSync(ledgerPath(), "utf8"), before);
});

test("POS-2138 · END TO END over a real store: the post step, its ids and its rows are the pen's own, and a list with a missing author leaves the store as it was", { skip }, async (t) => {
  const { startStore } = await import("./helpers/embedded-store.mjs");
  const { currentCrossing } = await import("../src/crossings.mjs");
  const db = await startStore({ db: "pos2138_conversion_test" });
  t.after(() => db.stop());
  const c = await db.connect("world2_owner");
  t.after(() => c.end());
  const w = currentCrossing(Date.now());
  await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES ($1, now(), now() + interval '12 hours', 'open') ON CONFLICT (id) DO NOTHING", [w]);
  // the marks the store holds: one this world does not show, and one that stands under somebody else's and whose slug is its own title's.
  // The pen's mint reuses neither id, so the plan mustn't name either
  for (const slug of ["sbx-ana/a-lantern-on-the-quay", "sbx-bo/a-gate-here"])
    await c.query(`INSERT INTO marks (id, slug, kind, owner, household, body, geometry, bbox, locked_window)
      VALUES (gen_random_uuid(), $2, 'sited', split_part($2, '/', 1), 'solo:' || split_part($2, '/', 1), 'a mark', '{}'::jsonb, box(point(0,0), point(1,1)), $1)`, [w, slug]);
  const env = { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: undefined, OFFICE_KEEP: undefined, INVOCATION_ID: undefined, BOT_NAME: "fixture", BOT_EMAIL: "fixture@test.invalid",
    IDEA_POSTS: "1", WORLD2_PG: "1", WORLD2_PG_URL: db.url("office_api") };
  const rows = async () => (await c.query("SELECT id, author, title, body, state, place_mark, fields->'origin'->>'mark' AS origin FROM posts ORDER BY id")).rows;
  const acts = async () => (await c.query("SELECT actor, action, object, payload->>'hand' AS hand FROM acts ORDER BY id")).rows;

  seed();
  const world = inventedWorld({ "sbx-gone/last": "A gate by the mill." });
  mkdirSync(join(world, "WORLD/marks/the-town/the-parent/a-gate-here"), { recursive: true });
  writeFileSync(join(world, "WORLD/marks/the-town/the-parent/a-gate-here/mark.md"), "---\nkind: predicated\nby: sbx-bo\ndate: 2026-10-06T00:00:00.000Z\nclass: idea\n---\n\nA gate here.\n");
  git(world, "add", "-A"); git(world, ...ident, "commit", "-q", "-m", "under somebody else's");
  const before = standing(world);
  const base = (list) => ["--town", town, "--world", world, "--date", DAY, "--marks", list];
  const apply = async (list, digest) => run([...base(list), "--apply", "--key", keyFile, "--expect", digest, "--receipt", dir("receipt.json")], { env });
  const list = listOf("sbx-ana/m1", "sbx-bo/plain", "sbx-bo/a-gate-here");
  const dry = await run(base(list), { env });
  assert.equal(dry.code, 0, dry.err); assert.match(dry.text, /posts store: read \(0 idea post/);
  const digest = digestOf(dry.text);

  const gone = await apply(listOf("sbx-ana/m1", "sbx-bo/plain", "sbx-gone/last"), digest);
  assert.equal(gone.code, 1); assert.match(gone.err, /sbx-gone\/last: "sbx-gone" is not a resident here/);
  assert.deepEqual([await rows(), await acts()], [[], []], "no post and no act"); assert.deepEqual(standing(world), before, "no stamp");

  const ok = await apply(list, digest);
  assert.equal(ok.code, 0, ok.err);
  assert.deepEqual(await rows(), [
    { id: "sbx-ana/a-lantern-on-the-quay-2", author: ANA, title: "A lantern on the quay", body: "A lantern on the quay: dark after the ferry.", state: "posted", place_mark: null, origin: "sbx-ana/m1" },
    { id: "sbx-bo/a-bench-here", author: BO, title: "A bench here", body: "A bench here.", state: "posted", place_mark: "the-town/the-parent", origin: "sbx-bo/plain" },
    { id: "sbx-bo/a-gate-here-2", author: BO, title: "A gate here", body: "A gate here.", state: "posted", place_mark: "the-town/the-parent", origin: "sbx-bo/a-gate-here" }]);
  assert.deepEqual(await acts(), [{ actor: ANA, action: "post", object: "sbx-ana/a-lantern-on-the-quay-2", hand: "wright" }, { actor: BO, action: "post", object: "sbx-bo/a-gate-here-2", hand: "wright" }, { actor: BO, action: "post", object: "sbx-bo/a-bench-here", hand: "wright" }]);
  assert.equal(ENG.postStakeState(M, entries()).escrow.get("sbx-ana/a-lantern-on-the-quay-2"), 5); assert.equal(verify().status, 0);
  assert.deepEqual([stakesOn("sbx-ana/m2"), stakesOn("sbx-cy/other")], [[[ANA, 1]], [[CY, 7]]]);

  const once = [await rows(), await acts(), standing(world)];
  const again = await apply(list, digest);
  assert.equal(again.code, 1); assert.match(again.err, /3 on the list cannot be carried.*sbx-ana\/m1: it is already carried.*sbx-bo\/plain: it is already carried/);
  assert.deepEqual([await rows(), await acts(), standing(world)], once, "a second run changes nothing, in the store or the ledger");

  // a stake put on the carried mark later goes to its post by a new, reviewed run; once that post is finished it goes nowhere
  M.appendSigned(town, [M.worldStakeLine({ date: DAY, handle: CY, mark: "sbx-ana/m1", n: 4, via: "api" })], pem);
  git(town, "add", "-A"); git(town, ...ident, "commit", "-q", "-m", "a later stake");
  const later = listOf("sbx-ana/m1");
  const laterDry = await run(base(later), { env });
  assert.equal(laterDry.code, 0, laterDry.err); assert.match(laterDry.text, /have {2}sbx-ana\/m1 {2}→ {2}sbx-ana\/a-lantern-on-the-quay-2 .*sbx-cy ✦4/);
  await c.query("UPDATE posts SET state = 'declined' WHERE id = 'sbx-ana/a-lantern-on-the-quay-2'");
  const ledger = readFileSync(ledgerPath(), "utf8");
  for (const r of [await run(base(later), { env }), await apply(later, digestOf(laterDry.text))]) {
    assert.equal(r.code, 1); assert.match(r.err, /sbx-ana\/m1: its post sbx-ana\/a-lantern-on-the-quay-2 is finished \(declined\), and a finished idea takes no stake/);
  }
  assert.equal(readFileSync(ledgerPath(), "utf8"), ledger);
  // a run over other marks leaves that stake on its mark, and names it at the end and in the receipt
  const other = listOf("sbx-ana/m2"), LEFT = /LEFT \(stamps put on a mark after it was carried.*\n {2}sbx-ana\/m1: ✦4, its post sbx-ana\/a-lantern-on-the-quay-2 is finished \(declined\): their stakers' to take back/;
  const otherDry = await run(base(other), { env });
  assert.match(otherDry.text, LEFT);
  const receipt = dir("receipt.json");
  const done = await run([...base(other), "--apply", "--key", keyFile, "--expect", digestOf(otherDry.text), "--receipt", receipt], { env });
  assert.equal(done.code, 0, done.err); assert.match(done.text.slice(done.text.indexOf("receipt at")), LEFT);
  assert.deepEqual(JSON.parse(readFileSync(receipt, "utf8")).left_on_marks, [{ mark: "sbx-ana/m1", n: 4, post: "sbx-ana/a-lantern-on-the-quay-2", state: "declined" }]);
  assert.deepEqual(stakesOn("sbx-ana/m1"), [[CY, 4]], "still the staker's, on the mark");
});

// POS-2258: as the operator runs it on the box, with the stamp lines in the store and nothing stood in for the commit; and with relative paths, which
// the town's own verifier used to resolve a second time inside the town.
const applied = async (argv, env) => {
  const convert = async (m, o) => ({ existed: false, post: o.planned, act_id: 1 });
  const go = async (extra = []) => run([...argv, "--world", "unused", "--marks", LIST, "--date", DAY, ...extra], { marks: MARKS(), store: STORE(), facts: await TOOL.townFacts(town), convert, ...(env ? { env } : {}) });
  const dry = await go();
  assert.equal(dry.code, 0, dry.err);
  const ok = await go(["--apply", "--expect", digestOf(dry.text), "--receipt", dir("receipt.json")]);
  assert.equal(ok.code, 0, ok.err);
  return dry;
};
test("POS-2258 · STAMP_LINES=store: the carried stakes land in the store's stamp_lines with the commit, and the store is its export", { skip }, async (t) => {
  const { startStore } = await import("./helpers/embedded-store.mjs");
  const { syncStampLinesVia, verifyStampLinesVia } = await import("../src/stamp-lines.mjs");
  const { __setPoolForTest } = await import("../src/world2-pen.mjs");
  const { default: pg } = await import("pg");
  const db = await startStore({ db: "pos2258_conversion_test" }), pool = new pg.Pool({ connectionString: db.url("office_api"), max: 2 });
  pool.on("error", () => {}); __setPoolForTest(pool);
  const c = await db.connect("world2_owner");
  t.after(async () => { __setPoolForTest(null); await pool.end(); await c.end(); await db.stop(); });
  seed();
  await syncStampLinesVia(c, town); // the store as the box has it: every line the ledger shows
  const before = entries().length;
  await applied(["--town", town, "--key", keyFile], { ...process.env, TOWN_PUSH: undefined, STAMP_LINES: "store", BOT_NAME: "fixture", BOT_EMAIL: "fixture@test.invalid", OFFICE_KEEP: undefined, INVOCATION_ID: undefined,
    IDEA_POSTS: "1", WORLD2_PG: "1", WORLD2_PG_URL: db.url("office_api") });
  assert.ok(entries().length > before, "control: the carry wrote lines");
  const check = await verifyStampLinesVia(c, town);
  assert.deepEqual([check.problems, check.held], [[], entries().length], "the store holds exactly what the town's ledger shows, the carry's lines too");
});
test("POS-2258 · --town and --key given relative: the dry run's apply command names both absolute, and the apply lands", { skip }, async () => {
  const was = process.cwd();
  seed();
  const head = git(town, "rev-parse", "HEAD");
  try {
    process.chdir(dirname(town));
    const at = (p) => relative(process.cwd(), p);
    const dry = await applied(["--town", at(town), "--key", at(keyFile)]);
    assert.deepEqual(/ --town (\S+) .* --key (\S+) /.exec(dry.text)?.slice(1), [resolve(at(town)), resolve(at(keyFile))]);
  } finally { process.chdir(was); }
  assert.equal(git(town, "rev-parse", "HEAD^"), head, "one commit, landed");
  assert.equal(verify().status, 0);
});

after(() => { /* the scratch folders are tempDir's */ });
void pathToFileURL;
