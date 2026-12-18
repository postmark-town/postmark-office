// world-pins-env.mjs — THE SUITE'S WORLD CLONE GETS PINS OF ITS OWN (POS-1078).
//
// Loaded with --import beside sparse-guard.mjs and town-pins-env.mjs (package.json's
// test script, NODE_OPTIONS on suite.yml's shard step), so every suite process and
// every child it spawns sees it.
//
// The office runs only the World code it pinned next to the store (src/world-tool.mjs:
// marks-fold.mjs, consent.mjs and their closure), and its pins are read at the World
// commit the office ships with. The suite's World clone sits at test/clone-pins.json's
// sha, which moves on its own schedule. So here, before any test loads office code,
// the same pin writer (tools/world-pins.mjs § collectWorld) reads the pinned modules
// from the suite clone's HEAD, writes them under the OS temp folder keyed by that sha
// (once; later processes reuse it), and names that folder in WORLD_PINS_DIR. A
// fixture that copies the clone's tools/ is then byte-equal to these pins, and a
// fixture that changes one is a mismatch, as on the box.
//
// The office's own pins (src/world-pins/) are held to their World commit by
// test/world-tool.test.mjs, not through here.
//
// No World clone: nothing is set, and the office's own pins stand.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLONE = join(ROOT, "world-clone");

// Only an UNSET name is filled: a fixture that sets WORLD_PINS_DIR="" means "the
// pins beside the office under test", and this helper rides NODE_OPTIONS into
// that fixture's children too.
if (process.env.WORLD_PINS_DIR === undefined && existsSync(join(CLONE, ".git"))) {
  try {
    const git = (args) => execFileSync("git", ["-C", CLONE, ...args], { maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
    const head = git(["rev-parse", "HEAD"]).toString().trim();
    const dir = join(tmpdir(), "office-world-pins", head);
    const { checkWorldPins, collectWorld, worldManifest } = await import("../../tools/world-pins.mjs");
    // A cached folder is reused only when its bytes are the World's at that commit
    // (a shared temp folder can hold anyone's folder of that name).
    const holds = () => {
      try {
        const pins = JSON.parse(readFileSync(join(dir, "PINS.json"), "utf8"));
        const worldBlob = (c, p) => { try { return git(["rev-parse", `${c}:${p}`]).toString().trim(); } catch { return null; } };
        return pins.world_commit === head && checkWorldPins(dir, { worldBlob }).length === 0;
      } catch { return false; }
    };
    if (!holds()) {
      rmSync(dir, { recursive: true, force: true });
      const files = collectWorld((p) => git(["show", `${head}:${p}`]));
      const tmp = `${dir}.${process.pid}`;
      rmSync(tmp, { recursive: true, force: true });
      for (const [p, { bytes }] of files) {
        mkdirSync(dirname(join(tmp, p)), { recursive: true });
        writeFileSync(join(tmp, p), bytes);
      }
      writeFileSync(join(tmp, "PINS.json"), JSON.stringify(worldManifest(files, { worldCommit: head, readAt: new Date().toISOString() }), null, 2));
      mkdirSync(dirname(dir), { recursive: true });
      // Another process may have won the race: theirs is the same bytes.
      try { renameSync(tmp, dir); } catch { rmSync(tmp, { recursive: true, force: true }); }
    }
    process.env.WORLD_PINS_DIR = dir;
  } catch (e) {
    process.stderr.write(`world-pins-env: could not pin the suite's World clone (${e.message}); office code that reaches marks-fold or consent will refuse\n`);
  }
}
