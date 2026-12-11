#!/usr/bin/env node
// world-pins.mjs — WRITE OR CHECK THE OFFICE'S PINNED COPIES OF WORLD CODE (POS-1078 /a /c).
//
//   node tools/world-pins.mjs --write --world <world checkout> --ref <world commit>
//   node tools/world-pins.mjs --check [--world <world checkout>]
//   node tools/world-pins.mjs --covers <world ref> [--office <office ref>] [--world <world checkout>] [--release <url>]
//   node tools/world-pins.mjs --list [--office <office ref>]
//
// The World twin of tools/town-pins.mjs, for the two World modules the office
// runs next to the settlement and snapshot writes (src/world-tool.mjs §
// WORLD_MODULES: marks-fold.mjs and consent.mjs; Darko, POS-1078 /a, "Only the
// store ones"). The closure walk is the town tool's own (§ collect), so the
// town's pins and the World's follow one closure rule.
//
// --write  reads each module, and every file it imports by a relative path (its
//          closure, followed to the end), from the World repo AT <ref> (`git show
//          <ref>:<path>`, never the working tree), and writes them byte for byte
//          under src/world-pins/ in the World's own layout, with PINS.json naming
//          the commit, each file's blob and closure. Files a previous pin held and
//          this one does not are named, not deleted: remove them in the same PR.
// --check  every pinned file's bytes hash to the blob PINS.json names, each
//          closure is complete, and every module is pinned. With --world, also
//          every blob equals the World repo's at PINS.json's commit. Exit 0
//          green, 1 a named difference, 2 the office's PINS.json could not be read.
// --covers THE MERGER'S CHECK (POS-1078 /c, "the World waits"): is the World at
//          <world ref> (read from --world, default the office's world-clone/)
//          covered by the pins of the office at <office ref>? It compares the
//          closure of marks-fold.mjs and consent.mjs at <world ref> (the nine
//          files: marks-fold, consent, mark-standing, mark-kind, class-properties,
//          claim-instant, geometry, region-outsiders, determination, or whatever
//          the closure is at that ref) blob by blob with src/world-pins/PINS.json
//          at <office ref> (read from this office repo's git). <office ref>
//          defaults to the sha the live release names (GET <release>, default
//          https://postmark.town/api/release). One line, and the exit: 0 covered
//          (or the office pins no World code: git LISTS no PINS.json at that
//          ref; a listing or a read that fails is 2), 1 not covered (the first file
//          that differs, and how many do), 2 could not tell (a ref git cannot
//          read, an unreachable release): never "covered" on a read that failed.
// --list   the pinned files, one World path per line (tools/marks-fold.mjs …),
//          read from src/world-pins/PINS.json at <office ref> (this office
//          repo's git), or the working tree's without --office, then a last
//          line naming the pinned World commit (`world <sha>`). Exit 0, or 2
//          when that PINS.json cannot be read.
//
// The pin moves only in an office PR, reviewed as office code. A World PR that
// changes a pinned file merges only once `--covers <its head>` passes against
// the live office (deploy/DEPLOY.md § The office runs only the World code it
// pinned; the rule itself is SHIPPING's).

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gitBlobSha } from "../src/town-tool.mjs";
import { WORLD_MODULES, WORLD_PIN_ROOT, gitEnvNoReplace } from "../src/world-tool.mjs";
import { closureOf, collect } from "./town-pins.mjs";

export { WORLD_MODULES };

/** { path: { bytes, deps } } for the World modules and their closures, read by `read(path)`. */
export const collectWorld = (read, modules = WORLD_MODULES) => collect(read, modules);

export function worldManifest(files, { worldCommit, readAt }) {
  const out = { world_repo: "postmark-town/postmark-world", world_commit: worldCommit, read_at: readAt, files: {} };
  for (const p of [...files.keys()].sort()) {
    out.files[p] = { blob: gitBlobSha(files.get(p).bytes), closure: [...closureOf(files, p)].sort() };
  }
  return out;
}

function listPinned(root) {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n !== "PINS.json") out.push(relative(root, p).split(sep).join("/"));
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort();
}

/** Problems with the World pins at `root`, as sentences. Empty is green. `complete`: every WORLD_MODULE must be pinned. */
export function checkWorldPins(root = WORLD_PIN_ROOT, { worldBlob, complete = true } = {}) {
  const problems = [];
  const pins = JSON.parse(readFileSync(join(root, "PINS.json"), "utf8"));
  if (!/^[0-9a-f]{40}$/.test(String(pins.world_commit ?? ""))) problems.push(`PINS.json names no World commit (world_commit ${JSON.stringify(pins.world_commit ?? null)})`);
  for (const [p, e] of Object.entries(pins.files)) {
    const at = join(root, p);
    if (!existsSync(at)) { problems.push(`${p}: named in PINS.json, no file`); continue; }
    const blob = gitBlobSha(readFileSync(at));
    if (blob !== e.blob) problems.push(`${p}: the file is ${blob.slice(0, 12)}, PINS.json says ${e.blob.slice(0, 12)}`);
    for (const c of e.closure) if (!pins.files[c]) problems.push(`${p}: imports ${c}, which is not pinned`);
    if (worldBlob) {
      const w = worldBlob(pins.world_commit, p);
      if (w !== e.blob) problems.push(`${p}: the World at ${String(pins.world_commit).slice(0, 12)} holds ${w ? w.slice(0, 12) : "no such file"}, the pin ${e.blob.slice(0, 12)}`);
    }
  }
  for (const p of listPinned(root)) if (!pins.files[p]) problems.push(`${p}: a file under the pins that PINS.json does not name`);
  if (complete) for (const m of WORLD_MODULES) if (!pins.files[`tools/${m}`]) problems.push(`tools/${m}: in WORLD_MODULES, not pinned`);
  return problems;
}

/**
 * Is the World read by `worldRead(path)` (its bytes at one ref) covered by `pins` (a PINS.json)? `{ covered, line, differ }`:
 * every file in the World's closure of WORLD_MODULES and every file the pins hold, blob against blob. Throws when the World
 * cannot be read (a module or a closure file absent at that ref): the caller answers "could not tell", never "covered".
 */
export function coverage(worldRead, pins, { worldRef, officeRef }) {
  const files = collectWorld(worldRead);
  const names = [...new Set([...files.keys(), ...Object.keys(pins.files ?? {})])].sort();
  const differ = [];
  for (const file of names) {
    const world = files.has(file) ? gitBlobSha(files.get(file).bytes) : null;
    const pin = pins.files?.[file]?.blob ?? null;
    if (world !== pin) differ.push({ file, world, pin });
  }
  const list = names.map((n) => n.replace(/^tools\//, "")).join(", ");
  const against = `the office ${officeRef}'s pins (world ${String(pins.world_commit).slice(0, 12)})`;
  if (!differ.length) return { covered: true, differ, line: `covered: the World at ${worldRef} equals ${against} in all ${names.length} files: ${list}` };
  const d = differ[0];
  return { covered: false, differ, line: `NOT covered: the World at ${worldRef} differs from ${against} in ${differ.length} of ${names.length} files, first ${d.file} (World ${d.world ? d.world.slice(0, 12) : "absent"}, pin ${d.pin ? d.pin.slice(0, 12) : "absent"}); compared: ${list}` };
}

export const RELEASE_URL = "https://postmark.town/api/release";
const OFFICE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The office's World pins at <officeSha>: `{ pins }`, `{ absent: true }` (git lists no PINS.json there: the office pins no World code), or `{ unread: <why> }` for any read that failed: a listing that failed, a blob git could not produce, a PINS.json that does not parse or names no files or World commit (Truey's F1 on #1281: never "covered" on a failed read). */
export function officePinsAt(officeRoot, officeSha, git) {
  let listed;
  try { listed = git(officeRoot, ["ls-tree", officeSha, "--", "src/world-pins/PINS.json"]).toString(); }
  catch (e) { return { unread: `git could not list src/world-pins/ at ${officeSha.slice(0, 12)} (${String(e?.message ?? e).split("\n")[0]})` }; }
  if (!listed.trim()) return { absent: true };
  try {
    const pins = JSON.parse(git(officeRoot, ["show", `${officeSha}:src/world-pins/PINS.json`]).toString());
    if (!pins?.files || typeof pins.files !== "object" || !/^[0-9a-f]{40}$/.test(String(pins.world_commit ?? ""))) throw new Error("it names no files or no World commit");
    return { pins };
  } catch (e) { return { unread: `src/world-pins/PINS.json at ${officeSha.slice(0, 12)} could not be read (${String(e?.message ?? e).split("\n")[0]})` }; }
}

async function covers(arg, git, { officeRoot: OFFICE_ROOT_HERE = OFFICE_ROOT } = {}) {
  const worldRef = arg("--covers");
  const world = arg("--world") ?? join(OFFICE_ROOT_HERE, "world-clone");
  if (!worldRef) { console.error("usage: world-pins.mjs --covers <world ref> [--office <office ref>] [--world <world checkout>] [--release <url>]"); return 2; }
  let officeRef = arg("--office");
  if (!officeRef) {
    const url = arg("--release") ?? RELEASE_URL;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      officeRef = (await r.json())?.sha;
      if (!/^[0-9a-f]{7,40}$/.test(String(officeRef ?? ""))) throw new Error("it names no release sha");
    } catch (e) {
      console.error(`world-pins: could not read the live release at ${url} (${e.message}); name the office with --office <ref>`);
      return 2;
    }
  }
  let officeSha;
  try { officeSha = git(OFFICE_ROOT_HERE, ["rev-parse", "--verify", "-q", `${officeRef}^{commit}`]).toString().trim(); }
  catch { console.error(`world-pins: this office repo cannot read ${officeRef} (fetch it first)`); return 2; }
  const at = officePinsAt(OFFICE_ROOT_HERE, officeSha, git);
  if (at.absent) {
    console.log(`covered: the office ${officeRef} pins no World code (git lists no src/world-pins/PINS.json at ${officeSha.slice(0, 12)}), so no World change stops it`);
    return 0;
  }
  if (at.unread) { console.error(`world-pins: ${at.unread}; not covered as far as anyone can tell`); return 2; }
  const { pins } = at;
  let worldSha;
  try { worldSha = git(world, ["rev-parse", "--verify", "-q", `${worldRef}^{commit}`]).toString().trim(); }
  catch { console.error(`world-pins: the World checkout ${world} cannot read ${worldRef} (fetch it first)`); return 2; }
  let c;
  try { c = coverage((p) => git(world, ["show", `${worldSha}:${p}`]), pins, { worldRef: `${worldRef}${worldRef.startsWith(worldSha) ? "" : ` (${worldSha.slice(0, 12)})`}`, officeRef: `${officeRef}${officeRef.startsWith(officeSha) ? "" : ` (${officeSha.slice(0, 12)})`}` }); }
  catch (e) { console.error(`world-pins: the World at ${worldRef} could not be read whole (${String(e.message).split("\n")[0]}); not covered as far as anyone can tell`); return 2; }
  console.log(c.line);
  return c.covered ? 0 : 1;
}

/** The CLI. `officeRoot` (the office repository its --office refs are read from) is the test's seam; the CLI's own is this office. */
export async function main(argv, { officeRoot = OFFICE_ROOT } = {}) {
  const arg = (n) => { const i = argv.indexOf(n); return i === -1 ? null : argv[i + 1]; };
  // replacements off for every call (Rivet's P2a on #1281): a replace ref never stands a pin-equal commit in for another
  const git = (world, args) => execFileSync("git", ["-C", world, ...args], { maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"], env: gitEnvNoReplace() });
  const root = WORLD_PIN_ROOT;
  if (argv.includes("--covers")) return covers(arg, git, { officeRoot });
  if (argv.includes("--list")) {
    const office = arg("--office");
    let pins;
    try {
      pins = JSON.parse(office
        ? git(officeRoot, ["show", `${office}:src/world-pins/PINS.json`]).toString()
        : readFileSync(join(root, "PINS.json"), "utf8"));
      if (!pins?.files || typeof pins.files !== "object" || !/^[0-9a-f]{40}$/.test(String(pins.world_commit ?? ""))) throw new Error("it names no files or no World commit");
    } catch (e) {
      console.error(`world-pins: the office's World pins could not be read${office ? ` at ${office}` : ""} (${String(e?.message ?? e).split("\n")[0]})`);
      return 2;
    }
    for (const p of Object.keys(pins.files).sort()) console.log(p);
    console.log(`world ${pins.world_commit}`);
    return 0;
  }
  if (argv.includes("--write")) {
    const world = arg("--world"), ref = arg("--ref");
    if (!world || !ref) { console.error("usage: world-pins.mjs --write --world <world checkout> --ref <world commit>"); return 2; }
    const commit = git(world, ["rev-parse", "--verify", `${ref}^{commit}`]).toString().trim();
    const files = collectWorld((p) => git(world, ["show", `${commit}:${p}`]));
    const before = listPinned(root);
    for (const [p, { bytes }] of files) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), bytes);
    }
    writeFileSync(join(root, "PINS.json"), JSON.stringify(worldManifest(files, { worldCommit: commit, readAt: new Date().toISOString() }), null, 2) + "\n");
    console.log(`pinned ${files.size} files from world ${commit.slice(0, 12)} into ${relative(process.cwd(), root) || root}`);
    const stale = before.filter((p) => !files.has(p));
    if (stale.length) console.log(`no longer pinned (remove them in this PR): ${stale.join(", ")}`);
    return 0;
  }
  if (argv.includes("--check")) {
    const world = arg("--world");
    const worldBlob = world ? (commit, p) => {
      try { return git(world, ["rev-parse", `${commit}:${p}`]).toString().trim(); } catch { return null; }
    } : undefined;
    // the office's own PINS.json unreadable is "could not tell" (2), never a named difference (1) (Truey's F1 on #1281, the same shape)
    let problems;
    try { problems = checkWorldPins(root, { worldBlob }); }
    catch (e) { console.error(`world-pins: the office's World pins could not be read (${String(e?.message ?? e).split("\n")[0]})`); return 2; }
    for (const p of problems) console.error(`world-pins: ${p}`);
    if (problems.length) return 1;
    const pins = JSON.parse(readFileSync(join(root, "PINS.json"), "utf8"));
    console.log(`world-pins: ${Object.keys(pins.files).length} files green at world ${pins.world_commit.slice(0, 12)}${world ? " (and equal to the World's)" : ""}`);
    return 0;
  }
  console.error("usage: world-pins.mjs --write --world <world checkout> --ref <world commit> | --check [--world <world checkout>] | --covers <world ref> [--office <office ref>] [--world <world checkout>] [--release <url>] | --list [--office <office ref>]");
  return 2;
}

// The junction lesson (test/cli-guard.test.mjs): compare real paths, so the entry fires through a link too.
const isMain = (() => {
  if (!process.argv[1]) return false;
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)); }
})();
// exitCode, not process.exit: --covers may have fetched the live release, and an exit right after a fetch trips libuv on Windows
if (isMain) process.exitCode = await main(process.argv.slice(2));
