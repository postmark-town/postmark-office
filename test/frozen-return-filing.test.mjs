// frozen-return-filing.test.mjs — A FROZEN MARK PUT FORWARD AGAIN GOES BACK TO ITS SAVED FOLDER (POS-2027).
//
//   LAW: Bevel, 2026-12-29, POS-2027: "Yes: a frozen mark put forward again goes back to its saved folder. Keep its freeze entry;
//   correct the filing." Preserve what each name/note describes and its own eligibility; no revival of withdrawn children.
//   Unread/conflicting history holds only the affected mark. Do not relocate a currently filed parent as a side effect.
//
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/world-pins-env.mjs --test test/frozen-return-filing.test.mjs
//
// THE RIG: a clone of the pinned World per test (§ world: its commits, never checked out), with invented marks filed and frozen in it (WORLD/filing-freeze.json), some of which
// have since left. The marks put forward again are planned by the printout's own readers of that main (settlement-printout.mjs §
// publishedPathReader, § frozenPlacesOf; world-journal.mjs § marksBeneathAt) and the write-down's own planner (store-writedown.mjs §
// planStoreWriteDown), its files written into one checkout of that World (§ newRefusals), and the World's own checker (tools/mark-lint.mjs) run over the printed
// tree. The same marks are asked of the seal's own hold (settlement-decides.mjs § filingHoldsBeforeSeal), which must agree.
// Not run here: printOnce's store reads around the planner (the road is late-stamp-road.test.mjs's). Every name is invented.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { worldClone, NO_WORLD } from "./fixture-paths.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { pinFixtureWorld } from "./helpers/world-pins-fixture.mjs";
import { normalizeMark, planStoreWriteDown } from "../src/store-writedown.mjs";
import { frozenFilingAt, marksBeneathAt } from "../src/world-journal.mjs";
import { renderedMark, renderRecord } from "../world2/tools/mark-render.mjs";
import { frozenPlacesOf, publishedPathReader } from "../world2/tools/settlement-printout.mjs";
import { filingHoldsBeforeSeal, sealedFilingHeld } from "../world2/tools/settlement-decides.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PINNED = worldClone();
const skip = PINNED ? false : NO_WORLD;
const git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const at = (dir) => `${dir}/mark.md`;
const HOUSES = { sable: "rabbit", bram: "rabbit", rei: "otter", pili: "heron" };

// ── the marks: each a store row ({ slug, kind, owner, body, geometry, data }) and the folder it is filed in ──
const M = "WORLD/marks";
const EXT = { w: 4, h: 4 };
const sited = (slug, dir, at, data = {}) => ({ slug, dir, kind: "sited", owner: slug.split("/")[0], body: `${slug}, invented.`, geometry: { at, extent: EXT },
  data: { date: "2026-08-20", ...data } });
/** A mark filed inside another's folder, with the numbers the seed left on its row (its file's own: `_fileAt`) and its ground. */
const inside = (slug, of, at, fileAt) => sited(slug, `${of.dir}/${slug.split("/")[1]}`, at, { _fileAt: fileAt, _origin: of.geometry.at, _parentMarkId: of.slug });
/** A mark that continues `of`, as an old row says it: `_parentMarkId` and no `parent_id`. */
const on = (slug, of, kind, data, dir = `${of.dir}/${slug.split("/")[1]}`) => ({ slug, dir, kind, owner: slug.split("/")[0], body: `${slug}, invented.`, geometry: null,
  data: { date: "2026-08-20", _parentMarkId: of.slug, ...(kind === "naming" ? { value: slug.split("/")[1].toUpperCase() } : { slot: "colour", value: "blue" }), ...data } });

const YARD = sited("sable/the-yard", `${M}/sable/the-yard`, { x: -90000, y: -90000 });
const QUAY = sited("sable/the-quay", `${M}/sable/the-quay`, { x: -96000, y: -93000 });
const HULL = sited("sable/the-hull", `${M}/sable/the-hull`, { x: -93000, y: -93000 });
const GARDEN = sited("rei/the-garden", `${M}/rei/the-garden`, { x: -97000, y: -91000 });
// standing on main, frozen: the yard, and a buoy inside the hull (which left without it)
const BUOY = inside("sable/the-buoy", HULL, { x: -92990, y: -92995 }, { x: 10, y: 5 });
// frozen, and left: what comes back
const NAME = on("rei/yard-name", YARD, "naming");
const COLOUR = on("sable/yard-colour", YARD, "predicated");
const LAMP = inside("sable/the-lamp", YARD, { x: -89970, y: -89990 }, { x: 30, y: 10 });   // sited: the yard is its ground, never its parent
const ON_COLOUR_TOO = on("rei/on-colour-too", COLOUR, "predicated");                            // continues the colour, and comes back with it (a name has no children)
const ON_COLOUR = on("rei/on-colour", COLOUR, "predicated");                              // continues the colour, and was withdrawn: never comes back
const LAW = on("rei/garden-law", GARDEN, "predicated");                                   // its parent, the garden, left too
const PILI = inside("sable/pili", YARD, { x: -89980, y: -89980 }, { x: 20, y: 20 });       // its folder is pili's maker folder now
const OLD_SIGN = on("rei/old-sign", YARD, "predicated"), ON_SIGN = on("rei/on-sign", OLD_SIGN, "predicated");   // bram's file stands at the old sign's place now
const KNOT = on("rei/a-knot", QUAY, "naming", {}, `${M}/sable/old-quay/a-knot`);           // saved in a folder its parent is no longer in
// post-freeze, on main
const PILI_HELLO = { ...on("pili/hello", YARD, "naming", { parent_id: YARD.slug }), dir: `${YARD.dir}/pili/hello` };
const BRAM_SIGN = { ...on("bram/old-sign", YARD, "naming", { parent_id: YARD.slug }), dir: `${YARD.dir}/old-sign` };
// new: ordinary filing, beside it all
const NEW_LAMP = sited("pili/new-lamp", null, { x: -88000, y: -88000 });
const NEW_NOTE = on("rei/new-name", QUAY, "naming", { parent_id: QUAY.slug }, null);

const FROZEN = [YARD, HULL, GARDEN, BUOY, NAME, COLOUR, LAMP, ON_COLOUR_TOO, ON_COLOUR, LAW, PILI, OLD_SIGN, ON_SIGN, KNOT];
const ON_MAIN = [YARD, QUAY, BUOY, PILI_HELLO, BRAM_SIGN];
const BACK = [NAME, COLOUR, LAMP, ON_COLOUR_TOO, HULL, GARDEN, LAW, PILI, OLD_SIGN, ON_SIGN, KNOT];

const write = (repo, path, bytes) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), bytes); };
const fileOf = (m) => renderRecord(m);

/** The World as the last printout left it: the pinned checkout, the office's pinned engine, the frozen marks of which only ON_MAIN stand. */
// EACH TEST'S WORLD IS ITS OWN CLONE, AND NONE IS CHECKED OUT (POS-2027's CI timeout). The pinned World holds some 60,000 files.
// This file used to check out a whole copy for every test, eleven in all, and every one of them was deleted when the process
// exited: on 31 December both CI attempts ran the nine tests in about 80 s and were then still deleting when the 180 s cap
// came. What a test reads of its World is its commits (the printout's and the write-down's readers, the freeze, the seal), so
// the fixture commit is built here from git's own objects (a temporary index, hash-object, commit-tree), and only
// `newRefusals` checks a World out, once each, because the World's checker reads files.
function world({ freeze: manifest = "kept" } = {}) {
  const W = join(tempDir("frozen-return-world-"), "world");
  execFileSync("git", ["clone", "-q", "--no-checkout", "-c", "core.autocrlf=false", PINNED, W]);
  git(W, "config", "user.name", "the settlement sweep (box)"); git(W, "config", "user.email", "settlement@example.invalid");
  const pinned = git(PINNED, "rev-parse", "HEAD");
  const env = { ...process.env, GIT_INDEX_FILE: join(W, ".git", "fixture-index") };
  const g = (args, input) => execFileSync("git", ["-C", W, ...args], { env, input, encoding: "utf8", maxBuffer: 1 << 28 }).trim();
  const put = (path, bytes) => g(["update-index", "--add", "--cacheinfo", `100644,${g(["hash-object", "-w", "--stdin"], bytes)},${path}`]);
  g(["read-tree", pinned]);
  const PINS = join(ROOT, "src", "world-pins", "tools");
  for (const f of readdirSync(PINS)) put(`tools/${f}`, readFileSync(join(PINS, f)));
  for (const m of ON_MAIN) put(at(m.dir), fileOf(m));
  const freeze = JSON.parse(git(W, "show", `${pinned}:WORLD/filing-freeze.json`));
  for (const m of FROZEN) freeze.marks[m.slug] = m.dir;
  if (manifest === "none") g(["update-index", "--force-remove", "WORLD/filing-freeze.json"]);   // a World from before the freeze: it declares none
  else put("WORLD/filing-freeze.json", manifest === "torn" ? `${JSON.stringify(freeze, null, 2).slice(0, 400)}\n` : `${JSON.stringify(freeze, null, 2)}\n`);
  const head = g(["commit-tree", g(["write-tree"]), "-p", pinned, "-m", "the World as printed last"]);
  git(W, "update-ref", "refs/heads/main", head); git(W, "symbolic-ref", "HEAD", "refs/heads/main");
  pinFixtureWorld(W);
  return { W, head };
}

/** The write-down's plan of `rows` over `W` at `head`, as the printout asks it; `frozen: false` is the planner before POS-2027. */
function plan(W, head, rows, { frozen = true } = {}) {
  const marks = rows.map((r) => normalizeMark({ slug: r.slug, kind: r.kind, by: r.owner, household: `hh:${HOUSES[r.owner]}`, locked_window: 404,
    ...renderedMark({ ...r, first_claimed: null, first_claim_submitted_at: null }) }));
  const savedPlaces = frozen ? frozenPlacesOf(W, head, marks.map((m) => ({ slug: m.id, kind: m.kind, data: m.fileRec ?? {} }))) : new Map();
  const canonBytesAt = (p) => { try { return git(W, "show", `${head}:${p}`); } catch { return null; } };
  return planStoreWriteDown(marks, { publishedPathOf: publishedPathReader(W, head), canonBytesAt, toFileFrame: null, houseOf: (h) => HOUSES[h] ?? null,
    marksBeneathOnMain: marksBeneathAt(W, head), savedPlaces, tree: { files: new Map(), leaving: new Set() } });
}
const placed = (p) => Object.fromEntries(p.households.flatMap((h) => h.upserts).map((u) => [u.id, u.path]));
const heldOf = (p) => Object.fromEntries(p.held.map((h) => [h.id, [h.crossing_output, h.held_by_filing_of ?? h.declared_parent ?? null]]));

/** The World's own checker over a copy of `W` with `p`'s files written: its ERRORs that `W` alone doesn't have. */
function newRefusals(W, p) {
  const lint = (repo) => JSON.parse(spawnSync(process.execPath, [join(repo, "tools", "mark-lint.mjs"), "--json"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 }).stdout)
    .findings.filter((f) => f.sev === "ERROR").map((f) => `${f.file}: ${f.msg}`);
  const C = join(tempDir("frozen-return-printed-"), "world");
  execFileSync("git", ["clone", "-q", "-c", "core.autocrlf=false", W, C]);
  const before = new Set(lint(C));   // the World as printed last, in its one checkout: its own refusals, before the printout's files
  for (const u of p.households.flatMap((h) => h.upserts)) write(C, u.path, u.bytes);
  return lint(C).filter((e) => !before.has(e));
}

test("THE OLD WRONG FOLDER: before POS-2027 a frozen mark put forward again was filed by today's rule, a new folder the World's freeze refuses, and a note lost the parent its folder named", { skip }, () => {
  const { W, head } = world();
  const p = plan(W, head, [NAME, COLOUR, LAMP, LAW, GARDEN], { frozen: false });
  assert.deepEqual(placed(p), {
    "rei/yard-name": at(`${M}/rei/yard-name`), "sable/yard-colour": at(`${M}/sable/yard-colour`), "sable/the-lamp": at(`${M}/sable/the-lamp`),
    "rei/garden-law": at(`${M}/rei/garden-law`), "rei/the-garden": at(GARDEN.dir),
  }, "an old row names no parent_id, so a name and a note were filed at their maker's id, outside the folder that says whose they are");
  const refused = newRefusals(W, p);
  for (const m of [NAME, COLOUR, LAMP, LAW])
    assert.ok(refused.some((e) => e.includes(`the frozen filing names ${m.dir}`)), `${m.slug}: the freeze refuses the move\n${refused.join("\n")}`);
});

test("BACK TO ITS SAVED FOLDER: names and notes under the parent they continue, a sited mark at its folder with its ground no parent, a parent with its frozen children still its own, and the printed tree passes the World's freeze check; ordinary filing beside it as ever", { skip }, () => {
  const { W, head } = world();
  const p = plan(W, head, [...BACK, NEW_LAMP, NEW_NOTE]);
  assert.deepEqual(placed(p), {
    "rei/yard-name": at(NAME.dir), "sable/yard-colour": at(COLOUR.dir), "sable/the-lamp": at(LAMP.dir), "rei/on-colour-too": at(ON_COLOUR_TOO.dir),
    "sable/the-hull": at(HULL.dir), "rei/the-garden": at(GARDEN.dir), "rei/garden-law": at(LAW.dir),
    "pili/new-lamp": at(`${M}/pili/new-lamp`), "rei/new-name": at(`${QUAY.dir}/rei/new-name`),
  });
  assert.deepEqual(heldOf(p), {
    "sable/pili": ["title-is-a-maker-folder", null],                  // pili's notes are filed in that folder now: it would become their parent
    "rei/old-sign": ["path-held-by-another-id", "bram/old-sign"],     // bram's file is at its place: never written over
    "rei/on-sign": ["parent-held", "bram/old-sign"],                  // and what continues it waits with it
    "rei/a-knot": ["parent-filed-elsewhere", QUAY.slug],              // its parent is filed in another folder: held, neither moved
  });
  assert.equal(p.households.flatMap((h) => h.upserts).some((u) => u.id === ON_COLOUR.slug || u.path === at(ON_COLOUR.dir)), false, "a withdrawn child is not revived");
  assert.deepEqual(newRefusals(W, p), [], "the World's own checker over the printed tree");
  // the file says nothing of its parent: the folder does, and the freeze entry is the folder
  const name = p.households.flatMap((h) => h.upserts).find((u) => u.id === NAME.slug);
  assert.doesNotMatch(name.bytes, /^parent/m);
  assert.equal(JSON.parse(git(W, "show", `${head}:WORLD/filing-freeze.json`)).marks[NAME.slug], NAME.dir, "its freeze entry, kept");
});

test("ITS PARENT ISN'T BACK: a note whose parent left too is held by the parent it names, and only it; back together, both go home", { skip }, () => {
  const { W, head } = world();
  const alone = plan(W, head, [LAW, NAME]);
  assert.deepEqual([placed(alone), heldOf(alone)], [{ "rei/yard-name": at(NAME.dir) }, { "rei/garden-law": ["parent-unresolved", GARDEN.slug] }]);
  assert.equal(alone.held[0].declared_parent, GARDEN.slug, "it says which mark it waits for");
  const both = plan(W, head, [LAW, GARDEN]);
  assert.deepEqual([placed(both), heldOf(both)], [{ "rei/garden-law": at(LAW.dir), "rei/the-garden": at(GARDEN.dir) }, {}]);
});

test("WHAT frozenPlacesOf SAYS: the frozen folder, the mark a name or note continues and none for a sited mark's ground; nothing for a mark main files or the freeze never named; a row naming its parent two ways unread", { skip }, () => {
  const { W, head } = world();
  const row = (m, data = m.data) => ({ slug: m.slug, kind: m.kind, data });
  const got = frozenPlacesOf(W, head, [row(NAME), row(LAMP), row(HULL), row(PILI), row(YARD), row(NEW_LAMP), row(KNOT, { ...KNOT.data, parent_id: "sable/elsewhere" })]);
  assert.deepEqual(Object.fromEntries([...got].map(([k, v]) => [k, v.unread ? "unread" : v])), {
    "rei/yard-name": { path: at(NAME.dir), parent: YARD.slug, filedBeneath: false },
    "sable/the-lamp": { path: at(LAMP.dir), parent: null, filedBeneath: false },
    "sable/the-hull": { path: at(HULL.dir), parent: null, filedBeneath: false },   // the buoy inside it is frozen there: its own
    "sable/pili": { path: at(PILI.dir), parent: null, filedBeneath: true },
    "rei/a-knot": "unread",
  });
  const sitedOnElsewhere = plan(W, head, [{ ...LAMP, data: { ...LAMP.data, _parentMarkId: "the-town/nowhere" } }]);
  assert.deepEqual([placed(sitedOnElsewhere), heldOf(sitedOnElsewhere)], [{ "sable/the-lamp": at(LAMP.dir) }, {}], "a sited mark's ground is never asked as a parent");
});

test("THE SEAL ASKS THE SAME: the holds it seals before the printout are the planner's", { skip }, async () => {
  const { W, head } = world();
  const q = async (sql) => (/FROM world_snapshots WHERE printout_sha IS NOT NULL/.test(sql) ? { rows: [{ sealed_settlement: 403, printout_sha: head }] } : { rows: [] });   // no late stamp, no register, no turns
  const rows = [...BACK, NEW_LAMP].map((r) => ({ ...r, household: `hh:${HOUSES[r.owner]}` }));
  const { held, against, unchecked } = await filingHoldsBeforeSeal(q, { worldRepo: W, windowId: 404, rows });
  assert.deepEqual([against, unchecked], [{ settlement: 403, printout_sha: head }, null]);
  assert.deepEqual(Object.fromEntries([...held].map(([k, h]) => [k, h.crossing_output])),
    { "sable/pili": "title-is-a-maker-folder", "rei/old-sign": "path-held-by-another-id", "rei/on-sign": "parent-held", "rei/a-knot": "parent-filed-elsewhere" });
  assert.deepEqual(sealedFilingHeld([{ ...held.get("rei/a-knot"), slug: "rei/a-knot" }]),
    [{ slug: "rei/a-knot", held: "parent-filed-elsewhere", path: at(KNOT.dir), declared_parent: QUAY.slug }]);
});

// ── A MANIFEST NOT READ IS NOT AN EMPTY ONE (Rivet's review of 20df8d84) ──
/** A git on the PATH that can't read the manifest's bytes (the blob, or `<sha>:WORLD/filing-freeze.json`), and reads everything else. */
function manifestUnreadable() {
  const bin = tempDir("frozen-return-git-"), real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(join(bin, "git"), `#!/bin/sh\ncase "$*" in *"cat-file blob"*|*":WORLD/filing-freeze.json"*) echo "fatal: unable to read the manifest" >&2; exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const was = process.env.PATH;
  process.env.PATH = `${bin}:${was}`;
  return () => { process.env.PATH = was; };
}
const noShim = process.platform === "win32" ? "a stand-in git on the PATH needs a shebang" : false;
const rowsOf = (list) => list.map((m) => ({ slug: m.slug, kind: m.kind, data: m.data }));
const asSaid = (places) => Object.fromEntries([...places].map(([k, v]) => [k, v.unread ? `unread: ${v.unread}` : v.path]));
const UNREAD = "unread: the World's frozen filing (WORLD/filing-freeze.json) could not be read";

test("A TORN MANIFEST: nobody can tell which marks are frozen, so each that main doesn't file waits by name, never the rule's new folder; a mark main files is Gate A's as ever", { skip }, () => {
  const { W, head } = world({ freeze: "torn" });
  assert.deepEqual(asSaid(frozenPlacesOf(W, head, rowsOf([NAME, LAMP, NEW_LAMP, YARD]))), { "rei/yard-name": UNREAD, "sable/the-lamp": UNREAD, "pili/new-lamp": UNREAD });
  const p = plan(W, head, [NAME, LAMP, NEW_LAMP, YARD]);
  assert.deepEqual([placed(p), heldOf(p)], [{ "sable/the-yard": at(YARD.dir) },
    { "rei/yard-name": ["saved-place-unread", null], "sable/the-lamp": ["saved-place-unread", null], "pili/new-lamp": ["saved-place-unread", null] }]);
});

test("A MANIFEST GIT CAN'T READ, with main's tree readable, and the empty answer world-journal kept for it: the same holds; read again once it can be, the frozen folders", { skip: skip || noShim }, () => {
  const { W, head } = world();
  const restore = manifestUnreadable();
  let unreadable, cached;
  try {
    cached = frozenFilingAt(W, head);   // world-journal's own reader answers the failure with an empty map, and keeps it
    unreadable = asSaid(frozenPlacesOf(W, head, rowsOf([NAME, LAMP, YARD])));
  } finally { restore(); }
  assert.equal(cached.size, 0, "the cached failure this seam must not take for an empty manifest");
  assert.deepEqual(unreadable, { "rei/yard-name": UNREAD, "sable/the-lamp": UNREAD });
  assert.equal(frozenFilingAt(W, head).size, 0, "still cached empty");
  assert.deepEqual(asSaid(frozenPlacesOf(W, head, rowsOf([NAME, LAMP, YARD]))), { "rei/yard-name": at(NAME.dir), "sable/the-lamp": at(LAMP.dir) });
});

test("NO MANIFEST AT ALL: a World that declares no freeze has nothing to go back to, and its marks are filed by the rule", { skip }, () => {
  const { W, head } = world({ freeze: "none" });
  assert.deepEqual(asSaid(frozenPlacesOf(W, head, rowsOf([NAME, LAMP, NEW_LAMP]))), {});
});

test("THE SEAL, WITH THE MANIFEST UNREAD: each affected mark is held by name and the decision goes on; a late stamp's place, read whole, is still that mark's", { skip: skip || noShim }, async () => {
  const { W, head } = world();
  // the commit that last kept the name's file, beside main (no branch moves): a late stamp brought it back
  const idx = join(tempDir("frozen-return-index-"), "index"), env = { ...process.env, GIT_INDEX_FILE: idx };
  const g = (args, input) => execFileSync("git", ["-C", W, ...args], { env, input, encoding: "utf8" }).trim();
  g(["read-tree", head]);
  g(["update-index", "--add", "--cacheinfo", `100644,${g(["hash-object", "-w", "--stdin"], fileOf(NAME))},${at(NAME.dir)}`]);
  const kept = g(["commit-tree", g(["write-tree"]), "-p", head, "-m", "the name, before it left"]);
  const q = async (sql) => (/FROM world_snapshots WHERE printout_sha IS NOT NULL/.test(sql) ? { rows: [{ sealed_settlement: 403, printout_sha: head }] }
    : /WITH back AS/.test(sql) ? { rows: [{ slug: NAME.slug, ref: kept, stood: true }] } : { rows: [] });
  const rows = [NAME, LAMP, LAW, YARD].map((r) => ({ ...r, household: `hh:${HOUSES[r.owner]}` }));
  const restore = manifestUnreadable();
  let got;
  try { got = await filingHoldsBeforeSeal(q, { worldRepo: W, windowId: 404, rows }); } finally { restore(); }
  assert.deepEqual([got.against, got.unchecked], [{ settlement: 403, printout_sha: head }, null]);
  assert.deepEqual(Object.fromEntries([...got.held].map(([k, h]) => [k, h.crossing_output])), { "sable/the-lamp": "saved-place-unread", "rei/garden-law": "saved-place-unread" });
});
