// POS-1196 dry pass: one side's reads over the real World record at one commit. Read-only; writes only its own JSON.
// node read.mjs <old|new> <out.json>
//   old: the office tree checked out at d861dccc (base): the door's frozen-only lines, the base framer, the base
//        write-down's target closure (lifted from the base file), the door itself.
//   new: the office tree checked out at 5397b366 (head): the shared reader, the head framer, the head write-down's
//        target (the shared reader's filedPathOf), the printout's publishedPathReader, the door itself.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [side, out] = process.argv.slice(2);
const OFFICE = "G:/temp/p1196/office";
const W = "G:/temp/p1196/w238";
const BASE = "d861dcccf529db6625e89a3a81e327b59462b84e";
const HEAD = "74072e070463b8374dda06d35eaf073229b466c8";
const sh = (repo, args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
const imp = (p) => import(`file:///${OFFICE}/${p}`);

const checkedOut = sh(OFFICE, ["rev-parse", "HEAD"]).trim();
if (checkedOut !== (side === "old" ? BASE : HEAD)) throw new Error(`office is at ${checkedOut}, not the ${side} side's commit`);
if (process.env.WORLD_CLONE !== W) throw new Error("set WORLD_CLONE to the scratch World checkout (the door's engine reads it)");
for (const k of Object.keys(process.env)) if (/^(PG|DATABASE|W2_|WORLD_SINGLE_LOG|SETTLEMENT_|OFFICE_STORE)/.test(k)) throw new Error(`store/pen env present: ${k}`);

const { mainRef } = await imp("src/world-branches.mjs");
const { frozenFilingAt } = await imp("src/world-journal.mjs");
const { declaredParentIdOf, idOfMarkFileFrom } = await imp("src/mark-declared-parent.mjs");
const { fileFramer } = await imp("src/world-drain.mjs");
const { declaredParentGuard } = await imp("src/world.mjs");

const sha = sh(W, ["rev-parse", "refs/heads/main"]).trim();
const state = JSON.parse(sh(W, ["show", `${sha}:WORLD/world-state.json`]));
const marks = state.marks ?? [];
const canon = { marks, byId: new Map(marks.map((m) => [m.id, m])), ids: new Set(marks.map((m) => m.id)) };
const manifest = JSON.parse(sh(W, ["show", `${sha}:WORLD/filing-freeze.json`])).marks ?? {};
const ids = [...new Set([...marks.map((m) => m.id), ...Object.keys(manifest)])].filter(Boolean).sort();
const treeFiles = sh(W, ["ls-tree", "-r", "--name-only", sha, "--", "WORLD/marks"]).split("\n").map((l) => l.trim()).filter((l) => l.endsWith("/mark.md"));
const frozenFiles = Object.values(manifest).map((d) => `${String(d).replace(/\/+$/, "")}/mark.md`);
const framerFiles = [...new Set([...treeFiles, ...frozenFiles])].sort();

// ── the door's filing read (declaredParentGuard's inputs) and the write-down's target ──
const door = {}, target = {};
if (side === "old") {
  // The base guard's own lines, asserted present in the base world.mjs, then run as written.
  const g = sh(OFFICE, ["show", `${BASE}:src/world.mjs`]);
  for (const line of [
    "const frozen = frozenFilingAt(repo, String(mainRef(repo)));",
    "const markFile = frozen.get(String(id));",
    "const parentId = declaredParentIdOf(markFile, idOfMarkFileFrom(frozen));",
  ]) if (!g.includes(line)) throw new Error(`base guard line not found: ${line}`);
  const repo = W;
  for (const id of ids) {
    const frozen = frozenFilingAt(repo, String(mainRef(repo)));
    const markFile = frozen.get(String(id));
    door[id] = markFile ? { path: markFile, parentId: declaredParentIdOf(markFile, idOfMarkFileFrom(frozen)) } : null;
  }
  // The base write-down's target closure, lifted from the base file and run with a memoizing git (same answers).
  const swd = sh(OFFICE, ["show", `${BASE}:src/store-writedown.mjs`]);
  const start = swd.indexOf("  const mainSha = git(world, [\"rev-parse\", mainRef(world)]).trim();");
  const end = swd.indexOf("    return null;\n  };\n", start);
  if (start < 0 || end < 0 || swd.indexOf("  const mainSha = git(world, [\"rev-parse\", mainRef(world)]).trim();", start + 1) >= 0) throw new Error("base write-down closure not found exactly once");
  const slice = swd.slice(start, end + "    return null;\n  };\n".length);
  const memo = new Map();
  const git = (repo, args) => { const k = JSON.stringify(args); if (!memo.has(k)) { try { memo.set(k, { v: sh(repo, args) }); } catch (e) { memo.set(k, { e }); } } const r = memo.get(k); if (r.e) throw r.e; return r.v; };
  const publishedPathOf = new Function("git", "world", "mainRef", `${slice}\nreturn publishedPathOf;`)(git, W, mainRef);
  for (const id of ids) target[id] = publishedPathOf(id);
} else {
  const { markFilingSource } = await imp("src/mark-filing-source.mjs");
  const { worldCommitOf } = await imp("src/world-tool.mjs");
  const { publishedPathReader } = await imp("world2/tools/settlement-printout.mjs");
  const src = markFilingSource(W, worldCommitOf(W, mainRef(W)));
  for (const id of ids) { door[id] = src.declaredParentOf(id); target[id] = src.filedPathOf(id); }
  const printout = publishedPathReader(W, sha);
  var printoutTarget = {};
  for (const id of ids) printoutTarget[id] = printout(id);
}

// ── fileFramer's ancestors, for every mark file in the tree and every frozen path ──
const framer = await fileFramer(W);
if (typeof framer?.declaredParentOf !== "function") throw new Error("fileFramer returned no framer at this commit");
const framerParent = {};
for (const f of framerFiles) framerParent[f] = framer.declaredParentOf(f)?.parentId ?? null;

// ── the door itself: a far move from a moved prior, so a declared parent with ground answers with its id ──
const FAR = { x: 9e8, y: 9e8 };
const guard = {};
let guardErrors = 0;
for (const id of ids) {
  try {
    const r = await declaredParentGuard(id, { at: { ...FAR } }, canon, W, { id, at: { x: FAR.x + 1, y: FAR.y } });
    guard[id] = r?.finding?.parentId ?? null;
  } catch { guardErrors++; guard[id] = "ERROR"; }
}

writeFileSync(out, JSON.stringify({
  side, office: checkedOut, world: sha, pinsDir: process.env.WORLD_PINS_DIR ?? null, counts: { ids: ids.length, marks: marks.length, manifest: Object.keys(manifest).length, framerFiles: framerFiles.length, guardErrors },
  door, target, printoutTarget: typeof printoutTarget === "undefined" ? null : printoutTarget, framerParent, guard,
}, null, 1));
console.log(`${side}: ${ids.length} ids, ${framerFiles.length} framer files, guard errors ${guardErrors} -> ${out}`);
