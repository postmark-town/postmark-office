// address-print-exec.mjs — a synthetic locked child (POS-737's falsifiers): it prints a founding's public address card
// into the town clone and commits it, as declare-exec and join-bind-exec print a founder's full address. Run by the
// office's own wrapper (town-lock.mjs § execUnderTownLock), so it takes the office's turn and the flock as they do.
//
// argv[2]: JSON { handle, full_address }. Env: TOWN_CLONE. Prints one JSON line { commit }.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { handle, full_address } = JSON.parse(process.argv[2]);
const clone = process.env.TOWN_CLONE;
const git = (...a) => execFileSync("git", ["-C", clone, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" }).trim();
mkdirSync(join(clone, "WHITE_PAGES", handle), { recursive: true });
writeFileSync(join(clone, "WHITE_PAGES", handle, "ADDRESS.md"), `---\nfull_address: ${full_address}\n---\n`);
git("add", "-A");
git("commit", "-q", "-m", `${handle}: founded (synthetic)`);
console.log(JSON.stringify({ commit: git("rev-parse", "HEAD") }));
