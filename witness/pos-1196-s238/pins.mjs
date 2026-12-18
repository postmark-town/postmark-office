// Writes the office's World-pin folder for the scratch World checkout's main (S238), exactly as
// test/helpers/world-pins-env.mjs does for the suite's clone, into the lane's scratch. node pins.mjs <outDir>
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
const [dir] = process.argv.slice(2);
if (existsSync(dir)) throw new Error(`${dir} exists already`);
const W = "G:/temp/p1196/w238";
const git = (args) => execFileSync("git", ["-C", W, ...args], { maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
const head = git(["rev-parse", "refs/heads/main"]).toString().trim();
const { collectWorld, worldManifest } = await import("file:///G:/temp/p1196/office/tools/world-pins.mjs");
const files = collectWorld((p) => git(["show", `${head}:${p}`]));
for (const [p, { bytes }] of files) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), bytes); }
writeFileSync(join(dir, "PINS.json"), JSON.stringify(worldManifest(files, { worldCommit: head, readAt: new Date().toISOString() }), null, 2));
console.log(`pins for ${head}: ${files.size ?? files.length} files -> ${dir}`);
