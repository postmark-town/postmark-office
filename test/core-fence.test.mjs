// core-fence.test.mjs — the core fence's files hold the shape the Scale campaign decided (POS-1523).
//
// The fence is deploy/postmarkfence.slice and a drop-in per fenced unit: nine step 1 files
// (<unit>-dropin-core-fence.conf) and three step 2 files (<unit>-dropin-core-fence-step-2.conf).
// deploy/CORE-FENCE.md is the whole of it. There is no systemd here, so the checks on those files
// read their text: the weakest instrument, and the only one a repo has for a unit file.
//
// WHAT THIS CANNOT SEE.
//   · A lock inside a script. FENCED_STEP_1, FENCED_STEP_2 and NEVER are lists of NAMES. Whether a
//     unit holds a lock somebody waits on is read in the scripts and tools it runs, and the
//     instrument for that is the note's table, § The twelve units, with its file:line. This file
//     only holds the answer that reading gave: nine in step 1, exactly three in step 2.
//   · A drop-in made by hand on the box. The sibling check reads deploy/ and nothing else.
//   · Anything a machine does with the files: CORE-FENCE.md § What is known, and what only a
//     machine can say.
//
// THE RULES, in the campaign's own words (10 December 2026):
//   R1  "one slice file with a CPU weight and no quota"
//   R2  "the slice file becomes a top-level slice", which is "a name with no dash"
//       Until the campaign's correction of the same day this asserted the other shape, a child of
//       system.slice ("The slice has to sit beside the Office's unit"). The top-level slice is
//       weighed against system.slice as a whole and re-groups nothing inside it; the child shape
//       is CORE-FENCE.md § The two shapes, written down and not built.
//   R3  "The fence leaves out every unit that works while holding the town lock"
//       and, by the same reasoning, the clearing (the candle's lock) and the town index (a run
//       lock the ferry's crossing waits on: "Crossings come first").
//   R4  "a drop-in per fenced unit by the repo's naming", holding the slice line and nothing
//       else, with no other drop-in in deploy/ setting a slice, a quota or pinned cores on the unit,
//       and with nothing else under deploy/ naming the slice: a unit is fenced by any drop-in that
//       names it, whatever the drop-in is called.
//   R5  "Step 1 fences only units that hold no lock anyone else waits on"; step 2 is "the
//       settlement, its by-hand twin and the shadow (three)", built "so that following the note's
//       step 1 commands cannot install a step 2 drop-in".
//
// The first test reads deploy/ as it is. The second plants one fault at a time in a copy of that
// reading and asserts each fault is named, and nothing else is: a check that cannot fail holds nothing.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseDiscovery } from "../tools/box-rollcall.mjs";

const DEPLOY = join(dirname(fileURLToPath(import.meta.url)), "..", "deploy");
const SLICE = "postmarkfence.slice";
const STEP_FILE = [null, /^(.+\.service)-dropin-core-fence\.conf$/, /^(.+\.service)-dropin-core-fence-step-2\.conf$/];
const dropinOf = (unit, step = 1) => `${unit}-dropin-core-fence${step === 2 ? "-step-2" : ""}.conf`;
const read = (name) => readFileSync(join(DEPLOY, name), "utf8");

// Step 1: no lock anyone else waits on. A new one is a drop-in, a row in the note's table, and a line here.
const FENCED_STEP_1 = [
  "postmark-dev-freshen.service",
  "postmark-media-sweep.service",
  "postmark-office-dev.service",
  "postmark-site-refresh.service",
  "postmark-tmp-janitor.service",
  "postmark-world2-backup.service",
  "postmark-world2-ingest.service",
  "postmark-world2-law-ingest.service",
  "postmark-world2-notary.service",
];

// Step 2: lock holders whose holds are short and unmeasured. Exactly these three.
const FENCED_STEP_2 = [
  "postmark-settlement-by-hand.service",
  "postmark-settlement-shadow.service",
  "postmark-settlement.service",
];

// Never in the fence, and why. R3's rows are the lock holders: slowing one when the cores are short
// makes it hold its lock longer exactly when residents, or a crossing, are queuing behind it.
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
  "postmark-town-index.service": "its run lock is the ferry's too, and a slowed run can make a crossing skip its store mint (deploy/ferry-crossing.sh)",
  "postmark-town-seal@.service": "a sandbox the ferry starts",
  "postmark-town-tool@.service": "a sandbox the Office starts",
  "postmark-town-verify-snapshot@.service": "a sandbox the ferry starts",
};

// The settings that place a unit or bound its CPU. One of these anywhere but the fence's own line fights the fence.
const CPU_SETTING = /^(Slice|CPUWeight|StartupCPUWeight|CPUQuota|CPUQuotaPeriodSec|AllowedCPUs|StartupAllowedCPUs)=/;

/** A unit file's settings: its lines, less blanks and comments. */
const settings = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[#;]/.test(l));

/** Every [Section] of a unit file in order, repeats included: [{ name, lines }]. */
function sectionsOf(text) {
  const out = [];
  for (const line of settings(text)) {
    const head = /^\[(.+)\]$/.exec(line);
    if (head) out.push({ name: head[1], lines: [] });
    else if (out.length) out.at(-1).lines.push(line);
    else out.push({ name: "", lines: [line] });
  }
  return out;
}

/** deploy/ as the fence sees it: every file under it by its path from deploy/ (a top-level file is its bare name), and the units whose file is only on the box. */
function readDeploy() {
  const files = {};
  const walk = (rel) => {
    for (const e of readdirSync(join(DEPLOY, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path);
      else files[path] = read(path);
    }
  };
  walk("");
  const manifest = JSON.parse(files["box-rollcall-manifest.json"]);
  return { files, boxOnly: manifest.units.filter((r) => r.box_only).map((r) => r.unit) };
}

/** The units a step fences, by the files' names. */
const fencedUnits = ({ files }, step) => Object.keys(files).filter((n) => STEP_FILE[step].test(n)).map((n) => STEP_FILE[step].exec(n)[1]).sort();

/**
 * Every drop-in deploy/ carries for a unit, as { file, installed }: by the repo's naming
 * (<unit>-dropin-<name>.conf is installed as <name>.conf), and by any .conf whose own text names
 * /etc/systemd/system/<unit>.d/<name>.conf (postmark-world2-office-tree.conf is installed on five units).
 */
function dropinsFor(unit, files) {
  const found = new Map();
  const esc = unit.replace(/[.@]/g, "\\$&");
  const byName = new RegExp(`^${esc}-dropin-(.+)\\.conf$`);
  const byHeader = new RegExp(`/etc/systemd/system/${esc}\\.d/([A-Za-z0-9._-]+\\.conf)`, "g");
  for (const [file, text] of Object.entries(files)) {
    if (!file.endsWith(".conf")) continue; // a note or a script that mentions a drop-in's path is not a drop-in
    const named = byName.exec(file);
    if (named) found.set(`${file}\n${named[1]}.conf`, { file, installed: `${named[1]}.conf` });
    for (const m of text.matchAll(byHeader)) found.set(`${file}\n${m[1]}`, { file, installed: m[1] });
  }
  return [...found.values()];
}

/** Every way the files break a rule, one sentence each. An empty list is the fence as decided. */
function fenceFindings({ files, boxOnly }) {
  const slices = Object.keys(files).filter((n) => n.endsWith(".slice") && !n.includes("/")).sort();
  if (slices.length !== 1) return [`R1: deploy/ holds ${slices.length} slice files (${slices.join(", ") || "none"}); the fence is "one slice file"`];
  const [slice] = slices;
  const out = [];

  // R3 and R4, from the other side. A unit is in the fence if ANY installed drop-in names the slice,
  // whatever that drop-in is called, so the lists above are only as good as this: nothing under
  // deploy/ names the slice but the slice file, the fence's own drop-ins (each read below, in its
  // step) and the note.
  for (const [file, text] of Object.entries(files)) {
    if (file === slice || file === "CORE-FENCE.md" || STEP_FILE[1].test(file) || STEP_FILE[2].test(file)) continue;
    if (text.includes(slice)) out.push(`R4: ${file} names ${slice} and is not one of the fence's own files; a unit put in the fence under another drop-in's name is fenced all the same, and no list here would know`);
  }

  // R2. systemd nests slices by the dashes in their names: a name with no dash is a child of the
  // root, beside system.slice. One dash and it is inside another slice, and it is another shape.
  if (!/^[a-z0-9]+\.slice$/.test(slice)) {
    out.push(`R2: ${slice} is not a top-level slice: "the slice file becomes a top-level slice", and that is "a name with no dash". With a dash it sits inside another slice, and inside system.slice it re-groups every service there`);
  }

  // R1. [Unit], then ONE [Slice] holding one weight below system.slice's default. systemd merges a
  // repeated section, so a second [Slice] is read as well as the first, and so it is read here.
  const sections = sectionsOf(files[slice]);
  const body = sections.filter((s) => s.name === "Slice").flatMap((s) => s.lines);
  const stray = sections.filter((s) => s.name !== "Slice").flatMap((s) => s.lines).filter((l) => CPU_SETTING.test(l));
  const weight = body.length === 1 && !stray.length ? /^CPUWeight=(\d+)$/.exec(body[0]) : null;
  if (sections.map((s) => s.name).join(",") !== "Unit,Slice") out.push(`R1: ${slice}'s sections are [${sections.map((s) => s.name).join("], [")}]; it is [Unit] and one [Slice]`);
  if (!weight) out.push(`R1: ${slice} sets ${JSON.stringify([...body, ...stray])}; the fence is "one slice file with a CPU weight and no quota"`);
  else if (!(Number(weight[1]) >= 1 && Number(weight[1]) < 100)) out.push(`R1: CPUWeight=${weight[1]} is not below the default 100, so the fence yields to nobody`);

  for (const step of [1, 2]) {
    for (const unit of fencedUnits({ files }, step)) {
      const dropin = dropinOf(unit, step);
      const installed = dropin.slice(`${unit}-dropin-`.length);
      // R3, and the units residents or the alarm depend on promptly.
      if (NEVER[unit]) out.push(`R3: ${unit} has a fence drop-in and must not: ${NEVER[unit]}. "The fence leaves out every unit that works while holding the town lock"`);
      // R5. A lock holder's drop-in is a step 2 file, which the note's step 1 loop cannot match; step 2 is those three and no other.
      if (step === 1 && FENCED_STEP_2.includes(unit)) out.push(`R5: ${unit} has a step 1 drop-in, and it holds locks residents wait on: "Step 1 fences only units that hold no lock anyone else waits on"`);
      if (step === 2 && !FENCED_STEP_2.includes(unit)) out.push(`R5: ${unit} has a step 2 drop-in; step 2 is "the settlement, its by-hand twin and the shadow (three)"`);
      // R4. The drop-in is the slice line and nothing else.
      const want = ["[Service]", `Slice=${slice}`];
      const has = settings(files[dropin]);
      if (JSON.stringify(has) !== JSON.stringify(want)) out.push(`R4: ${dropin} holds ${JSON.stringify(has)}; a fence drop-in holds ${JSON.stringify(want)} and nothing else`);
      // R4. No other drop-in in deploy/ for this unit places it or bounds its CPU. systemd applies a
      // unit's drop-ins in the order of their installed names, and for one setting the last wins.
      for (const other of dropinsFor(unit, files)) {
        if (STEP_FILE[1].test(other.file) || STEP_FILE[2].test(other.file)) continue; // the fence's own files are read above, each in its step
        const fights = settings(files[other.file]).filter((l) => CPU_SETTING.test(l));
        if (fights.length) out.push(`R4: ${other.file}, installed on ${unit} as ${other.installed}, sets ${fights.join(", ")}; it sorts ${other.installed > installed ? "after" : "before"} the fence's ${installed}${other.installed > installed ? ", so its lines win" : ""}`);
      }
      // R4. It extends a unit somebody can read.
      if (files[unit] === undefined) {
        if (!boxOnly.includes(unit)) out.push(`R4: ${dropin} fences ${unit}, which is not in deploy/ and has no box_only row in the roll-call`);
        continue;
      }
      // R4. The unit's own file says nothing the drop-in would have to fight.
      const own = settings(files[unit]).filter((l) => CPU_SETTING.test(l));
      if (own.length) out.push(`R4: ${unit}'s own file sets ${own.join(", ")}; the fence's drop-in and the unit would disagree`);
    }
  }

  // The control on NEVER: a name that matches no file guards nothing (a rename would void its row).
  for (const unit of Object.keys(NEVER)) {
    if (files[unit] === undefined) out.push(`control: ${unit} is listed as never fenced and is not in deploy/`);
  }
  return out;
}

test("the core fence as shipped: one weighted top-level slice, a slice-only drop-in for each fenced unit in its step, and no lock holder in step 1", () => {
  const deploy = readDeploy();
  assert.ok(Object.keys(deploy.files).filter((n) => /^postmark-.*\.service$/.test(n)).length > 25, "read fewer than 26 service files from deploy/; the reader is wrong");
  assert.deepEqual(fenceFindings(deploy), []);
  assert.ok(Object.keys(deploy.files).length > 100 && deploy.files["_archived/postmark-reads.slice"] !== undefined, "control: the reader takes every file under deploy/, folders included");
  assert.deepEqual(Object.keys(deploy.files).filter((n) => n.endsWith(".slice") && !n.includes("/")), [SLICE],"the slice has the name this file and the note give it");
  assert.deepEqual(fencedUnits(deploy, 1), FENCED_STEP_1, "step 1's units are the list above, each with its drop-in, and no other");
  assert.deepEqual(fencedUnits(deploy, 2), FENCED_STEP_2, "step 2's units are exactly the three lock holders");
  assert.deepEqual([...FENCED_STEP_1, ...FENCED_STEP_2].filter((u) => NEVER[u] || (FENCED_STEP_1.includes(u) && FENCED_STEP_2.includes(u))), [], "no unit is on two lists");
  assert.deepEqual(deploy.boxOnly.filter((u) => FENCED_STEP_1.includes(u) || FENCED_STEP_2.includes(u)), ["postmark-office-dev.service"], "the dev office is the one fenced unit whose file is only on the box");
  // Controls on the sibling reader: it does find the drop-ins that are there, by both routes.
  assert.deepEqual(dropinsFor("postmark-site-refresh.service", deploy.files).map((d) => d.installed).sort(), ["core-fence.conf", "keep-three.conf", "max-two-passes.conf"]);
  assert.ok(dropinsFor("postmark-world2-notary.service", deploy.files).some((d) => d.file === "postmark-world2-office-tree.conf" && d.installed === "office-tree.conf"), "a drop-in named only in its own header is found");
});

test("each fault, planted alone, is named, and it is the only finding", (t) => {
  const real = readDeploy();
  const fenceLines = `[Service]\nSlice=${SLICE}\n`;
  const copy = () => ({ files: { ...real.files }, boxOnly: [...real.boxOnly] });

  // The plantings are read against a clean, whole fence. When deploy/ itself has a finding, or a
  // fenced unit's drop-in is missing, the first test is red and names it; this one stands aside, so
  // that red is the only one to read.
  const whole = JSON.stringify([fencedUnits(real, 1), fencedUnits(real, 2)]) === JSON.stringify([FENCED_STEP_1, FENCED_STEP_2]);
  if (fenceFindings(copy()).length || !whole) return t.skip("deploy/ has a finding of its own, or not every fenced unit has its drop-in (the first test names it); the planted faults need a clean, whole fence");

  /** Plant one fault in a fresh copy; the planting must change the reading, and the findings must be exactly the `count` expected. */
  const planted = (what, plant, expected, count = 1) => {
    const d = copy();
    plant(d);
    assert.notDeepEqual(d, copy(), `${what}: the planting changed nothing`);
    const found = fenceFindings(d);
    assert.equal(found.length, count, `${what}: expected ${count} finding(s), got ${JSON.stringify(found)}`);
    for (const f of found) assert.match(f, expected, what);
  };
  /** The slice under another name, every drop-in following it: only the name is at fault. */
  const renamed = (to) => (d) => {
    d.files[to] = d.files[SLICE];
    delete d.files[SLICE];
    for (const u of FENCED_STEP_1) d.files[dropinOf(u, 1)] = `[Service]\nSlice=${to}\n`;
    for (const u of FENCED_STEP_2) d.files[dropinOf(u, 2)] = `[Service]\nSlice=${to}\n`;
  };

  // R2: the name.
  planted("the other shape, a child of system.slice", renamed("system-postmarkfence.slice"), /^R2: system-postmarkfence\.slice is not a top-level slice/);
  planted("the obvious name, a slice under a parent of its own", renamed("postmark-fence.slice"), /^R2: postmark-fence\.slice is not a top-level slice/);
  planted("the Testing site's nested name, shipped as prod's", renamed("uat-postmarkfence.slice"), /^R2: uat-postmarkfence\.slice is not a top-level slice/);

  // R1: the slice's one setting.
  planted("a quota beside the weight", (d) => { d.files[SLICE] += "CPUQuota=200%\n"; }, /^R1: .*"one slice file with a CPU weight and no quota"/);
  planted("cores pinned beside the weight", (d) => { d.files[SLICE] += "AllowedCPUs=2-3\n"; }, /^R1: .*"one slice file with a CPU weight and no quota"/);
  planted("a second [Slice] section carrying a quota", (d) => { d.files[SLICE] += "\n[Slice]\nCPUQuota=200%\n"; }, /^R1: /, 2);
  planted("a second [Slice] section carrying nothing", (d) => { d.files[SLICE] += "\n[Slice]\n"; }, /^R1: postmarkfence\.slice's sections are \[Unit\], \[Slice\], \[Slice\]/);
  planted("a weight that yields to nobody", (d) => { d.files[SLICE] = d.files[SLICE].replace(/^CPUWeight=\d+$/m, "CPUWeight=100"); }, /^R1: CPUWeight=100 is not below the default 100/);
  planted("a second slice", (d) => { d.files["postmarkother.slice"] = d.files[SLICE]; }, /^R1: deploy\/ holds 2 slice files/);

  // R3: the lock holders and the units residents depend on.
  planted("the ferry fenced", (d) => { d.files[dropinOf("postmark-ferry.service")] = fenceLines; }, /^R3: postmark-ferry\.service .* it works while holding the town lock/);
  planted("the crossing save fenced", (d) => { d.files[dropinOf("postmark-crossing-save.service")] = fenceLines; }, /^R3: postmark-crossing-save\.service .* it works while holding the town lock/);
  planted("the keeping tick fenced", (d) => { d.files[dropinOf("postmark-office-keep.service")] = fenceLines; }, /^R3: postmark-office-keep\.service .* it works while holding the town lock/);
  planted("the keeping tick's by-hand twin fenced", (d) => { d.files[dropinOf("postmark-office-keep-by-hand.service")] = fenceLines; }, /^R3: postmark-office-keep-by-hand\.service .* it works while holding the town lock/);
  planted("the clearing fenced", (d) => { d.files[dropinOf("postmark-world2-clearing.service")] = fenceLines; }, /^R3: postmark-world2-clearing\.service .* the candle's lock/);
  planted("the town index fenced", (d) => { d.files[dropinOf("postmark-town-index.service")] = fenceLines; }, /^R3: postmark-town-index\.service .* its run lock is the ferry's too/);
  planted("the Office fenced", (d) => { d.files[dropinOf("postmark-office.service")] = fenceLines; }, /^R3: postmark-office\.service .* it answers residents/);

  // R5: the steps.
  planted("the settlement given a step 1 file beside its step 2 file", (d) => { d.files[dropinOf("postmark-settlement.service", 1)] = fenceLines; }, /^R5: postmark-settlement\.service has a step 1 drop-in/);
  planted("the shadow's step 2 file renamed to a step 1 file", (d) => {
    d.files[dropinOf("postmark-settlement-shadow.service", 1)] = d.files[dropinOf("postmark-settlement-shadow.service", 2)];
    delete d.files[dropinOf("postmark-settlement-shadow.service", 2)];
  }, /^R5: postmark-settlement-shadow\.service has a step 1 drop-in/);
  planted("a step 1 unit given a step 2 file as well", (d) => { d.files[dropinOf("postmark-site-refresh.service", 2)] = fenceLines; }, /^R5: postmark-site-refresh\.service has a step 2 drop-in/);

  // R4: the drop-ins.
  planted("a drop-in that names another slice", (d) => { d.files[dropinOf("postmark-site-refresh.service")] = "[Service]\nSlice=system.slice\n"; }, /^R4: postmark-site-refresh\.service-dropin-core-fence\.conf holds/);
  planted("a drop-in that carries a second setting", (d) => { d.files[dropinOf("postmark-site-refresh.service")] = `${fenceLines}CPUQuota=50%\n`; }, /^R4: postmark-site-refresh\.service-dropin-core-fence\.conf holds/);
  planted("a sibling drop-in that names another slice and sorts after the fence's", (d) => { d.files["postmark-site-refresh.service-dropin-max-two-passes.conf"] += "Slice=system.slice\n"; },
    /^R4: postmark-site-refresh\.service-dropin-max-two-passes\.conf, installed on postmark-site-refresh\.service as max-two-passes\.conf, sets Slice=system\.slice; it sorts after the fence's core-fence\.conf, so its lines win$/);
  planted("a sibling drop-in that sets a quota", (d) => { d.files["postmark-site-refresh.service-dropin-keep-three.conf"] += "CPUQuota=50%\n"; },
    /^R4: postmark-site-refresh\.service-dropin-keep-three\.conf, installed on postmark-site-refresh\.service as keep-three\.conf, sets CPUQuota=50%; it sorts after/);
  planted("a new sibling drop-in that sorts before the fence's", (d) => { d.files["postmark-media-sweep.service-dropin-apply.conf"] = "[Service]\nAllowedCPUs=3\n"; },
    /^R4: postmark-media-sweep\.service-dropin-apply\.conf, installed on postmark-media-sweep\.service as apply\.conf, sets AllowedCPUs=3; it sorts before the fence's core-fence\.conf$/);
  planted("a shared drop-in, found by its own header, that sets a weight", (d) => { d.files["postmark-world2-office-tree.conf"] += "CPUWeight=500\n"; },
    /^R4: postmark-world2-office-tree\.conf, installed on postmark-world2-(backup|ingest|law-ingest|notary)\.service as office-tree\.conf, sets CPUWeight=500; it sorts after/, 4);
  planted("the ferry put in the fence under another drop-in's name", (d) => { d.files["postmark-ferry.service-dropin-quiet.conf"] = fenceLines; },
    /^R4: postmark-ferry\.service-dropin-quiet\.conf names postmarkfence\.slice and is not one of the fence's own files/);
  planted("the earpiece's own unit file naming the slice", (d) => { d.files["postmark-earpiece.service"] += `\nSlice=${SLICE}\n`; },
    /^R4: postmark-earpiece\.service names postmarkfence\.slice and is not one of the fence's own files/);
  planted("a script that starts its work in the slice", (d) => { d.files["office-keep.sh"] += `\nsystemd-run --slice=${SLICE} true\n`; },
    /^R4: office-keep\.sh names postmarkfence\.slice and is not one of the fence's own files/);
  planted("a drop-in for a unit nobody can read", (d) => { d.files[dropinOf("postmark-planted.service")] = fenceLines; }, /^R4: .* fences postmark-planted\.service, which is not in deploy\/ and has no box_only row/);
  planted("the dev office's box_only row gone", (d) => { d.boxOnly = d.boxOnly.filter((u) => u !== "postmark-office-dev.service"); }, /^R4: .* fences postmark-office-dev\.service, which is not in deploy\//);
  planted("a fenced unit whose own file names a slice", (d) => { d.files["postmark-site-refresh.service"] += "\nSlice=system.slice\n"; }, /^R4: postmark-site-refresh\.service's own file sets Slice=system\.slice/);

  planted("a never-fenced unit renamed away", (d) => { delete d.files["postmark-crossing-save.service"]; }, /^control: postmark-crossing-save\.service is listed as never fenced and is not in deploy\//);
});

// The box's roll-call asks systemd for `postmark*`, and the slice's name answers to that. This runs
// the roll-call's own reader over the line systemd would print: the slice is no unit to it, so it
// raises no ALARM-unmanifested and needs no row. The planted timer shows the reader is live.
test("the roll-call's discovery does not take the slice for a unit with no row", () => {
  const listed = ["postmark-office.service  enabled  enabled", `${SLICE}  static  -`].join("\n");
  const running = `${SLICE} loaded active active Postmark's core fence`;
  assert.ok(SLICE.startsWith("postmark"), "control: the name does match the roll-call's postmark* glob");
  assert.deepEqual(parseDiscovery(listed, running), ["postmark-office.service"]);
  assert.deepEqual(parseDiscovery(`${listed}\npostmark-planted.timer  enabled  enabled`, running), ["postmark-office.service", "postmark-planted.timer"]);
});

// R5, read where the operator reads it. The note's install loops are shell globs over deploy/. Each
// is run here, as a pattern, over the names deploy/ really holds: step 1's loop takes the nine and
// none of the three, and step 2's takes the three and none of the nine.
test("the note's step 1 commands cannot install a step 2 drop-in", () => {
  const note = read("CORE-FENCE.md");
  const names = Object.keys(readDeploy().files);
  const globbed = (glob) => { const re = new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`); return names.filter((n) => re.test(n)).sort(); };
  const loops = [...note.matchAll(/^for f in (?:deploy\/|"\$D"\/)(postmark-[^;\s]+); do$/gm)].map((m) => m[1]);
  assert.equal(loops.length, 4, `the note has four install loops (each step, on the box and on the Testing site); read ${JSON.stringify(loops)}`);
  const [one, two] = ["postmark-*.service-dropin-core-fence.conf", "postmark-*.service-dropin-core-fence-step-2.conf"];
  assert.deepEqual([...new Set(loops)].sort(), [one, two].sort(), "the loops glob the two kinds of file and nothing wider");
  assert.deepEqual(globbed(one), FENCED_STEP_1.map((u) => dropinOf(u, 1)), "step 1's loop takes the nine step 1 files and no other");
  assert.deepEqual(globbed(two), FENCED_STEP_2.map((u) => dropinOf(u, 2)), "step 2's loop takes the three step 2 files and no other");
  const stepOne = note.slice(note.indexOf("\n## Step 1: installing it"), note.indexOf("\n## Step 2: the three lock holders"));
  assert.ok(stepOne.includes(`for f in deploy/${one}; do`), "control: the slice of the note between those two headings is step 1's commands");
  assert.ok(!stepOne.includes("core-fence-step-2"), "step 1's section names no step 2 file");
});

// A text pin, and only that: it reads the note's words, not what the note means. It holds the
// places the note repeats the files (the weight, and each step's units), where a second copy drifts.
test("CORE-FENCE.md names the slice, its weight and every fenced unit in its step, as the files have them", () => {
  const note = read("CORE-FENCE.md");
  const weightLine = sectionsOf(read(SLICE)).find((s) => s.name === "Slice").lines[0];
  assert.match(weightLine, /^CPUWeight=\d+$/);
  assert.ok(note.includes(`The slice has \`${weightLine}\``), `the note's "What it does" gives the slice's weight as the file has it (${weightLine})`);
  assert.ok(note.includes(`\`${SLICE}\``), "the note names the slice");
  const table = note.slice(note.indexOf("\n## The twelve units, and what each one locks\n"), note.indexOf("\n## Which units are out, and why\n"));
  const cut = table.indexOf("\n### Step 2: ");
  assert.ok(table.indexOf("\n### Step 1: ") > 0 && cut > 0, "control: the note's table of the twelve has a part for each step");
  const [stepOne, stepTwo] = [table.slice(0, cut), table.slice(cut)];
  const row = (u) => `| \`${u}\` |`;
  assert.deepEqual(FENCED_STEP_1.filter((u) => !stepOne.includes(row(u)) || stepTwo.includes(row(u))), [], "a step 1 unit with no row under step 1, or with one under step 2");
  assert.deepEqual(FENCED_STEP_2.filter((u) => !stepTwo.includes(row(u)) || stepOne.includes(row(u))), [], "a step 2 unit with no row under step 2, or with one under step 1");
  assert.deepEqual(Object.keys(NEVER).filter((u) => table.includes(`\`${u}\``)), [], "a never-fenced unit is named among the fenced units");
});
