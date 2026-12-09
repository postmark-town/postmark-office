// world-report-shadow-card.test.mjs — the /ops/world "settlement shadow" card (POS-1419).
//   node --test test/world-report-shadow-card.test.mjs
//
// LAW (POS-1419/e, Darko, 2026-12-08): "Pause it until the move lands". The roll-call manifest row for
// postmark-settlement-shadow.timer says `stage: "parked"`, and while it does the world dashboard's shadow card is a
// neutral note, not a standing warning. Rivet's words on POS-1419: "Use the manifest's parked state for a neutral card,
// retaining the last verdict as dated history. Don't infer deliberate pause from age alone."
//
// The generator is a top-level script (it does its work at import), so the card is read where the operator reads it:
// run tools/world-report.mjs over a world-in-a-bottle and a town-in-a-bottle (real git repos, invented data), with the
// verdict file and the manifest pointed at fixtures, and read index.html. The manifest fixtures are the repo's own
// deploy/box-rollcall-manifest.json with only the shadow row's stage set, so the row's other fields are the real ones.
// The generator also tries the site pin over the network and fails soft (8 s cap), so each run can take that long.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const GEN = join(ROOT, "tools", "world-report.mjs");
const SHADOW_UNIT = "postmark-settlement-shadow.timer";

const git = (repo, args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
function initRepo(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.invalid"]);
  git(dir, ["config", "user.name", "test"]);
}
function commitAll(dir, msg) { git(dir, ["add", "-A"]); git(dir, ["commit", "-q", "-m", msg]); }

const root = tempDir("world-report-shadow-card-");

const town = join(root, "town");
initRepo(town);
mkdirSync(join(town, "WHITE_PAGES"), { recursive: true });
writeFileSync(join(town, "WHITE_PAGES", "stamp-ledger.md"), "# stamp-ledger\n\n- 2026-06-12 · rules: stamps-v1\n");
commitAll(town, "town fixture");

const world = join(root, "world");
initRepo(world);
mkdirSync(join(world, "WORLD"), { recursive: true });
writeFileSync(join(world, "WORLD", "world-state.json"), JSON.stringify({
  marks: [{ id: "ada/the-shed", by: "ada", household: "ada", tier: "market", sovereign: true, stamps: 0, date: "2026-06-14" }],
}, null, 2));
commitAll(world, "world fixture");
git(world, ["update-ref", "refs/remotes/origin/main", "HEAD"]); // the generator reads origin/main, never the working tree

// The real manifest, with the shadow row's stage set.
function manifestWith(stage) {
  const m = JSON.parse(readFileSync(join(ROOT, "deploy", "box-rollcall-manifest.json"), "utf8"));
  const row = m.units.find((r) => r.unit === SHADOW_UNIT);
  assert.ok(row, `deploy/box-rollcall-manifest.json has no row for ${SHADOW_UNIT}`);
  row.stage = stage;
  return m;
}
const hoursAgo = (h) => new Date(Date.now() - h * 3.6e6).toISOString();

let n = 0;
/** Run the generator; return the shadow card's HTML (the one tile whose label starts with `labelStart`). */
function runCard({ manifestPath, verdict }) {
  const dir = join(root, `run-${++n}`);
  mkdirSync(dir, { recursive: true });
  const shadowFile = join(dir, "settlement-shadow.json");
  if (verdict) writeFileSync(shadowFile, JSON.stringify(verdict));
  const out = join(dir, "out");
  execFileSync(process.execPath, [GEN], {
    encoding: "utf8",
    env: {
      ...process.env, WORLD_CLONE: world, TOWN_CLONE: town, OUT_DIR: out,
      OFFICE_TELEMETRY: join(dir, "no-telemetry"), SHADOW_FILE: shadowFile, ROLLCALL_MANIFEST: manifestPath,
    },
  });
  const html = readFileSync(join(out, "index.html"), "utf8");
  const cards = [...html.matchAll(/<div class="kpi[^"]*"><span class="k-l">[^<]*(?:shadow)[^<]*<\/span>.*?<\/div>/g)].map((m) => m[0]);
  assert.equal(cards.length, 1, `exactly one shadow card on the page, got ${cards.length}`);
  return cards[0];
}

function writeManifest(stage) {
  const p = join(root, `manifest-${stage}-${++n}.json`);
  writeFileSync(p, JSON.stringify(manifestWith(stage)));
  return p;
}

test("parked row: a neutral, labelled card with the last verdict as dated history (an old file does not warn)", () => {
  const at = hoursAgo(30 * 24);
  const card = runCard({ manifestPath: writeManifest("parked"), verdict: { at, status: "would-settle", detail: "ok" } });
  assert.match(card, /settlement shadow — parked/, "labelled as parked");
  assert.match(card, /<span class="k-v">parked<\/span>/, "value says parked");
  assert.match(card, /paused on purpose \(POS-1419\)/, "says it is deliberate and names the issue");
  assert.match(card, new RegExp(`last verdict would-settle, ${at.slice(0, 10)} ${at.slice(11, 16)} UTC, 7[0-9]{2}\\.\\dh old`), "the last verdict is dated history");
  assert.doesNotMatch(card, /k-warn|k-bad/, "neutral: no warn and no bad class");
  assert.doesNotMatch(card, /class="kpi k-/, "no status class at all");
});

test("parked row with no verdict file: still neutral, and says there is none", () => {
  const card = runCard({ manifestPath: writeManifest("parked"), verdict: null });
  assert.match(card, /settlement shadow — parked/);
  assert.match(card, /no verdict on file/);
  assert.doesNotMatch(card, /k-warn|k-bad/);
});

test("live row with a stale verdict file: the card is the old one and warns (age alone never reads as a pause)", () => {
  const card = runCard({ manifestPath: writeManifest("live"), verdict: { at: hoursAgo(30 * 24), status: "would-settle", detail: "ok" } });
  assert.match(card, /^<div class="kpi k-warn"><span class="k-l">next crossing \(shadow\)<\/span>/);
  assert.match(card, /<span class="k-v">would-settle<\/span>/);
  assert.doesNotMatch(card, /parked/);
});

test("live row with a refusing verdict: still bad, as before", () => {
  const card = runCard({ manifestPath: writeManifest("live"), verdict: { at: hoursAgo(1), status: "would-refuse", detail: "grammar suite would go red" } });
  assert.match(card, /^<div class="kpi k-bad">/);
  assert.match(card, /grammar suite would go red/);
});

test("manifest unreadable: today's behaviour, a stale live verdict still warns (a failed read never hides a warning)", () => {
  const card = runCard({ manifestPath: join(root, "no-such-manifest.json"), verdict: { at: hoursAgo(30 * 24), status: "would-settle", detail: "ok" } });
  assert.match(card, /^<div class="kpi k-warn"><span class="k-l">next crossing \(shadow\)<\/span>/);
  assert.doesNotMatch(card, /parked/);
});
