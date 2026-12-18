// site-refresh-world-package.test.mjs: where the site refresh installs the world package from (CORE-205).
//
// THE INSTANCE. UAT's site showed UAT's residents, letters and live town, but its settled map and mark pages were
// prod's: site-refresh.sh installed the world package with `npm install postmark-world@github:postmark-town/
// postmark-world#<sha>`, and npm fetches that shorthand as a codeload tarball, so no git setting redirects it
// (CORE-165, 2026-11-28: a UAT-only settlement 404'd). WORLD_PACKAGE is the npm spec the install and the re-lock use;
// prod's default is the old GitHub shorthand, byte for byte.
//
// The shipped lines are run verbatim under bash, against a local bare world repo, with real npm and git (offline):
// the install line, the re-lock call, and world_sha_of(), the reader the verify and the stamp's key use.
//
//   node --test test/site-refresh-world-package.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, chmodSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { tempDir } from "./helpers/temp-dir.mjs";

const DEPLOY = fileURLToPath(new URL("../deploy/", import.meta.url));
const SCRIPT = readFileSync(join(DEPLOY, "site-refresh.sh"), "utf8").replace(/\r\n/g, "\n");
const HAS_BASH = spawnSync("bash", ["--version"], { encoding: "utf8" }).status === 0;
const HAS_NPM = spawnSync("npm", ["--version"], { encoding: "utf8", shell: process.platform === "win32" }).status === 0;
const bashTest = (name, ...rest) => {
  const fn = rest.pop(), opts = rest[0] ?? {};
  return test(name, { skip: HAS_BASH ? opts.skip ?? false : "needs bash on PATH (CI's Linux has it)" }, fn);
};

// ── the shipped lines ──────────────────────────────────────────────────────────────────────────────────────────
function line(re, what) {
  const l = SCRIPT.split("\n").find((x) => re.test(x));
  assert.ok(l, `deploy/site-refresh.sh no longer has ${what}`);
  return l;
}
const ASSIGN = () => line(/^WORLD_PACKAGE="\$\{WORLD_PACKAGE:-[^}]*\}"$/, "the WORLD_PACKAGE default");
// `( cd "$BUILD" && npm install … "postmark-world@…#$want" ) \` — the subshell, without its continuation
const INSTALL = () => line(/^\s*\( cd "\$BUILD" && npm install [^\n]*"postmark-world@/, "the world install").trim().replace(/\s*\\$/, "");
// `node "$SELF_DIR/site-refresh-relock.mjs" --tree … ; then`: the call, as the `if` runs it
const RELOCK = () => {
  const l = line(/node "\$SELF_DIR\/site-refresh-relock\.mjs"/, "the re-lock call");
  const m = /(node "\$SELF_DIR\/site-refresh-relock\.mjs"[^;]*);\s*then/.exec(l);
  assert.ok(m, "the re-lock call is no longer `node … ; then`");
  return m[1];
};
const WORLD_SHA_OF = () => {
  const m = SCRIPT.match(/^world_sha_of\(\) \{[^\n]*\n[\s\S]*?\n\}\n/m);
  assert.ok(m, "deploy/site-refresh.sh no longer defines world_sha_of()");
  return m[0];
};

function bash(body, env = {}) {
  const r = spawnSync("bash", ["-c", `set -Eeuo pipefail\n${body}`], { encoding: "utf8", env: { ...process.env, ...env } });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// ── prod: the default is GitHub's shorthand, the same argument the old line passed ─────────────────────────────
bashTest("prod's default: with no WORLD_PACKAGE the install asks npm for github:postmark-town/postmark-world#<sha>, as before", () => {
  const dir = tempDir("sr-worldpkg-shim-");
  const bin = join(dir, "bin"); mkdirSync(bin);
  writeFileSync(join(bin, "npm"), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > ${q(join(dir, "argv"))}\n`); chmodSync(join(bin, "npm"), 0o755);
  const want = "a".repeat(40);
  for (const [env, spec] of [
    [{}, `postmark-world@github:postmark-town/postmark-world#${want}`],
    [{ WORLD_PACKAGE: "git+file:///srv/uat-stubs/postmark-world.git" }, `postmark-world@git+file:///srv/uat-stubs/postmark-world.git#${want}`],
  ]) {
    const r = bash(`unset WORLD_PACKAGE\n${env.WORLD_PACKAGE ? `WORLD_PACKAGE=${q(env.WORLD_PACKAGE)}\n` : ""}${ASSIGN()}\nBUILD=${q(dir)}; want=${want}\n${INSTALL()}`,
      { PATH: `${bin}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.out);
    const argv = readFileSync(join(dir, "argv"), "utf8").trim().split("\n");
    assert.equal(argv.at(-1), spec, `WORLD_PACKAGE=${env.WORLD_PACKAGE ?? "(unset)"}`);
    assert.deepEqual(argv.slice(0, -1), ["install", "--no-audit", "--no-fund", "--silent"]);
  }
});

bashTest("the re-lock call hands relock.mjs WORLD_PACKAGE, and relock.mjs's own default is prod's", () => {
  assert.match(RELOCK(), /--spec "\$WORLD_PACKAGE"/);
  const relock = readFileSync(join(DEPLOY, "site-refresh-relock.mjs"), "utf8");
  assert.match(relock, /opt\("spec"\) \?\? "github:postmark-town\/postmark-world"/);
});

// ── a world only this box has installs, re-locks and reads back, from the repo WORLD_PACKAGE names ─────────────
bashTest("EXECUTED: a settlement only the box's own world repo has installs from WORLD_PACKAGE, re-locks without an install, and world_sha_of reads it from both lockfiles", { skip: HAS_NPM ? false : "needs npm" }, () => {
  const dir = tempDir("sr-worldpkg-");
  // the box's own world repo: two commits GitHub has never seen
  const src = join(dir, "src"), bare = join(dir, "postmark-world.git");
  const git = (cwd, ...a) => { const r = spawnSync("git", a, { cwd, encoding: "utf8" }); assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`); return r.stdout.trim(); };
  mkdirSync(src);
  git(src, "init", "-q", "-b", "main");
  git(src, "config", "user.email", "t@example.invalid"); git(src, "config", "user.name", "t");
  writeFileSync(join(src, "package.json"), JSON.stringify({ name: "postmark-world", version: "0.1.0" }, null, 2));
  writeFileSync(join(src, "MARK"), "S1\n"); git(src, "add", "."); git(src, "commit", "-q", "-m", "S1");
  const s1 = git(src, "rev-parse", "HEAD");
  writeFileSync(join(src, "MARK"), "S2\n"); git(src, "commit", "-q", "-am", "S2");
  const s2 = git(src, "rev-parse", "HEAD");
  git(dir, "clone", "-q", "--bare", src, bare);
  const WP = `git+${pathToFileURL(bare).href}`;

  // the build tree, at its floor: S1, installed from the same repo
  const build = join(dir, "build"); mkdirSync(build);
  writeFileSync(join(build, "package.json"), JSON.stringify({ name: "t", version: "0.0.0", dependencies: {} }, null, 2));
  const cache = join(dir, "npm-cache");
  const env = { WORLD_PACKAGE: WP, npm_config_cache: cache, npm_config_offline: "false", npm_config_update_notifier: "false" };
  const pre = `${ASSIGN()}\nBUILD=${q(build)}\nSELF_DIR=${q(DEPLOY.replace(/[\\/]$/, ""))}\n${WORLD_SHA_OF()}\n`;
  let r = bash(`${pre}want=${s1}\n${INSTALL()}`, env);
  assert.equal(r.status, 0, r.out);
  copyFileSync(join(build, "package.json"), join(dir, "floor-package.json"));
  copyFileSync(join(build, "package-lock.json"), join(dir, "floor-package-lock.json"));

  // the advance: S2, which only this repo has
  r = bash(`${pre}want=${s2}\n${INSTALL()}\nprintf 'locked=%s have=%s\\n' "$(world_sha_of "$BUILD/package-lock.json")" "$(world_sha_of "$BUILD/node_modules/.package-lock.json")"`, env);
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, new RegExp(`locked=${s2} have=${s2}`), "both lockfiles name the settlement the build decided on");
  assert.equal(JSON.parse(readFileSync(join(build, "package.json"), "utf8")).dependencies["postmark-world"], `${WP}#${s2}`);
  assert.equal(readFileSync(join(build, "node_modules", "postmark-world", "MARK"), "utf8").replace(/\r\n/g, "\n"), "S2\n", "and node_modules carries its files");

  // the next tick: the tag checkout puts the floor's two files back; node_modules still carries S2, so the re-lock
  // writes the lines from npm's installed record, naming the same repo, with no install
  copyFileSync(join(dir, "floor-package.json"), join(build, "package.json"));
  copyFileSync(join(dir, "floor-package-lock.json"), join(build, "package-lock.json"));
  r = bash(`${pre}want=${s2}\n${RELOCK()}\nprintf 'locked=%s\\n' "$(world_sha_of "$BUILD/package-lock.json")"`, env);
  assert.equal(r.status, 0, r.out);
  assert.match(r.stdout, new RegExp(`locked=${s2}`));
  const pkg = JSON.parse(readFileSync(join(build, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(build, "package-lock.json"), "utf8"));
  assert.equal(pkg.dependencies["postmark-world"], `${WP}#${s2}`, "package.json names the box's own repo, not GitHub");
  assert.equal(lock.packages[""].dependencies["postmark-world"], `${WP}#${s2}`);
  assert.equal(lock.packages["node_modules/postmark-world"].resolved, `${WP}#${s2}`);
});

test("relock.mjs refuses a --spec that carries its own #sha", () => {
  const r = spawnSync(process.execPath, [join(DEPLOY, "site-refresh-relock.mjs"), "--tree", ".", "--sha", "b".repeat(40), "--spec", `github:postmark-town/postmark-world#${"c".repeat(40)}`], { encoding: "utf8" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /refused: usage/);
});
