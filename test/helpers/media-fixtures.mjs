// media-fixtures.mjs — the invented town the media sweep's tests and the household's own delete's tests share
// (POS-737): a file ledger, a world with a history and the frames its replays show, a town, the public replays.
// Every picture here is invented; storage is a stub in every test that uses it.

import { after } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "./temp-dir.mjs";

process.env.R2_ACCOUNT_ID ??= "test-account";
process.env.R2_ACCESS_KEY_ID ??= "test-key";
process.env.R2_SECRET_ACCESS_KEY ??= "test-secret";
process.env.MEDIA_QUOTA_BYTES ??= String(10 * 1024 * 1024);

const { MEDIA_BASE, ensureMediaTable } = await import("../../src/media.mjs");
const DAY_MS = 86_400_000;

export const NOW = Date.UTC(2026, 10, 30);
export const sha = (c) => c.repeat(64);
export const url = (household, s, ext = "png", size = null) => `${MEDIA_BASE}/media/${household}/${s}${size ? `-${size}` : ""}.${ext}`;
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A file ledger holding `rows`. */
export function ledger(rows) {
  const db = new DatabaseSync(":memory:");
  ensureMediaTable(db);
  for (const r of rows)
    db.prepare("INSERT INTO media (household, sha, ext, bytes, by_handle, created, unreferenced_since) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(r.household, r.sha, r.ext ?? "png", r.bytes ?? 1000, r.by ?? "someone", r.created ?? NOW - 90 * DAY_MS, r.since ?? null);
  return db;
}
export const row = (db, household, s) => db.prepare("SELECT * FROM media WHERE household = ? AND sha = ?").get(household, s);

const gitIn = (dir) => (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const writeIn = (dir, fs) => { for (const [p, body] of Object.entries(fs)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), body); } };

/** A repo: `commits`, each a map of files written and committed in order on main (the first is `files`), then `branches` off main. */
export function repo(files, { branches = {}, then = [] } = {}) {
  const dir = tempDir("media-fixture-repo-");
  dirs.push(dir);
  const git = gitIn(dir);
  git("init", "-q", "-b", "main");
  writeIn(dir, files);
  git("add", "-A"); git("commit", "-q", "-m", "main");
  for (const step of then) {
    const fs = typeof step === "function" ? step(git("rev-parse", "HEAD")) : step;
    writeIn(dir, fs);
    git("add", "-A"); git("commit", "-q", "-m", "more");
  }
  for (const [name, fs] of Object.entries(branches)) {
    git("checkout", "-q", "-b", name); writeIn(dir, fs); git("add", "-A"); git("commit", "-q", "-m", name); git("checkout", "-q", "main");
  }
  return dir;
}

/** A saved crossing as the box writes it: its log (one line per event) and the meta that counts them. */
export const crossing = (n, events, meta = {}) => ({
  [`STATE/log/${n}.jsonl`]: events.map((e) => JSON.stringify(e)).join("\n") + (events.length ? "\n" : ""),
  [`STATE/log/${n}.meta.json`]: JSON.stringify({ complete: true, event_count: events.length, ...meta }, null, 2),
});

// THE TOWN. HUNG_MARK hangs on a published mark, HUNG_DRAFT only on a draft branch, HUNG_FACE on a profile.
// HISTORY: OLD is named only in the world's log (STATE/log), FRAMED only in the World as a past crossing was read
// (the frame a replay shows: WORLD/world-state.json at that crossing's as_of_world, since replaced), REPLAYED (by a
// small copy's URL) and ESCAPED (a JSON-escaped URL) only in a public replay. LOOSE and GONE are named nowhere.
export const HUNG_MARK = url("alta", sha("a")), HUNG_DRAFT = url("bree", sha("b")), HUNG_FACE = url("cole", sha("c"));
export const OLD = url("dane", sha("d")), LOOSE = url("eve", sha("e"), "jpg"), GONE = url("fay", sha("f"));
export const REPLAYED = url("gil", sha("1")), ESCAPED = url("ida", sha("2")), FRAMED = url("hal", sha("3"));
export const world = () => repo({
  // the frame: the World as crossing 157 was read, when hal's mark still carried its old picture
  "WORLD/marks/alta/mooring/mark.md": `---\nimage: ${HUNG_MARK}\n---\nA mooring.`,
  "WORLD/world-state.json": JSON.stringify({ marks: [{ id: "alta/mooring", image: HUNG_MARK }, { id: "hal/lamp", image: FRAMED }] }, null, 2),
}, {
  then: [(frame) => ({
    // main: hal's lamp has a new picture since, and crossing 157 is saved, read at the frame above
    "WORLD/world-state.json": JSON.stringify({ marks: [{ id: "alta/mooring", image: HUNG_MARK }, { id: "hal/lamp" }] }, null, 2),
    ...crossing(157, [{ type: "emission", actor: "dane", payload: { text: `look: ${OLD}` } }, { type: "departure", actor: "dane" }], { as_of_world: frame }),
  })],
  branches: { "draft/bree": { "WORLD/marks/bree/shed/mark.md": `---\nimage: ${HUNG_DRAFT}\n---\n` } },
});
export const town = () => repo({ "WHITE_PAGES/cole/PROFILE.md": `---\navatar_url: ${url("cole", sha("c"), "png", 96)}\n---\n` });

/** The site's served world-engine/replay directory: its index, `<crossing>.json`, and a file that is no replay. */
export const replayFiles = () => ({
  "index.json": JSON.stringify({ generated: "2026-11-30", crossings: [{ n: 157 }, { n: 158 }] }),
  "157.json": JSON.stringify({ crossing: 157, voices: [{ said: `look: ${url("gil", sha("1"), "png", 256)}` }] }),
  "158.json": JSON.stringify({ crossing: 158, voices: [{ said: `look: ${ESCAPED}` }] }).replaceAll("/", "\\/"),
  "README.txt": `not a replay, so not read: ${GONE}`,
});
export const replays = (files = replayFiles()) => {
  const dir = tempDir("media-fixture-replays-");
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
};

/** Every source the sweep reads but the store's, over this town. */
export const sources = (over = {}) => ({ worldClone: world(), townClone: town(), replayDir: replays(), storeSources: [], ...over });
export const LEDGER = () => ledger([
  { household: "alta", sha: sha("a") }, { household: "bree", sha: sha("b") }, { household: "cole", sha: sha("c") },
  { household: "dane", sha: sha("d") }, { household: "eve", sha: sha("e"), ext: "jpg", bytes: 5000 },
  { household: "fay", sha: sha("f"), bytes: 2000 }, { household: "gil", sha: sha("1") }, { household: "ida", sha: sha("2") },
  { household: "hal", sha: sha("3") },
]);
export const stubDel = () => { const keys = []; return { keys, del: async (k) => { keys.push(k); } }; };
/** The history's files, each with the source that holds it: every one of them kept. */
export const HISTORY = [["dane", OLD, "world-history", "d"], ["hal", FRAMED, "replay-frames", "3"], ["gil", REPLAYED, "replays", "1"], ["ida", ESCAPED, "replays", "2"]];

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
export const KEY = (household, handle) => ({ household, handles: new Set([handle]) });
export const put = async () => {};
export const trackDir = (d) => { dirs.push(d); return d; };
