// core-fence.test.mjs — the core fence's files hold the shape the Scale campaign decided (POS-1523).
//
// The fence is deploy/system-postmarkfence.slice and one deploy/<unit>-dropin-core-fence.conf per
// fenced unit (deploy/CORE-FENCE.md). There is no systemd here, so every check below reads the
// files' text: the weakest instrument, and the only one a repo has for a unit file. What only a
// machine can show is listed in CORE-FENCE.md § Not verified without a machine.
//
// THE RULES, in the campaign's own words (its decisions of 10 December 2026):
//   R1  "one slice file with a CPU weight and no quota"
//   R2  "The slice has to sit beside the Office's unit, not under a slice of its own name."
//   R3  "The fence leaves out every unit that works while holding the town lock"
//   R4  "a drop-in per fenced unit by the repo's naming"
//
// The first test reads deploy/ as it is. The second plants one fault at a time in a copy of that
// reading and asserts each fault is named, and nothing else is: a check that cannot fail holds nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DEPLOY = join(dirname(fileURLToPath(import.meta.url)), "..", "deploy");
const DROPIN = /^(.+\.service)-dropin-core-fence\.conf$/;
/** A deploy/ file with LF line ends, whatever the checkout wrote (a .slice has no eol rule in .gitattributes). */
const read = (name) => readFileSync(join(DEPLOY, name), "utf8").replace(/\r\n/g, "\n");

// In the fence. A new fenced unit is one more drop-in and one more line here.
const FENCED = [
  "postmark-dev-freshen.service",
  "postmark-media-sweep.service",
  "postmark-office-dev.service",
  "postmark-settlement-by-hand.service",
  "postmark-settlement-shadow.service",
  "postmark-settlement.service",
  "postmark-site-refresh.service",
  "postmark-tmp-janitor.service",
  "postmark-town-index.service",
  "postmark-world2-backup.service",
  "postmark-world2-ingest.service",
  "postmark-world2-law-ingest.service",
  "postmark-world2-marks-ingest.service",
  "postmark-world2-notary.service",
];

// Never in the fence, and why. R3's rows are the lock holders: slowing one when the cores are short
// makes it hold its lock longer exactly when residents are queuing behind it.
const NEVER = {
  "postmark-office.service": "it answers residents",
  "postmark-site-sentinel.service": "it is the alarm",
  "postmark-earpiece.service": "it wakes residents during an event",
  "postmark-stripe-watch.service": "money must be noticed promptly, and it writes under the town lock",
  "postmark-paypal-watch.service": "money must be noticed promptly, and it writes under the town lock",
  "postmark-usdc-watch.service": "money must be noticed promptly",
  "postmark-ferry.service": "it works while holding the town lock",
  "postmark-crossing-save.service": "it works while holding the town lock",
  "postmark-office-keep.service": "it works while holding the town lock",
  "postmark-office-keep-by-hand.service": "it works while holding the town lock",
  "postmark-world2-clearing.service": "it holds the candle's lock, which every claim door waits on (world2/tools/candle-lock.mjs)",
  "postmark-town-seal@.service": "a sandbox the ferry starts",
  "postmark-town-tool@.service": "a sandbox the Office starts",
  "postmark-town-verify-snapshot@.service": "a sandbox the ferry starts",
};

/** A unit file's settings: its lines, less blanks and comments. */
const settings = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[#;]/.test(l));

/** The settings of one [Section], or null when the file has no such section. */
function section(text, name) {
  const all = settings(text);
  const at = all.indexOf(`[${name}]`);
  if (at < 0) return null;
  const rest = all.slice(at + 1);
  const end = rest.findIndex((l) => l.startsWith("["));
  return end < 0 ? rest : rest.slice(0, end);
}

/** deploy/ as the fence sees it: the slice, the fence's drop-ins, every service file, and the units whose file is only on the box. */
function readDeploy() {
  const files = {};
  for (const n of readdirSync(DEPLOY)) {
    if (n.endsWith(".slice") || DROPIN.test(n) || /^postmark-.*\.service$/.test(n)) files[n] = read(n);
  }
  const manifest = JSON.parse(read("box-rollcall-manifest.json"));
  return { files, boxOnly: manifest.units.filter((r) => r.box_only).map((r) => r.unit) };
}

const fencedUnits = ({ files }) => Object.keys(files).filter((n) => DROPIN.test(n)).map((n) => DROPIN.exec(n)[1]).sort();

/** Every way the files break a rule, one sentence each. An empty list is the fence as decided. */
function fenceFindings({ files, boxOnly }) {
  const slices = Object.keys(files).filter((n) => n.endsWith(".slice")).sort();
  if (slices.length !== 1) return [`R1: deploy/ holds ${slices.length} slice files (${slices.join(", ") || "none"}); the fence is "one slice file"`];
  const [slice] = slices;
  const out = [];

  // R2. systemd nests slices by the dashes in their names: system-<one word>.slice is a child of
  // system.slice, a sibling of postmark-office.service. Any other name is somewhere else in the tree.
  if (!/^system-[a-z0-9]+\.slice$/.test(slice)) {
    out.push(`R2: ${slice} is not a child of system.slice, so its weight is not compared with the Office's: "The slice has to sit beside the Office's unit, not under a slice of its own name."`);
  }

  // R1. One setting, a weight below the default every other unit has.
  const body = section(files[slice], "Slice") ?? [];
  const weight = body.length === 1 ? /^CPUWeight=(\d+)$/.exec(body[0]) : null;
  if (!weight) out.push(`R1: ${slice}'s [Slice] section holds ${JSON.stringify(body)}; the fence is "one slice file with a CPU weight and no quota"`);
  else if (!(Number(weight[1]) >= 1 && Number(weight[1]) < 100)) out.push(`R1: CPUWeight=${weight[1]} is not below the default 100, so the fence yields to nobody`);

  for (const unit of fencedUnits({ files })) {
    const dropin = `${unit}-dropin-core-fence.conf`;
    // R3, and the units residents or the alarm depend on promptly.
    if (NEVER[unit]) out.push(`R3: ${unit} has a fence drop-in and must not: ${NEVER[unit]}. "The fence leaves out every unit that works while holding the town lock"`);
    // R4. The drop-in is the slice line and nothing else.
    const want = ["[Service]", `Slice=${slice}`];
    const has = settings(files[dropin]);
    if (JSON.stringify(has) !== JSON.stringify(want)) out.push(`R4: ${dropin} holds ${JSON.stringify(has)}; a fence drop-in holds ${JSON.stringify(want)} and nothing else`);
    // R4. It extends a unit somebody can read.
    if (files[unit] === undefined) {
      if (!boxOnly.includes(unit)) out.push(`R4: ${dropin} fences ${unit}, which is not in deploy/ and has no box_only row in the roll-call`);
      continue;
    }
    // R4. The unit's own file says nothing the drop-in would have to fight.
    const own = settings(files[unit]).filter((l) => /^(Slice|CPUWeight|StartupCPUWeight|CPUQuota|AllowedCPUs)=/.test(l));
    if (own.length) out.push(`R4: ${unit}'s own file sets ${own.join(", ")}; the fence's drop-in and the unit would disagree`);
  }

  // The control on NEVER: a name that matches no file guards nothing (a rename would void its row).
  for (const unit of Object.keys(NEVER)) {
    if (files[unit] === undefined) out.push(`control: ${unit} is listed as never fenced and is not in deploy/`);
  }
  return out;
}

test("the core fence as shipped: one weighted slice beside the Office, a slice-only drop-in for each fenced unit, and no lock holder among them", () => {
  const deploy = readDeploy();
  assert.ok(Object.keys(deploy.files).filter((n) => /^postmark-.*\.service$/.test(n)).length > 25, "read fewer than 26 service files from deploy/; the reader is wrong");
  assert.deepEqual(fenceFindings(deploy), []);
  assert.deepEqual(fencedUnits(deploy), FENCED, "the fenced units are the list above, each with its drop-in, and no other");
  assert.deepEqual(FENCED.filter((u) => NEVER[u]), [], "no unit is on both lists");
  assert.deepEqual(deploy.boxOnly.filter((u) => FENCED.includes(u)), ["postmark-office-dev.service"], "the dev office is the one fenced unit whose file is only on the box");
});

test("each fault, planted alone, is named, and it is the only finding", (t) => {
  const real = readDeploy();
  const slice = "system-postmarkfence.slice";
  const dropinOf = (unit) => `${unit}-dropin-core-fence.conf`;
  const fenceLines = `[Service]\nSlice=${slice}\n`;
  const copy = () => ({ files: { ...real.files }, boxOnly: [...real.boxOnly] });

  // The plantings are read against a clean fence. When deploy/ itself has a finding the first test is
  // red and names it; this one stands aside, so that red is the only one to read.
  if (fenceFindings(copy()).length) return t.skip("deploy/ has a finding of its own (the first test names it); the planted faults need a clean fence");

  /** Plant one fault in a fresh copy; the planting must change the reading, and the findings must be exactly the one expected. */
  const planted = (what, plant, expected) => {
    const d = copy();
    plant(d);
    assert.notDeepEqual(d, copy(), `${what}: the planting changed nothing`);
    const found = fenceFindings(d);
    assert.equal(found.length, 1, `${what}: expected one finding, got ${JSON.stringify(found)}`);
    assert.match(found[0], expected, what);
  };

  planted("the obvious name, a slice under its own top-level parent", (d) => {
    const moved = "postmark-background.slice";
    d.files[moved] = d.files[slice];
    delete d.files[slice];
    for (const u of FENCED) d.files[dropinOf(u)] = `[Service]\nSlice=${moved}\n`;
  }, /^R2: postmark-background\.slice is not a child of system\.slice/);

  planted("a slice nested one level too deep", (d) => {
    const moved = "system-postmark-fence.slice";
    d.files[moved] = d.files[slice];
    delete d.files[slice];
    for (const u of FENCED) d.files[dropinOf(u)] = `[Service]\nSlice=${moved}\n`;
  }, /^R2: system-postmark-fence\.slice is not a child of system\.slice/);

  planted("a quota beside the weight", (d) => { d.files[slice] += "CPUQuota=200%\n"; }, /^R1: .*"one slice file with a CPU weight and no quota"/);
  planted("cores pinned beside the weight", (d) => { d.files[slice] += "AllowedCPUs=2-3\n"; }, /^R1: .*"one slice file with a CPU weight and no quota"/);
  planted("a weight that yields to nobody", (d) => { d.files[slice] = d.files[slice].replace(/^CPUWeight=\d+$/m, "CPUWeight=100"); }, /^R1: CPUWeight=100 is not below the default 100/);
  planted("a second slice", (d) => { d.files["system-postmarkother.slice"] = d.files[slice]; }, /^R1: deploy\/ holds 2 slice files/);

  planted("the ferry fenced", (d) => { d.files[dropinOf("postmark-ferry.service")] = fenceLines; }, /^R3: postmark-ferry\.service .* it works while holding the town lock/);
  planted("the keeping tick fenced", (d) => { d.files[dropinOf("postmark-office-keep.service")] = fenceLines; }, /^R3: postmark-office-keep\.service .* it works while holding the town lock/);
  planted("the clearing fenced", (d) => { d.files[dropinOf("postmark-world2-clearing.service")] = fenceLines; }, /^R3: postmark-world2-clearing\.service .* the candle's lock/);
  planted("the Office fenced", (d) => { d.files[dropinOf("postmark-office.service")] = fenceLines; }, /^R3: postmark-office\.service .* it answers residents/);

  planted("a drop-in that names another slice", (d) => { d.files[dropinOf("postmark-town-index.service")] = "[Service]\nSlice=system.slice\n"; }, /^R4: postmark-town-index\.service-dropin-core-fence\.conf holds/);
  planted("a drop-in that carries a second setting", (d) => { d.files[dropinOf("postmark-site-refresh.service")] = `${fenceLines}CPUQuota=50%\n`; }, /^R4: postmark-site-refresh\.service-dropin-core-fence\.conf holds/);
  planted("a drop-in for a unit nobody can read", (d) => { d.files[dropinOf("postmark-planted.service")] = fenceLines; }, /^R4: .* fences postmark-planted\.service, which is not in deploy\/ and has no box_only row/);
  planted("the dev office's box_only row gone", (d) => { d.boxOnly = d.boxOnly.filter((u) => u !== "postmark-office-dev.service"); }, /^R4: .* fences postmark-office-dev\.service, which is not in deploy\//);
  planted("a fenced unit whose own file names a slice", (d) => { d.files["postmark-settlement.service"] += "\nSlice=system.slice\n"; }, /^R4: postmark-settlement\.service's own file sets Slice=system\.slice/);

  planted("a never-fenced unit renamed away", (d) => { delete d.files["postmark-crossing-save.service"]; }, /^control: postmark-crossing-save\.service is listed as never fenced and is not in deploy\//);
});

// A text pin, and only that: it reads the note's words, not what the note means. It holds the two
// places the note repeats the files (the weight, and the fenced units), where a second copy drifts.
test("CORE-FENCE.md names the slice, its weight and every fenced unit, as the files have them", () => {
  const note = read("CORE-FENCE.md");
  const [weightLine] = section(read("system-postmarkfence.slice"), "Slice");
  assert.match(weightLine, /^CPUWeight=\d+$/);
  assert.ok(note.includes(`The slice has \`${weightLine}\``), `the note's "What it does" gives the slice's weight as the file has it (${weightLine})`);
  assert.ok(note.includes("`system-postmarkfence.slice`"), "the note names the slice");
  assert.deepEqual(FENCED.filter((u) => !note.includes(`| \`${u}\` |`)), [], "a fenced unit with no row in the note's table");
});
