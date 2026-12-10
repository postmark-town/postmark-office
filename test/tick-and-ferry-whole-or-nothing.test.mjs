// tick-and-ferry-whole-or-nothing.test.mjs — POS-295 A: the tick's mint
// catch-up and the ferry's crossing either land whole or leave nothing.
//
//   node --test --test-timeout=180000 test/tick-and-ferry-whole-or-nothing.test.mjs
//
// ── THE INCIDENT THESE WATCH ────────────────────────────────────────────────
//
// 2026-09-28, 18:37Z: the office tick's welcome pass appended Corey's welcome
// to the town ledger. The verify after it failed on an OLDER committed line
// (Wildcat's, red since 13:59Z), the `&&` chain skipped the commit, and nothing
// put the file back. The town clone stayed dirty until 23:31Z and every office
// write that pulls it refused. The ferry's chain had the same shape: a gate that
// refuses after a write left that step's rows on disk until the next crossing's
// opening `reset --hard`, twelve hours later.
//
// ── WHAT RUNS HERE ──────────────────────────────────────────────────────────
//
// The SHIPPED TEXT of both, not a copy of their logic: `deploy/office-keep.sh` (the keeping half of the tick since POS-268's split)
// read from disk and run whole, and the ferry's `ExecStart` script lifted out of
// `deploy/postmark-ferry.service` the way systemd joins it. The one edit is the
// path: `/srv/postmark-office` becomes a fixture office root (and the ferry's
// `/usr/bin/node` becomes `node`), counted so a moved path fails loudly.
//
// Each run gets its own scratch town: a bare origin plus a clone, never the
// office tree's pinned town-clone and never the box's. The town's tools in it
// are STUBS, and on purpose: what is under test is the shell's control flow
// around them. Each stub keeps the one contract the shell reads from the real
// tool: `stamp-verify` reads the working-tree ledger and exits 1 on a bad line
// (here, any line carrying RED); `stamp-mint --append` and the welcome pass
// append to that file; `ferry.mjs` commits and pushes its own delivery, as the
// real one does (town tools/ferry.mjs, `git: committed`).
//
// Runs under `dash` where it exists (the box's /bin/sh), else `sh`; where
// neither is a real shell the file SKIPS rather than passes.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { fileURLToPath } from "node:url";
import { sealSkip, startSealSocket, stopSealSockets } from "./helpers/seal-socket.mjs";
import { MODULES, collect, manifest } from "../tools/town-pins.mjs";
import { startToolSocket, stopToolSockets } from "./helpers/town-tool-socket.mjs";

const OFFICE = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = tempDir("postmark-whole-");
after(() => { stopSealSockets(); stopToolSockets(); try { rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }); } catch { /* litter */ } });

const works = (shell) => spawnSync(shell, ["-c", "true"], { stdio: "ignore" }).status === 0;
const SH = works("dash") ? "dash" : works("sh") ? "sh" : null;
const skip = SH ? false : "no POSIX shell on this machine";
// The crossings reach the seal stage, which needs the socket stand-in (POSIX only).
const fskip = skip || sealSkip;
const fwd = (p) => p.replace(/\\/g, "/");

const LEDGER = "WHITE_PAGES/stamp-ledger.md";
const GIT_ENV = {
  GIT_AUTHOR_NAME: "fixture", GIT_AUTHOR_EMAIL: "fixture@postmark.invalid",
  GIT_COMMITTER_NAME: "fixture", GIT_COMMITTER_EMAIL: "fixture@postmark.invalid",
};

// ── the town's tools, stubbed to their shell-facing contract ────────────────
// POS-994: the ferry, the verify and the quests run in the town-tool sandbox,
// whose tools see PATH, HOME and TOWN_TZ only. So the stubs take their orders
// from the environment where they have one (the tick runs them directly) and
// from an orders file at a fixed path otherwise, which run() writes from the
// same STUB_ values (the stand-in socket does not confine reads). __ORDERS__ is
// that path, filled in per fixture.
const ORDERS = `
import { existsSync, readFileSync } from "node:fs";
export const O = { ...process.env, ...(existsSync("__ORDERS__") ? JSON.parse(readFileSync("__ORDERS__", "utf8")) : {}) };
`;
const CALLS = `
import { appendFileSync } from "node:fs";
import { O } from "./stub-orders.mjs";
export const call = (name) => { if (O.STUB_CALLS) appendFileSync(O.STUB_CALLS, name + "\\n"); };
`;
// The ferry's commit message, as the client writes it from the stub's report.
const FERRY_DATE = "2026-11-15";
const FERRY_SUBJECT = `ferry: 1 delivered, 0 bounced (${FERRY_DATE})`;
const APPEND = `
import { appendFileSync } from "node:fs";
export const append = (file, rows) => { for (const r of String(rows).split("|")) appendFileSync(file, r + "\\n"); };
`;
const TOWN_TOOLS = {
  "tools/stub-orders.mjs": ORDERS,
  "tools/stub-calls.mjs": CALLS,
  "tools/stub-append.mjs": APPEND,
  // POS-994: the verifier's public key is pinned with it, and the office verifies with the pinned one
  "tools/stamp-pubkey.pem": "a stub public key\n",
  // POS-994: the office-keep verify passes --registry, which the office's runner hands to the
  // pinned registry-source (in stamp-verify's closure, as in the town's)
  "tools/registry-source.mjs": `export async function registryFromArgv() { return { registry: null }; }\n`,
  "tools/stamp-verify.mjs": `
import { readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import "./registry-source.mjs";
import { call } from "./stub-calls.mjs";
import { O } from "./stub-orders.mjs";
call("verify");
const n = existsSync(O.STUB_VERIFY_COUNT) ? Number(readFileSync(O.STUB_VERIFY_COUNT, "utf8")) + 1 : 1;
writeFileSync(O.STUB_VERIFY_COUNT, String(n));
if (O.STUB_VERIFY_HANG === String(n)) {
  writeFileSync(O.STUB_HANG_MARK, "hanging");
  await new Promise((r) => setTimeout(r, 8000));
}
const bad = readFileSync("${LEDGER}", "utf8").split("\\n").findIndex((l) => l.includes("RED"));
// POS-341: STUB_OWED_UNTIL names the row that pays this crossing's mints; until
// the ledger holds it, the town's own "behind the mail" sentence is printed, in
// the town's own words and on stderr, as tools/stamp-verify.mjs prints it
const owed = O.STUB_OWED_UNTIL && !readFileSync("${LEDGER}", "utf8").includes(O.STUB_OWED_UNTIL);
if (bad !== -1 || owed) {
  const problems = [];
  if (bad !== -1) problems.push("line " + (bad + 1) + ": RED");
  if (owed) problems.push("ledger is 1 line(s) behind the derivation — mints owed, run the mint pass (not a tamper)");
  console.error("✗ stamp-ledger verification FAILED:\\n" + problems.map((p) => "  - " + p).join("\\n"));
  process.exit(1);
}
// POS-994: green, the office's runner (src/stamp-verify-pinned.mjs) asks the pinned verifier's library
export function verifyStampLedger() { return { ok: true, lines: 1, minted: 0, notes: [] }; }
`,
  "tools/stamp-mint.mjs": `
import { call } from "./stub-calls.mjs";
import { append } from "./stub-append.mjs";
call("mint " + process.argv.slice(2).filter((a) => a.startsWith("--") && a !== "--key").join(" "));
if (process.env.STUB_APPEND) append("${LEDGER}", process.env.STUB_APPEND);
`,
  // POS-994: the ferry runs --no-git in the sandbox, as ferry.mjs does then: it
  // moves the mail and writes its report, and the client commits and pushes.
  "tools/ferry.mjs": `
import { mkdirSync, writeFileSync } from "node:fs";
import { call } from "./stub-calls.mjs";
import { O } from "./stub-orders.mjs";
call("ferry");
const a = process.argv;
if (!a.includes("--no-git")) { console.error("the stub ferry was run with git"); process.exit(9); }
const d = O.STUB_FERRY_DELIVER ? 1 : 0;
if (d) {
  mkdirSync("WHITE_PAGES/inbox", { recursive: true });
  writeFileSync("WHITE_PAGES/inbox/" + O.STUB_FERRY_DELIVER + ".md", "a delivered letter\\n");
}
const report = a.includes("--report") ? a[a.indexOf("--report") + 1] : null;
if (report) writeFileSync(report, JSON.stringify({ ran: true, crossing: 293, town_sha: null, date: "${FERRY_DATE}", delivered: d, bounced: 0, committed: false, pushed: false, files: [] }));
`,
  "tools/quest-progress.mjs": `
import { writeFileSync } from "node:fs";
import { call } from "./stub-calls.mjs";
import { O } from "./stub-orders.mjs";
call("quests");
if (O.STUB_QUESTS) writeFileSync("TOWN_BULLETIN/quests.md", O.STUB_QUESTS + "\\n");
`,
  "TOWN_BULLETIN/quests.md": "quests at the founding\n",
  "PROJECTS/the-town-seal/seal.json": "{\"seal\":\"founding\"}\n",
  "PROJECTS/the-town-seal/the-town-seal.html": "<p>founding</p>\n",
  // the seal's fourth input, sent to the sandbox with the other three (POS-988)
  "WHITE_PAGES/mail-ledger.md": "the mail ledger at the founding\n",
};

// POS-988: the seal pair runs in the sandbox, which is sent these two files, the
// seal and the mail ledger, and nothing else: no tools/stub-calls.mjs and no
// environment. So the stubs stand alone, and take their orders from a control
// file at a fixed path that run() writes from the same STUB_SEAL and
// STUB_SEAL_VERIFY_EXIT as before (the stand-in socket does not confine reads).
// The seal writes the HTML too, as the real one does: the sandbox answers with both.
const sealStubs = (ctl) => ({
  "PROJECTS/the-town-seal/seal.mjs": `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const ctl = existsSync(${JSON.stringify(ctl)}) ? JSON.parse(readFileSync(${JSON.stringify(ctl)}, "utf8")) : {};
if (ctl.calls) appendFileSync(ctl.calls, "seal\\n");
if (ctl.env) writeFileSync(ctl.env, JSON.stringify(Object.keys(process.env).sort()));
const seal = ctl.seal || JSON.parse(readFileSync("PROJECTS/the-town-seal/seal.json", "utf8")).seal;
writeFileSync("PROJECTS/the-town-seal/seal.json", JSON.stringify({ seal }) + "\\n");
writeFileSync("PROJECTS/the-town-seal/the-town-seal.html", "<p>" + seal + "</p>\\n");
`,
  "PROJECTS/the-town-seal/verify.mjs": `
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const ctl = existsSync(${JSON.stringify(ctl)}) ? JSON.parse(readFileSync(${JSON.stringify(ctl)}, "utf8")) : {};
if (ctl.calls) appendFileSync(ctl.calls, "seal-verify\\n");
process.exit(Number(ctl.verifyExit || 0));
`,
});

// ── the office's side, stubbed where the tick and the ferry call it ─────────
const OFFICE_FILES = {
  "stamp-key.pem": "not a key\n",
  // POS-988: the real client, which sends the seal to the socket stand-in
  "tools/town-seal-sandbox.mjs": readFileSync(join(OFFICE, "tools", "town-seal-sandbox.mjs"), "utf8"),
  // POS-994: the real client, which runs the ferry, the verify and the quests through the socket stand-in
  "tools/town-tool-sandbox.mjs": readFileSync(join(OFFICE, "tools", "town-tool-sandbox.mjs"), "utf8"),
  // POS-341: the real tool, run against the town's stub verifier above
  "tools/stamp-verify-owed.mjs": readFileSync(join(OFFICE, "tools", "stamp-verify-owed.mjs"), "utf8"),
  "deploy/settle-pass.mjs": `
import { appendFileSync } from "node:fs";
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "settle\\n");
process.exit(Number(process.env.STUB_SETTLE_EXIT || 0));
`,
  "deploy/welcome-pass.mjs": `
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const town = process.argv[process.argv.indexOf("--town") + 1];
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "welcome\\n");
if (process.env.STUB_WELCOME) appendFileSync(join(town, "${LEDGER}"), process.env.STUB_WELCOME + "\\n");
if (process.env.STUB_WELCOME_MAKES) {
  const p = join(town, process.env.STUB_WELCOME_MAKES);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "made by the pass\\n");
}
process.exit(Number(process.env.STUB_WELCOME_EXIT || 0));
`,
  "tools/town-drain-run.mjs": `process.exit(Number(process.env.STUB_DRAIN_EXIT || 0));\n`,
  // POS-349: the ballot pass is the office's (it judges from the store); the
  // ferry runs it from inside the town clone, so the stub writes there.
  "tools/ballot-pass-run.mjs": `
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "ballot\\n");
if (process.env.STUB_BALLOT) {
  for (const r of String(process.env.STUB_BALLOT).split("|")) appendFileSync("${LEDGER}", r + "\\n");
  mkdirSync("WHITE_PAGES/office/outbox", { recursive: true });
  writeFileSync("WHITE_PAGES/office/outbox/ballot-receipt.md", "your ballot was counted\\n");
}
`,
  // POS-1309: the ferry's landstore guard. Its shell-facing contract is tools/stamp-land.mjs's: the ledger alone, when it holds new
  // lines past HEAD, lands as ONE commit with --message, pushed; nothing new is exit 0 and no commit; a moved past or a red verify
  // (a "RED" line) is exit 1 with nothing committed; STUB_LAND_UNRECORDED lands it and answers 5 (landed, the store not recorded).
  // The store's own transaction is the real landing's, tested in test/stamp-path-writers.test.mjs.
  "tools/stamp-land.mjs": `
import { appendFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const a = process.argv;
const clone = a[a.indexOf("--clone") + 1];
const msg = a[a.indexOf("--message") + 1];
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "stamp-land\\n");
if (!clone || !msg || !a.includes("--clone") || !a.includes("--message")) { console.error("usage: stamp-land.mjs --clone <town clone> --message <commit message>"); process.exit(2); }
const now = readFileSync(join(clone, "${LEDGER}"), "utf8");
const committed = execFileSync("git", ["-C", clone, "show", "HEAD:${LEDGER}"], { encoding: "utf8" });
if (now === committed) { console.log("[stamp-land] the ledger holds nothing new: nothing to land"); process.exit(0); }
if (process.env.STUB_LAND_EXIT) { console.error("[stamp-land] NOT LANDED: the store refused (stub)"); process.exit(Number(process.env.STUB_LAND_EXIT)); }
if (!now.startsWith(committed)) { console.error("[stamp-land] NOT LANDED: the stamp ledger on disk is not its committed bytes plus new lines"); process.exit(1); }
if (now.slice(committed.length).includes("RED")) { console.error("[stamp-land] NOT LANDED: the town's stamp-verify is red over the ledger as it stands"); process.exit(1); }
execFileSync("git", ["-C", clone, "add", "--", "${LEDGER}"]);
execFileSync("git", ["-C", clone, "commit", "-qm", msg, "--", "${LEDGER}"]);
execFileSync("git", ["-C", clone, "push", "-q"]);
if (process.env.STUB_LAND_UNRECORDED) { console.error("[stamp-land] LANDED, NOT RECORDED: the store did not record it"); process.exit(5); }
console.log("[stamp-land] landed through the store");
`,
  // POS-349: the tick takes the ballot files in as posts, store-only and non-fatal.
  "tools/ballots-backfill.mjs": `process.exit(0);\n`,
  // POS-347: the standing drain renders the town's standing ledger from the
  // store; this tick has no store, and the drain is non-fatal either way.
  "tools/standing-drain.mjs": `process.exit(0);\n`,
  // POS-353: the gangway drain, the same shape.
  "tools/gangway-drain.mjs": `process.exit(0);\n`,
  // POS-341: the mint pass is the office's runner, deciding from the store. Its
  // shell-facing contract: append the owed rows, verify, and only a green verify
  // commits and pushes them (with --message's subject); a red one leaves the
  // export as it arrived and exits 1. It records "mint-run --append", so the call
  // trail says which branch of the STAMP_LINES switch ran.
  "world2/tools/stamp-mint-run.mjs": `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const a = process.argv;
const clone = a[a.indexOf("--clone") + 1];
const msg = a.includes("--message") ? a[a.indexOf("--message") + 1] : "mint: crossing pass";
const ledger = join(clone, "${LEDGER}");
// POS-1166, the keep tick's two halves. --prepare <plan>: on the tick's snapshot, append the owed rows and verify them (a red one
// leaves the snapshot as it arrived, exit 1), then write the plan. --land <plan>: in the shared clone, under the lock, commit and
// push the candidate the shell put there; STUB_RUN_LOST_RACE makes the push lose to another writer (the clone ends at the remote's
// tip, nothing of the tick's landed, exit 4: overtaken).
if (a.includes("--prepare")) {
  if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "mint-run --prepare\\n");
  const plan = a[a.indexOf("--prepare") + 1];
  const rows = process.env.STUB_APPEND ? process.env.STUB_APPEND.split("|") : [];
  const arrived = readFileSync(ledger, "utf8");
  for (const r of rows) appendFileSync(ledger, r + "\\n");
  if (readFileSync(ledger, "utf8").split("\\n").some((l) => l.includes("RED"))) {
    writeFileSync(ledger, arrived);
    console.error("FATAL: stamp-verify is red over the appended ledger; nothing committed");
    process.exit(1);
  }
  writeFileSync(plan, JSON.stringify({ appended: rows.length }) + "\\n");
  process.exit(0);
}
if (a.includes("--land")) {
  if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "mint-run --land\\n");
  if (process.env.STUB_RUN_LOST_RACE) {
    const w = clone + ".other";
    execFileSync("git", ["clone", "-q", execFileSync("git", ["-C", clone, "remote", "get-url", "origin"], { encoding: "utf8" }).trim(), w]);
    appendFileSync(join(w, "${LEDGER}"), process.env.STUB_RUN_LOST_RACE + "\\n");
    execFileSync("git", ["-C", w, "commit", "-qam", "mint: the other writer's pass"]);
    execFileSync("git", ["-C", w, "push", "-q"]);
    execFileSync("git", ["-C", clone, "checkout", "-q", "HEAD", "--", "${LEDGER}"]);
    execFileSync("git", ["-C", clone, "pull", "-q", "--ff-only"]);
    console.error("FATAL: the plan's push lost a race (another writer landed on the town's main first); its commit is unmade and nothing is decided again in this tick: the next tick decides from the new head");
    process.exit(4);
  }
  execFileSync("git", ["-C", clone, "add", "${LEDGER}"]);
  execFileSync("git", ["-C", clone, "commit", "-qm", msg]);
  execFileSync("git", ["-C", clone, "push", "-q"]);
  process.exit(0);
}
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "mint-run --append\\n");
// POS-447: a pass that lost its push race to another writer and then refused
// (its last re-decide) leaves the clone at the remote's tip, clean, and exits 1.
// The other writer's row reaches origin here, and the clone follows it.
if (process.env.STUB_RUN_LOST_RACE) {
  appendFileSync(ledger, process.env.STUB_RUN_LOST_RACE + "\\n");
  execFileSync("git", ["-C", clone, "commit", "-qam", "mint: the other writer's pass"]);
  execFileSync("git", ["-C", clone, "push", "-q"]);
  execFileSync("git", ["-C", clone, "reset", "-q", "--hard", "HEAD~1"]);
  execFileSync("git", ["-C", clone, "merge", "-q", "--ff-only", "origin/main"]);
  console.error("FATAL: the stamp chain's head moved under the mint 3 times running (another writer is appending; 3 of them a lost push race); nothing appended — the next pass decides again");
  process.exit(1);
}
if (process.env.STUB_APPEND) {
  const arrived = readFileSync(ledger, "utf8");
  for (const r of process.env.STUB_APPEND.split("|")) appendFileSync(ledger, r + "\\n");
  if (readFileSync(ledger, "utf8").split("\\n").some((l) => l.includes("RED"))) {
    writeFileSync(ledger, arrived);
    console.error("FATAL: stamp-verify is red over the appended ledger; nothing committed");
    process.exit(1);
  }
  execFileSync("git", ["-C", clone, "add", "${LEDGER}"]);
  execFileSync("git", ["-C", clone, "commit", "-qm", msg]);
  execFileSync("git", ["-C", clone, "push", "-q"]);
}
`,
  // POS-341 part 4: the quest snapshot on the store's key base, the switch's
  // branch of the ferry's quest step. Its shell-facing contract is --snapshot's:
  // write TOWN_BULLETIN/quests.md (the shell commits it). "quests-run" in the
  // call trail says which branch ran.
  "world2/tools/quest-snapshot-run.mjs": `
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const a = process.argv;
const clone = a[a.indexOf("--clone") + 1];
if (process.env.STUB_CALLS) appendFileSync(process.env.STUB_CALLS, "quests-run\\n");
if (process.env.STUB_QUESTS) writeFileSync(join(clone, "TOWN_BULLETIN/quests.md"), process.env.STUB_QUESTS + "\\n");
`,
  // the store's catch-up of lines a shell committed, and the ferry's ingest: no-ops here
  "world2/tools/stamp-lines.mjs": `process.exit(0);\n`,
  "deploy/town-index-ingest.sh": 'echo "[town-index] stub" >&2; exit "${STUB_INGEST_EXIT:-0}"\n',
  "world2/tools/settlements-backfill.mjs": `console.log("0 rows written");\n`,
  "src/hydrate.mjs": `
import { writeFileSync } from "node:fs";
writeFileSync(process.argv[process.argv.indexOf("--db") + 1], "hydrated\\n");
`,
  "src/world-hydrate.mjs": `
import { writeFileSync } from "node:fs";
writeFileSync(process.argv[process.argv.indexOf("--db") + 1], "hydrated\\n");
`,
  // The keeping tick's last step and the witness that it ran past the lock.
  // office.db is no script's to write since POS-268 5b; the world hydration
  // (deploy/office-world-hydrate.sh, not staged here) reports itself skipped.
  "deploy/publish-windows.mjs": `
import { writeFileSync } from "node:fs";
writeFileSync("panes-published", "yes\\n");
`,
};

const BIN = {
  // The lock is the box's; one run at a time here, so it only has to succeed.
  flock: "#!/bin/sh\nexit 0\n",
  // The door answers with what the snapshot holds, so the receipt loop ends at once.
  curl: `#!/bin/sh\nprintf 'HTTP/1.1 200 OK\\r\\nX-Postmark-As-Of: %s\\r\\n\\r\\n' "$(git -C "$TOWN_CLONE" rev-parse HEAD)"\n`,
};

let seq = 0;
const write = (root, files) => {
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
};

/** A scratch town (bare origin + a clone) and an office root. `ledger` is the committed ledger. */
function fixture(ledger) {
  const root = join(scratch, `run-${++seq}`);
  const origin = join(root, "town.git");
  const seed = join(root, "seed");
  const town = join(root, "town");
  const office = join(root, "office");
  const bin = join(root, "bin");
  const g = (...a) => execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...GIT_ENV } });

  const orders = fwd(join(root, "orders.json"));
  const tools = Object.fromEntries(Object.entries(TOWN_TOOLS).map(([k, v]) => [k, v.replaceAll("__ORDERS__", orders)]));
  const townFiles = { ...tools, ...sealStubs(fwd(join(root, "seal-ctl.json"))) };
  write(seed, { ...townFiles, [LEDGER]: ledger.map((l) => `${l}\n`).join("") });
  // Byte-exact on every platform: a CRLF checkout would read as a dirty clone.
  g("init", "-q", "-b", "main", seed);
  g("-C", seed, "config", "core.autocrlf", "false");
  g("-C", seed, "add", "-A");
  g("-C", seed, "commit", "-qm", "founding");
  g("init", "-q", "--bare", "-b", "main", origin);
  g("-C", seed, "push", "-q", origin, "main");
  g("clone", "-q", "-c", "core.autocrlf=false", origin, town);
  g("-C", town, "config", "user.email", "pen@postmark.invalid");
  g("-C", town, "config", "user.name", "pen");
  write(office, OFFICE_FILES);
  // POS-994: the tick and the ferry run the town's modules through the office's
  // loader, as the office's pinned copies. The fixture office carries the real
  // loader and pins of THIS town's stubs, so the stubs are what run.
  write(office, {
    "src/town-tool.mjs": readFileSync(join(OFFICE, "src", "town-tool.mjs"), "utf8"),
    "src/stamp-verify-pinned.mjs": readFileSync(join(OFFICE, "src", "stamp-verify-pinned.mjs"), "utf8"),
  });
  const pinned = collect((p) => Buffer.from(townFiles[p]), MODULES.filter((m) => townFiles[`tools/${m}`] !== undefined));
  for (const [p, { bytes }] of pinned) write(join(office, "src", "town-pins"), { [p]: bytes });
  write(join(office, "src", "town-pins"), { "PINS.json": JSON.stringify(manifest(pinned, { townCommit: "d".repeat(40), readAt: "2026-11-16T00:00:00Z" })) });
  write(bin, BIN);
  return { root, origin, town, office, bin, g };
}

function envFor(fx, extra) {
  return {
    ...process.env,
    ...GIT_ENV,
    TOWN_PINS_DIR: "", // the fixture office's own pins, never the suite clone's
    PATH: `${fx.bin}${delimiter}${process.env.PATH}`,
    TOWN_CLONE: fwd(fx.town),
    WORLD_CLONE: fwd(fx.town),
    TOWN_LOCK: fwd(join(fx.root, "town.lock")),
    STUB_CALLS: join(fx.root, "calls.txt"),
    STUB_VERIFY_COUNT: join(fx.root, "verify-count.txt"),
    STUB_HANG_MARK: join(fx.root, "hanging"),
    TOWN_SEAL_SOCKET: fx.sealSocket,
    TOWN_TOOL_SOCKET: fx.toolSocket,
    ...extra,
  };
}

/** The shipped tick, with its office root moved into the fixture. */
function tickScript(fx) {
  const text = readFileSync(join(OFFICE, "deploy", "office-keep.sh"), "utf8");
  const hits = text.split("/srv/postmark-office").length - 1;
  assert.ok(hits >= 4, `the tick names /srv/postmark-office ${hits} time(s); the key (x2), the welcome pass and the lock were expected`);
  const out = join(fx.root, "office-keep.sh");
  writeFileSync(out, text.replaceAll("/srv/postmark-office", fwd(fx.office)));
  return out;
}

/** The ferry's ExecStart, joined the way systemd joins it, and its sh -c payload. */
function ferryPayload() {
  const unit = readFileSync(join(OFFICE, "deploy", "postmark-ferry.service"), "utf8");
  const line = unit.replace(/\\\n/g, " ").split("\n").find((l) => l.startsWith("ExecStart="));
  assert.ok(line, "the ferry unit has no ExecStart");
  const m = /\/bin\/sh -c '([^']*)'\s*$/.exec(line);
  assert.ok(m, "the ExecStart is no longer `flock … /bin/sh -c '<script>'`");
  return m[1];
}

function ferryScript(fx) {
  const payload = ferryPayload();
  assert.ok(payload.includes("/srv/postmark-office/tools/town-drain-run.mjs") && payload.includes("/usr/bin/node"),
    "the ferry's drain path moved; the fixture root substitution would miss it");
  fx.sealSocket ??= startSealSocket(join(fx.root, "seal.sock"));
  // the sandbox checks the clone against THIS fixture's pins, as the box's checks prod's (POS-994)
  fx.toolSocket ??= startToolSocket(join(fx.root, "tool.sock"), fx.town, { pinsDir: join(fx.office, "src", "town-pins") });
  return payload.replaceAll("/usr/bin/node", "node").replaceAll("/srv/postmark-office", fwd(fx.office));
}

/** The seal stubs' orders, and the sandboxed town tools' (POS-994), from the same STUB_ variables the other stubs read. */
function sealOrders(fx, extra = {}) {
  writeFileSync(join(fx.root, "seal-ctl.json"), JSON.stringify({
    calls: join(fx.root, "calls.txt"), seal: extra.STUB_SEAL, verifyExit: extra.STUB_SEAL_VERIFY_EXIT, env: extra.STUB_SEAL_ENV,
  }));
  const env = envFor(fx, extra);
  writeFileSync(join(fx.root, "orders.json"), JSON.stringify(Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith("STUB_")))));
}

const run = (fx, argv, extra) => (sealOrders(fx, extra), spawnSync(SH, argv, { cwd: fx.office, env: envFor(fx, extra), encoding: "utf8", timeout: 120000 }));

/**
 * Run under a wrapper that signals the whole process group with TERM once the
 * verify stub says it is hanging — systemd stopping the unit kills its cgroup
 * the same way. The wrapper traps TERM itself so it lives to report.
 */
function runKilled(fx, argv, extra) {
  sealOrders(fx, extra);
  const quoted = argv.map((a) => `'${a.replace(/'/g, "'\\''")}'`).join(" ");
  const mark = fwd(join(fx.root, "hanging"));
  const wrapper = `${SH} ${quoted} & p=$!; trap 'echo wrapper-saw-term' TERM; `
    + `n=0; while [ ! -f '${mark}' ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done; `
    + `sleep 0.3; kill -TERM 0; wait $p; echo "rc=$?"`;
  return spawnSync(SH, ["-c", wrapper], {
    cwd: fx.office, env: envFor(fx, extra), encoding: "utf8", timeout: 120000,
    detached: process.platform !== "win32",
  });
}

const status = (fx) => fx.g("-C", fx.town, "status", "--porcelain", "--untracked-files=all").trim();
const tracked = (fx) => fx.g("-C", fx.town, "status", "--porcelain", "--untracked-files=no").trim();
const head = (fx) => fx.g("-C", fx.town, "rev-parse", "HEAD").trim();
const originHead = (fx) => fx.g("-C", fx.origin, "rev-parse", "main").trim();
const ledgerAt = (fx) => readFileSync(join(fx.town, LEDGER), "utf8");
const calls = (fx) => existsSync(join(fx.root, "calls.txt")) ? readFileSync(join(fx.root, "calls.txt"), "utf8").trim().split("\n") : [];

// ═════════════════════════════════════════════════════════════════════════════
// THE TICK
// ═════════════════════════════════════════════════════════════════════════════

test("tick · control: a green ledger gets the pass's rows committed and pushed, and the clone ends clean", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  const r = run(fx, [tickScript(fx)], { STUB_APPEND: "mint row 3", STUB_WELCOME: "welcome row 4" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(status(fx), "", "the clone ends clean");
  const shown = fx.g("-C", fx.origin, "show", `main:${LEDGER}`);
  assert.match(shown, /mint row 3\nwelcome row 4\n$/, "both rows reached origin");
  assert.deepEqual(calls(fx), ["settle", "verify", "mint --append --repo", "welcome", "verify"], "the joins settle first; a verify before the write and one after it");
  assert.doesNotMatch(r.stderr, /ROLLED BACK|catch-up OFF|FAILED/);
  assert.ok(existsSync(join(fx.office, "panes-published")), "the tick went on to publish the panes");
});

test("tick · a ledger that arrives red gets nothing appended, and the journal says the catch-up is off", { skip }, () => {
  const fx = fixture(["row 1", "Wildcat's line, RED since 13:59Z"]);
  const before = ledgerAt(fx);
  const at = head(fx);
  const r = run(fx, [tickScript(fx)], { STUB_APPEND: "mint row 3", STUB_WELCOME: "Corey's welcome" });
  assert.equal(r.status, 0, `the tick itself carries on: ${r.stderr}`);
  assert.deepEqual(calls(fx), ["settle", "verify"], "neither the mint nor the welcome pass ran onto a red ledger");
  assert.equal(ledgerAt(fx), before, "not one byte appended");
  assert.equal(status(fx), "", "the clone is as clean as it arrived");
  assert.equal(head(fx), at);
  assert.match(r.stderr, /mint catch-up OFF — the ledger arrived red/, "the journal names why the catch-up is off");
  assert.ok(existsSync(join(fx.office, "panes-published")), "the tick's real work still ran");
});

test("tick · a verify that fails after the write restores the ledger and removes what the pass created, and nothing else", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  // A resident's untracked file that was there before the tick: not the pass's to remove.
  mkdirSync(join(fx.town, "WHITE_PAGES", "someone"), { recursive: true });
  writeFileSync(join(fx.town, "WHITE_PAGES", "someone", "draft.md"), "a draft that predates the tick\n");
  const before = ledgerAt(fx);
  const at = head(fx);
  const pushed = originHead(fx);
  const r = run(fx, [tickScript(fx)], {
    STUB_APPEND: "mint row 3", STUB_WELCOME: "a welcome the verify refuses: RED",
    STUB_WELCOME_MAKES: "WHITE_PAGES/made-by-the-pass.md",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(calls(fx), ["settle", "verify", "mint --append --repo", "welcome", "verify"]);
  assert.equal(tracked(fx), "", "no tracked file left modified: every pull and pen write can proceed");
  assert.equal(ledgerAt(fx), before, "the ledger is back to its arrival bytes");
  assert.equal(existsSync(join(fx.town, "WHITE_PAGES", "made-by-the-pass.md")), false, "the path the pass created is gone");
  assert.equal(readFileSync(join(fx.town, "WHITE_PAGES", "someone", "draft.md"), "utf8"), "a draft that predates the tick\n",
    "an untracked file that was there before the pass is left alone");
  assert.equal(head(fx), at, "no commit");
  assert.equal(originHead(fx), pushed, "no push");
  // POS-1166: the pass wrote only its own snapshot, never the shared clone, so there is nothing to roll back there
  assert.doesNotMatch(r.stderr, /mint catch-up ROLLED BACK/);
  assert.match(r.stderr, /mint catch-up FAILED \(non-fatal\) — the plan's lines above name why; nothing reached the town clone/);
});

test("tick · a tick killed during the post-write verify leaves the shared clone exactly as it arrived (POS-1166: the verify runs on the plan's snapshot)", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  const before = ledgerAt(fx);
  const at = head(fx);
  const r = runKilled(fx, [tickScript(fx)], { STUB_APPEND: "mint row 3", STUB_WELCOME: "welcome row 4", STUB_VERIFY_HANG: "2" });
  assert.ok(existsSync(join(fx.root, "hanging")), `the kill never happened: ${r.stdout} ${r.stderr}`);
  assert.match(r.stdout, /rc=(143|130|129)/, `the tick died of the signal: ${r.stdout}`);
  assert.equal(ledgerAt(fx), before, `the killed tick's rows never reached the shared clone: ${r.stdout} ${r.stderr}`);
  assert.equal(head(fx), at, "no commit");
  assert.equal(status(fx), "", "and the clone is clean");
});

test("tick · a quiet tick (nothing owed) costs one verify, as before", { skip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, [tickScript(fx)], {});
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(calls(fx), ["settle", "verify", "mint --append --repo", "welcome"],
    "the arrival check already read these bytes; a second verify would lengthen every tick's lock hold for nothing");
  assert.equal(status(fx), "");
});

test("tick · merged joins settle BEFORE the join-bundle pass, and a failed settle stops nothing", { skip }, () => {
  // THE ORDER IS THE WHOLE FIX (Keemin, 2026-09-29). A handle bound before the
  // welcome pass is paid under its GitHub id; one bound after it is paid under
  // its card username, and binding it then puts two welcome lines in one house
  // (Wildcat, 2026-09-28). Read from the calls the shipped tick makes, not its text.
  const fx = fixture(["row 1"]);
  const r = run(fx, [tickScript(fx)], { STUB_WELCOME: "welcome row 2", STUB_SETTLE_EXIT: "1" });
  assert.equal(r.status, 0, r.stderr);
  const seen = calls(fx);
  assert.ok(seen.indexOf("settle") !== -1 && seen.indexOf("settle") < seen.indexOf("welcome"),
    `the settle pass runs before the welcome pass: ${seen.join(", ")}`);
  assert.equal(seen.filter((c) => c === "settle").length, 1, "once per tick");
  assert.match(r.stderr, /settle pass FAILED \(non-fatal\)/, "a settle that fails says so");
  assert.match(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /welcome row 2\n$/, "and the welcome still ran and landed");
});

// ═════════════════════════════════════════════════════════════════════════════
// THE FERRY
// ═════════════════════════════════════════════════════════════════════════════

test("ferry · the unit's script survives systemd's reading of it", () => {
  const payload = ferryPayload();
  assert.doesNotMatch(payload, /%/, "systemd expands % specifiers in ExecStart before sh sees them");
  assert.doesNotMatch(payload, /#/, "the continuation lines join into ONE line: a # would comment out the rest of the chain");
  assert.doesNotMatch(payload, /\$\{/, "systemd substitutes ${VAR} inside a word, from its own environment");
  const trap = payload.indexOf("trap undo EXIT");
  assert.ok(trap !== -1, "the ferry carries no EXIT trap");
  assert.ok(trap < payload.indexOf("town-drain-run.mjs") && trap < payload.indexOf("town-tool-sandbox.mjs ferry"),
    "the trap is armed before the first write");
  assert.ok(payload.indexOf("reset --hard -q HEAD", trap) !== -1, "the opening reset/clean pair stays as the backstop");
});

test("ferry · control: a green crossing commits every pass and ends clean, with no rollback", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], {
    STUB_FERRY_DELIVER: "letter-1", STUB_APPEND: "mint row 2", STUB_BALLOT: "ballot row 3",
    STUB_QUESTS: "quests moved", STUB_SEAL: "resealed",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(status(fx), "");
  assert.equal(head(fx), originHead(fx), "everything pushed");
  const log = fx.g("-C", fx.town, "log", "--format=%s", "-6").trim().split("\n");
  assert.deepEqual(log.slice(0, 5), ["seal: re-seal at the crossing", "quests: crossing leaderboard", "ballot: crossing pass", "mint: crossing pass", FERRY_SUBJECT]);
  assert.doesNotMatch(r.stderr, /a gate refused/);
});

test("ferry · a red verify after the mint leaves the clone at its last commit, and the delivery stays", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { STUB_FERRY_DELIVER: "letter-1", STUB_APPEND: "mint row 2 RED" });
  assert.notEqual(r.status, 0, "the refusal is still loud: the unit fails");
  assert.equal(status(fx), "", "no mint row left on disk");
  assert.equal(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), FERRY_SUBJECT, "the committed delivery stays");
  assert.equal(ledgerAt(fx), "row 1\n");
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit 1\)/);
});

test("ferry · a red verify after the ballot pass removes the receipt it created and keeps the mint commit", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { STUB_APPEND: "mint row 2", STUB_BALLOT: "ballot row 3 RED" });
  assert.notEqual(r.status, 0);
  assert.equal(status(fx), "", "no ballot row and no receipt left behind");
  assert.equal(existsSync(join(fx.town, "WHITE_PAGES", "office", "outbox", "ballot-receipt.md")), false);
  assert.equal(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), "mint: crossing pass");
  assert.equal(ledgerAt(fx), "row 1\nmint row 2\n");
});

// POS-988: a refusal inside the sandbox writes nothing into the clone (the
// client writes only on a green answer), so this holds the "nothing written"
// half. The undo at the seal stage is the next test's.
test("ferry · a refusing sandboxed seal verify writes nothing into the clone", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { STUB_SEAL: "a bad seal", STUB_SEAL_VERIFY_EXIT: "1" });
  assert.notEqual(r.status, 0);
  // POS-988: the refusal is the sandbox's, and it still fails the seal stage
  assert.match(r.stderr, /\[seal\] the sandboxed seal refused at verify \(exit 1\)/);
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit 1\)/);
  assert.deepEqual(calls(fx).filter((c) => c.startsWith("seal")), ["seal", "seal-verify"], "the seal ran, then its verify refused");
  assert.equal(status(fx), "");
  assert.equal(readFileSync(join(fx.town, "PROJECTS", "the-town-seal", "seal.json"), "utf8"), "{\"seal\":\"founding\"}\n");
});

// ── POS-988: THE SEAL RUNS WITH NONE OF THE FERRY'S RIGHTS ──────────────────
// The stage calls tools/town-seal-sandbox.mjs, which sends the seal to
// postmark-town-seal.socket (here, the stand-in in test/helpers/seal-socket.mjs).
// THE CAN-FAIL FLIPS: put `node PROJECTS/the-town-seal/seal.mjs` back in the
// chain (the seal sees GH_TOKEN and the rest), or let the client exit 0 when
// the socket does not answer (the crossing goes green with a stale seal).

// THE CAN-FAIL FLIP for the undo at the seal stage: take `trap undo EXIT` out of
// the payload and the re-seal stays on disk.
test("ferry · a seal stage that wrote both outputs and then refused at its commit is put back by the undo (POS-988)", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  // A planted hook refuses the seal's commit and nothing else: the client has
  // written both outputs into the clone by then, so only the undo can take them back.
  const hook = join(fx.town, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\nif git diff --cached --name-only | grep -q '^PROJECTS/the-town-seal/'; then echo 'planted hook: the seal commit refused' >&2; exit 1; fi\nexit 0\n");
  chmodSync(hook, 0o755);
  const r = run(fx, ["-c", ferryScript(fx)], { STUB_FERRY_DELIVER: "letter-1", STUB_QUESTS: "quests moved", STUB_SEAL: "resealed" });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout, /\[seal\] sealed in the sandbox/, "the client wrote the outputs before the commit refused");
  assert.match(r.stderr, /planted hook: the seal commit refused/);
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit 1\)/);
  assert.equal(status(fx), "", "the undo took the written outputs back");
  assert.equal(readFileSync(join(fx.town, "PROJECTS", "the-town-seal", "seal.json"), "utf8"), "{\"seal\":\"founding\"}\n");
  assert.equal(readFileSync(join(fx.town, "PROJECTS", "the-town-seal", "the-town-seal.html"), "utf8"), "<p>founding</p>\n");
  assert.equal(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), "quests: crossing leaderboard", "the passes before the seal stay committed");
});

test("ferry · the seal runs with none of the ferry's environment (POS-988)", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const seen = join(fx.root, "seal-env.json");
  const r = run(fx, ["-c", ferryScript(fx)], { STUB_SEAL: "resealed", STUB_SEAL_ENV: seen, GH_TOKEN: "fixture-token-not-real" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), ["PATH"], "the seal saw PATH and nothing else: no GH_TOKEN, no TOWN_CLONE, no stub orders");
  assert.equal(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), "seal: re-seal at the crossing", "and the ferry's own shell still commits it");
  assert.equal(readFileSync(join(fx.town, "PROJECTS", "the-town-seal", "the-town-seal.html"), "utf8"), "<p>resealed</p>\n", "both outputs came back, byte-exact");
  assert.equal(status(fx), "");
  assert.equal(head(fx), originHead(fx), "everything pushed");
});

test("ferry · a seal sandbox that does not answer fails the seal stage, and the undo keeps what committed before it (POS-988)", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], {
    STUB_FERRY_DELIVER: "letter-1", STUB_QUESTS: "quests moved", STUB_SEAL: "resealed",
    TOWN_SEAL_SOCKET: fwd(join(fx.root, "no-such.sock")),
  });
  assert.notEqual(r.status, 0, "a missing sandbox is a refusal, never a skipped seal");
  assert.match(r.stderr, /\[seal\] the seal sandbox did not answer at .*no-such\.sock/);
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit 1\)/);
  assert.ok(!calls(fx).includes("seal"), "nothing ran the seal in the ferry's own process");
  assert.equal(status(fx), "");
  assert.equal(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), "quests: crossing leaderboard", "the passes before the seal stay committed");
  assert.equal(readFileSync(join(fx.town, "PROJECTS", "the-town-seal", "seal.json"), "utf8"), "{\"seal\":\"founding\"}\n");
});

test("ferry · a crossing stopped mid-pass restores too", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = runKilled(fx, ["-c", ferryScript(fx)], { STUB_APPEND: "mint row 2", STUB_VERIFY_HANG: "1" });
  assert.ok(existsSync(join(fx.root, "hanging")), `the kill never happened: ${r.stdout} ${r.stderr}`);
  assert.match(r.stdout, /rc=(143|130|129)/, `the crossing died of the signal: ${r.stdout}`);
  assert.equal(status(fx), "", `the stopped crossing's mint row is gone: ${r.stderr}`);
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit (143|130|129)\)/, "the trap says what it did");
  assert.equal(ledgerAt(fx), "row 1\n");
});

// ── POS-341, BEHIND STAMP_LINES ─────────────────────────────────────────────
// Every test above runs with the switch unset: the town's own --append, as
// before, and no store step. These run the same scripts with STAMP_LINES=store:
// the office's runner mints from the store and commits its own verified rows
// in its store transaction, so a later refusal keeps them, and the shell's own
// commit carries only what the welcome and stage passes wrote.
const STORE = { STAMP_LINES: "store" };

test("tick · STAMP_LINES=store: the store's plan is made off the lock and lands under it, the mint's rows and the welcome's in its one transaction's commit", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  const r = run(fx, [tickScript(fx)], { ...STORE, STUB_APPEND: "mint row 3", STUB_WELCOME: "welcome row 4" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(status(fx), "", "the clone ends clean");
  assert.match(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /mint row 3\nwelcome row 4\n$/, "both rows reached origin");
  assert.deepEqual(calls(fx), ["settle", "verify", "mint-run --prepare", "welcome", "verify", "mint-run --land"], "the switch took the runner, not the town's --append");
  assert.deepEqual(fx.g("-C", fx.town, "log", "--format=%s", "-1").trim(), "mint: tick catch-up pass", "one commit, the store's landing, carries both");
});

test("tick · STAMP_LINES=store: a verify that fails after the welcome pass lands nothing, the plan's mint rows included: the shared clone was never written", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  const before = ledgerAt(fx);
  const at = head(fx);
  const r = run(fx, [tickScript(fx)], { ...STORE, STUB_APPEND: "mint row 3", STUB_WELCOME: "a welcome the verify refuses: RED" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(tracked(fx), "");
  assert.equal(ledgerAt(fx), before, "the candidate is whole or nothing: its mint rows re-derive on the next tick");
  assert.equal(head(fx), at, "no commit");
  assert.equal(originHead(fx), at, "nothing reached origin");
  assert.equal(calls(fx).includes("mint-run --land"), false, "nothing red is landed");
  assert.match(r.stderr, /mint catch-up FAILED \(non-fatal\)/);
});

test("tick · STAMP_LINES=store: a runner that lost its push race and refused leaves the clone at the remote's tip, never the arrival bytes over it (POS-447)", { skip }, () => {
  const fx = fixture(["row 1", "row 2"]);
  // POS-1166: the race is lost at the landing (the plan has a mint row, so the store's own transaction lands it)
  const r = run(fx, [tickScript(fx)], { ...STORE, STUB_APPEND: "mint row 3", STUB_RUN_LOST_RACE: "the other writer's row 3", STUB_WELCOME: "welcome row 4" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(head(fx), originHead(fx), "the clone is at the remote's tip");
  assert.equal(tracked(fx), "", "and clean: the ledger is HEAD's, the other writer's row in it");
  assert.equal(ledgerAt(fx), "row 1\nrow 2\nthe other writer's row 3\n");
  assert.match(r.stderr, /mint catch-up ROLLED BACK/);
});

test("ferry · STAMP_LINES=store: the runner's commit is the crossing's mint commit, and nothing else moves", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], {
    ...STORE, STUB_FERRY_DELIVER: "letter-1", STUB_APPEND: "mint row 2", STUB_BALLOT: "ballot row 3",
    STUB_QUESTS: "quests moved", STUB_SEAL: "resealed",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(status(fx), "");
  assert.equal(head(fx), originHead(fx), "everything pushed");
  assert.ok(calls(fx).includes("mint-run --append") && !calls(fx).includes("mint --append --repo"), `the switch took the runner: ${calls(fx).join(", ")}`);
  assert.ok(calls(fx).includes("quests-run") && !calls(fx).includes("quests"), `and the quest snapshot on the store's key base: ${calls(fx).join(", ")}`);
  // POS-1309: the ballot stub leaves its ledger row for the shell, so the landstore guard lands it, the ledger alone, before
  // the catch-all commits the receipt: one more commit, every other subject in its place
  const log = fx.g("-C", fx.town, "log", "--format=%s", "-7").trim().split("\n");
  assert.deepEqual(log.slice(0, 6), ["seal: re-seal at the crossing", "quests: crossing leaderboard", "ballot: crossing pass",
    "ballot: crossing pass (ledger)", "mint: crossing pass", FERRY_SUBJECT]);
  assert.deepEqual(calls(fx).filter((c) => c === "stamp-land"), ["stamp-land"], "the guard ran once: only the ballot left ledger lines");
  assert.equal(fx.g("-C", fx.town, "show", "--format=", "--name-only", "HEAD~3").trim(), LEDGER, "the landing carried the ledger and nothing else");
  assert.equal(fx.g("-C", fx.town, "show", "--format=", "--name-only", "HEAD~2").trim(), "WHITE_PAGES/office/outbox/ballot-receipt.md", "the catch-all carried the receipt, never the ledger");
});

// POS-1309 (the FIX of 82c668a5, F2): the guard's landing LANDED and the store did not record it (stamp-land exit 5). The row
// is on the town; the crossing stops at that step as at any failed one (the unit's `&&`), so no catch-all runs after it, and
// the next crossing's stamped write records the line first. Never a raw commit, never a second landing of the row.
test("ferry · STAMP_LINES=store: a landing that LANDED and was not recorded (exit 5) keeps its row on the town and stops the crossing there", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { ...STORE, STUB_APPEND: "mint row 2", STUB_BALLOT: "ballot row 3", STUB_LAND_UNRECORDED: "1" });
  assert.notEqual(r.status, 0, "the unit's `&&`: the crossing stops at the step that exited 5");
  assert.match(r.stderr, /\[stamp-land\] LANDED, NOT RECORDED/);
  assert.match(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /mint row 2\nballot row 3\n$/, "the row landed on the town, once");
  const subjects = fx.g("-C", fx.town, "log", "--format=%s").split("\n");
  assert.equal(subjects[0], "ballot: crossing pass (ledger)", "the landing's commit is the last: no catch-all after it");
  assert.equal(subjects.filter((s) => s === "ballot: crossing pass (ledger)").length, 1);
});

test("ferry · STAMP_LINES=store: a ballot row the landing refuses stops the crossing, and no catch-all commits it raw", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { ...STORE, STUB_APPEND: "mint row 2", STUB_BALLOT: "ballot row 3", STUB_LAND_EXIT: "1" });
  assert.notEqual(r.status, 0, "a refused landing is the unit's `&&`: the crossing stops");
  assert.match(r.stderr, /\[stamp-land\] NOT LANDED/);
  assert.deepEqual(calls(fx).filter((c) => c === "stamp-land"), ["stamp-land"]);
  const subjects = fx.g("-C", fx.town, "log", "--format=%s").split("\n");
  assert.ok(!subjects.some((s) => s.startsWith("ballot: crossing pass")), `no ballot commit, raw or landed: ${subjects.slice(0, 4).join(" | ")}`);
  assert.doesNotMatch(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /ballot row 3/, "the refused row never reached the town");
  assert.match(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /mint row 2\n$/, "the runner's own landing stands");
});

test("ferry · STAMP_LINES=store: a crossing stopped after the runner keeps its committed rows", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = runKilled(fx, ["-c", ferryScript(fx)], { ...STORE, STUB_APPEND: "mint row 2", STUB_VERIFY_HANG: "1" });
  assert.ok(existsSync(join(fx.root, "hanging")), `the kill never happened: ${r.stdout} ${r.stderr}`);
  assert.equal(status(fx), "", `the stopped crossing left the clone clean: ${r.stderr}`);
  assert.equal(ledgerAt(fx), "row 1\nmint row 2\n", "the runner committed its verified row in its own transaction");
});

// ── POS-341: A FAILED INGEST SKIPS THE STORE MINT (Darko 2026-10-20 15:38) ──
// The ferry names the skip, never runs the runner, and finishes the crossing:
// the ledger is then behind the mail by this crossing's mints, which the town's
// verifier reads as red, so after a skip both verifies read "mints owed" as not
// red (tools/stamp-verify-owed.mjs), and nothing else. The keep tick pays them:
// its arrival check is the same owed-tolerant verify, its mint the catch-up.
// THE CAN-FAIL FLIPS: run the runner after a failed ingest (the mint commit
// appears and "mint-run --append" is in the trail), or verify after a skip with
// the plain town verify (the crossing goes red at the line after the skip), or
// put the plain verify back at the tick's arrival (the catch-up stays OFF).
const SKIP_MINT = /\[ferry\] the town-index ingest failed: the store mint is skipped this crossing, and the keep tick pays what is owed/;

test("ferry · STAMP_LINES=store: a failed ingest skips the store mint, names it, and the crossing completes", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], {
    ...STORE, STUB_INGEST_EXIT: "1", STUB_FERRY_DELIVER: "letter-1", STUB_OWED_UNTIL: "mint row 2", STUB_APPEND: "mint row 2",
    STUB_QUESTS: "quests moved", STUB_SEAL: "resealed",
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, SKIP_MINT, "the skip is named on one line");
  assert.doesNotMatch(r.stderr, /a gate refused/, "no red moved one line down");
  assert.ok(!calls(fx).includes("mint-run --append"), `the runner never ran: ${calls(fx).join(", ")}`);
  assert.deepEqual(calls(fx).filter((c) => ["verify", "ballot", "quests-run", "seal", "seal-verify"].includes(c)),
    ["verify", "ballot", "verify", "quests-run", "seal", "seal-verify"], "every pass after the mint still ran");
  assert.match(r.stdout, /behind the mail and nothing else/, "the verifies read the owed mints as not red");
  assert.equal(ledgerAt(fx), "row 1\n", "nothing minted: the ledger is behind by this crossing's mints");
  assert.equal(status(fx), "");
  assert.equal(head(fx), originHead(fx), "everything pushed");
  assert.deepEqual(fx.g("-C", fx.town, "log", "--format=%s", "-3").trim().split("\n"),
    ["seal: re-seal at the crossing", "quests: crossing leaderboard", FERRY_SUBJECT], "no mint commit, and the rest landed");
});

test("ferry · STAMP_LINES=store: after a skipped mint a real red still stops the crossing", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], {
    ...STORE, STUB_INGEST_EXIT: "1", STUB_OWED_UNTIL: "mint row 2", STUB_BALLOT: "ballot row 3 RED",
  });
  assert.notEqual(r.status, 0, "owed is not red; a bad line is");
  assert.match(r.stderr, SKIP_MINT);
  assert.match(r.stderr, /line 2: RED/, "the town's own words");
  assert.match(r.stderr, /\[ferry\] a gate refused \(exit 1\)/);
  assert.equal(status(fx), "", "the ballot's row and receipt are gone");
  assert.equal(ledgerAt(fx), "row 1\n");
});

test("ferry · STAMP_LINES=store: an ingest that succeeds still mints, with the plain verify", { skip: fskip }, () => {
  const fx = fixture(["row 1"]);
  const r = run(fx, ["-c", ferryScript(fx)], { ...STORE, STUB_OWED_UNTIL: "mint row 2", STUB_APPEND: "mint row 2" });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, SKIP_MINT);
  assert.doesNotMatch(r.stdout, /behind the mail and nothing else/, "no owed tolerance on a crossing that minted");
  assert.ok(calls(fx).includes("mint-run --append"));
  assert.equal(ledgerAt(fx), "row 1\nmint row 2\n");
});

for (const [label, extra] of [["the switch off", {}], ["STAMP_LINES=store", STORE]]) {
  test(`tick · ${label}: a ledger that arrives with only mints owed is caught up, not refused (the ferry's skip relies on it)`, { skip }, () => {
    const fx = fixture(["row 1"]);
    const r = run(fx, [tickScript(fx)], { ...extra, STUB_OWED_UNTIL: "mint row 2", STUB_APPEND: "mint row 2" });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /mint catch-up OFF/, "owed is what the catch-up pays");
    assert.match(fx.g("-C", fx.origin, "show", `main:${LEDGER}`), /mint row 2\n$/, "the owed mint reached origin");
    assert.equal(status(fx), "");
  });
}

test("the switch off is the town's --append: the unset tick and crossing never call the runner", { skip: fskip }, () => {
  const tick = fixture(["row 1"]);
  run(tick, [tickScript(tick)], { STUB_APPEND: "mint row 2" });
  assert.ok(calls(tick).includes("mint --append --repo") && !calls(tick).includes("mint-run --append"), calls(tick).join(", "));
  const ferry = fixture(["row 1"]);
  run(ferry, ["-c", ferryScript(ferry)], { STUB_APPEND: "mint row 2" });
  assert.ok(calls(ferry).includes("mint --append --repo") && !calls(ferry).includes("mint-run --append"), calls(ferry).join(", "));
  assert.ok(calls(ferry).includes("quests") && !calls(ferry).includes("quests-run"), calls(ferry).join(", "));
});
