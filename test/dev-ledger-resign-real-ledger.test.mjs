// dev-ledger-resign-real-ledger.test.mjs — the dev re-sign over the town's REAL
// ledger, then the town's own verifier, as the dev freshen runs them (POS-925).
//
// suite-file-timeout: 600000
//
// MINUTES BY DESIGN: the town's verifier replays the whole real ledger (36,072
// lines at town e9cb5e87). Measured on the Windows pool box under load on
// 2026-12-10: the stand-in clone 37 s, the re-sign 38 s, one verifier pass 96 to
// 116 s. The cap above is the file's own in CI (.github/scripts/suite-lib.mjs §
// a file's own cap); run it locally as a single file, not under npm test's 180 s.
//
// WHY. On the w44 ship morning (2026-10-25) the dev freshen refused a newer
// ledger: the town had gained a ruled exception the re-sign did not carry, and
// the rehearsal went red on dev state, not code. test/dev-ledger-resign.test.mjs
// drives every property of the re-sign over small fixture ledgers, which hold
// only the exceptions someone thought to write into them. POS-791 item 3 (the w44
// ship) asked for "a test that runs the re-sign over prod's current ledger"; this
// runs it over the nearest real ledger CI holds, the town clone at
// test/clone-pins.json's town pin. A pin bump carries newer exceptions along, so a
// ruled exception added later that the re-sign does not carry goes red here, in
// CI, rather than on ship morning.
//
// WHAT IT RUNS: deploy/postmark-dev-freshen.sh's own three steps, in its order,
// on a throwaway stand-in of the pinned town clone (test/helpers/clone-sparse.mjs
// § standinClone, the dev rehearsal's own stand-in: LF bytes, the suite's sparse
// set) tagged as the box's sandbox/seed:
//   1. pin the seed (the engine the re-sign loads);
//   2. tools/dev-ledger-resign.mjs § resignDevTown, under a fresh dev key;
//   3. pin the re-signed town, and run the town's verifier through the office's
//      door (`node src/town-tool.mjs run stamp-verify.mjs --clone <town> --`).
// The freshen's law (its header): "the town's verifier, the pinned copy, over the
// re-signed ledger. Red puts the clone back on the seed ... and fails the unit."
// THE CONTROL runs the same door over the same town before the re-sign, under the
// seed's pins, so a red after the re-sign is named as the re-sign's or the
// ledger's. It runs only when the verdict is red (a whole replay of the ledger
// costs a minute or two), and its verdict is in the red's message.
//
// THE CAN-FAIL FLIPS (run at town e9cb5e87, 2026-12-10; each restored and checked):
//   · tools/stamp-sandbox.mjs § carryRuledSignatures keeps its list but skips
//     its writeFileSync: the verifier reds, the control green ("line 14751:
//     LAWFUL fails — welcome names household "login:postmark-pen"", a ruled
//     welcome stamp-verify names by signature);
//   · tools/stamp-sandbox.mjs § resignLedger drops the `canonical.split(tok)`
//     rewrite: the verifier reds, the control green ("line 21582: LAWFUL fails
//     — …/briefed-recredit is not followed by the burn of the mint it
//     corrects", the w45 freshen's own red);
//   · carryRuledSignatures returns [] before writing anything: reds at "the
//     re-sign carried a ruled exception", before the verifier runs.

import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DISABLED_PUSH_URL, resignDevTown } from "../tools/dev-ledger-resign.mjs";
import { standinClone } from "./helpers/clone-sparse.mjs";
import { pinTown } from "./helpers/pinned-town.mjs";
import { NO_TOWN, OFFICE_ROOT, townClone } from "./fixture-paths.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const TOWN = townClone();
const SKIP = !TOWN && NO_TOWN;
const LEDGER = join("WHITE_PAGES", "stamp-ledger.md");

/** The office's door to the town's pinned verifier, as the freshen calls it, under `pinsDir`. */
const verifyThroughPins = (town, pinsDir) => spawnSync(process.execPath, [join(OFFICE_ROOT, "src", "town-tool.mjs"), "run", "stamp-verify.mjs", "--clone", town, "--"], {
  encoding: "utf8", env: { ...process.env, TOWN_PINS_DIR: pinsDir }, maxBuffer: 1 << 26,
});
const said = (r) => `exit ${r.status}\n${r.stdout}${r.stderr}`;
const GREEN = /^✓ stamp-ledger verifies — (\d+) line\(s\)/m;

test("the town's verifier is green on the re-signed real ledger (the town clone at its pin), as the dev freshen runs it", { skip: SKIP, timeout: 600_000 }, async () => {
  // the stand-in: the pinned town as the box's dev clone stands after its stand-back
  const dir = tempDir("dev-ledger-resign-real-");
  const town = join(dir, "town-clone");
  standinClone("town", TOWN, town);
  const g = (...a) => execFileSync("git", ["-C", town, ...a], { encoding: "utf8", maxBuffer: 1 << 26 }).trim();
  g("remote", "set-url", "--push", "origin", DISABLED_PUSH_URL); // the dev clones' shape: nothing it commits can reach GitHub
  // the box's seed: prod-signed, its tools/stamp-pubkey.pem prod's public key. Forced, as the dev
  // rehearsal's stand-in does (test/helpers/dev-target.mjs): a tag the source carries is the box's, which moves
  g("tag", "-f", "sandbox/seed", "HEAD");
  const seed = g("rev-parse", "HEAD");
  const prodPub = readFileSync(join(town, "tools", "stamp-pubkey.pem"), "utf8"); // the freshen's --not-key: prod's clone's public key
  const ledgerLines = readFileSync(join(town, LEDGER), "utf8").split(/\r?\n/).filter((l) => l.startsWith("- ")).length;
  assert.ok(ledgerLines > 1000, `the stand-in holds the town's real ledger, not a fixture (${ledgerLines} lines)`);

  // 1. the seed's pins
  const seedPins = pinTown(town);

  // 2. the re-sign, under a fresh dev key, loading the seed's pinned engine (as the freshen's first pin serves it)
  const dev = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" });
  const had = Object.hasOwn(process.env, "TOWN_PINS_DIR"), was = process.env.TOWN_PINS_DIR;
  process.env.TOWN_PINS_DIR = seedPins;
  let r;
  try { r = await resignDevTown({ town, keyPem: dev, notKeyPem: prodPub }); }
  finally { if (had) process.env.TOWN_PINS_DIR = was; else delete process.env.TOWN_PINS_DIR; }
  assert.equal(r.status, "resigned", JSON.stringify(r));
  assert.equal(r.lines, ledgerLines);
  assert.equal(g("rev-parse", "HEAD~1"), seed, "one local commit on the seed");
  // the case this file exists for is live: the real ledger holds lines the town names by signature (stamp-verify's ruled welcomes among them)
  assert.ok(r.carried.length > 0, `the re-sign carried a ruled exception the town names by signature (${JSON.stringify(r.carried)})`);

  // 3. the re-signed town's pins, and the verifier through them: the freshen's last word
  const after = verifyThroughPins(town, pinTown(town));
  if (after.status !== 0) {
    // CONTROL, on a red only: the same door over the seed, as it stood before the re-sign, under the seed's pins
    g("checkout", "-q", "--detach", seed);
    const before = verifyThroughPins(town, seedPins);
    const whose = before.status === 0
      ? "the CONTROL is green: the pinned ledger verifies before the re-sign, so the red is the re-sign's (a ruled exception it does not carry?)"
      : "the CONTROL is red too: the pinned ledger does not verify even before the re-sign, so the red is the ledger's or the pin's, not the re-sign's";
    // LAW (deploy/postmark-dev-freshen.sh): "the town's verifier, the pinned copy, over the re-signed ledger. Red puts the clone back on the seed"
    assert.fail(`the town's verifier, the pinned copy, over the re-signed ledger, must be green: ${whose}\n-- after the re-sign: ${said(after)}\n-- the control: ${said(before)}`);
  }
  assert.equal(Number(GREEN.exec(after.stdout)?.[1]), ledgerLines, `and it verified every line under dev's key\n${said(after)}`);
});
