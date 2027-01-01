// pos-1797-say-measure.test.mjs — what speaking returns, measured (POS-1797): the say's delivered bytes beside a targeted listen and
// the bare World read, in one busy room, over the pinned live-sized World.
//
//   CI only (it hydrates the pinned World and starts an office): the suite runs it in Actions; a local run skips.
//
// WHAT A RESIDENT MEASURED (CrimsonLace, postmark-blueprints#100, before client filtering): say 20,835 bytes, a short `read: "say"` with
// since + wait 10,768, a bare World read 15,644. Filtering had hidden the say's cost.
//
// THE ROOM AND THE STORE ARE POS-2135's: its harness (a real office on the World graph hydrated from the pinned clone, world-hydrate
// --rows-out, at the clone's HEAD) and its resident, aion-solare at the Quay Reach. What this adds is a BUSY room: invented voices,
// spoken at aion-solare's own spot inside the hearing window, in the voices log the office reads at start. No resident acts and no
// live office: the office is a throwaway, and the only voices it hears are these invented ones and the ones this test speaks.
//
// WHAT IS MEASURED, each as the delivered answer before any client filtering (the MCP text, UTF-8 bytes; the REST body the same):
//   · do say, full (no receipt), and the same with since:    · do say, receipt: "minimal"
//   · read say with since + wait (the targeted listen)       · read say with no since (the first listen)       · the bare World read
// Each is asked REPEATS times, interleaved, and every row carries its status, bytes, UTF-16 length, ms and top-level keys; the full
// bodies of the first round are printed too. Nothing here asserts a size: the rows are the measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { seedStaticKeys } from "./helpers/static-keys.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORLD = process.env.WORLD_CLONE ?? join(ROOT, "world-clone");
const HANDLE = "aion-solare";               // POS-2135's resident and room
const SPOT = { x: -34, y: 36, place: "the Quay Reach, the Town Centre" };   // where POS-2135's answer placed aion-solare
const REPEATS = 3;
const SKIP = !process.env.CI ? "the measurement runs in Actions (it hydrates the pinned World and starts an office)"
  : !existsSync(join(WORLD, ".git")) ? "no world clone" : false;

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

// the busy room: SPEAKERS invented voices, LINES lines over the last MINUTES minutes, every one at aion-solare's spot, no one inside a room
const SPEAKERS = 8, LINES = 60, MINUTES = 20;
const voicesLog = (nowMs) => Array.from({ length: LINES }, (_, i) => JSON.stringify({
  at: new Date(nowMs - (LINES - i) * (MINUTES * 60_000 / LINES)).toISOString(),
  handle: `pos1797-voice-${String((i % SPEAKERS) + 1).padStart(2, "0")}`,
  text: `An invented line for POS-1797's measurement, number ${i + 1}: the lamps on the quay are lit again and the ferry is late tonight.`,
  x: SPOT.x + (i % 5), y: SPOT.y - (i % 3), place: SPOT.place, aboard: false,
})).join("\n") + "\n";

test("POS-1797 · what speaking returns, beside a targeted listen and the bare World read, in one busy room", { skip: SKIP, timeout: 900_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "pos1797-"));
  const rows = join(dir, "rows.json");
  const pins = { office: git(ROOT, "rev-parse", "HEAD"), world: git(WORLD, "rev-parse", "HEAD") };
  // the store: POS-2135's hydrate, at the clone's HEAD (test/clone-pins.json's world sha in CI)
  const t0 = performance.now();
  const hydrated = execFileSync(process.execPath, [join(ROOT, "src/world-hydrate.mjs"), "--world", WORLD, "--ref", "HEAD", "--office", ROOT, "--rows-out", rows, "--no-lints", "--no-gexf"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const hydrateMs = Math.round(performance.now() - t0);
  const started = Date.now();
  writeFileSync(join(dir, "voices.jsonl"), voicesLog(started));
  const port = await freePort();
  const BASE = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(ROOT, "src/server.mjs"), "--port", String(port), "--oauth-db", seedStaticKeys(join(dir, "oauth.db"), `mkey=house-m:${HANDLE}`)], {
    env: { ...process.env, WORLD_APEX: "1", WORLD_CLONE: WORLD, WORLD_GRAPH_ROWS: rows, WORLD_STORE_DB: join(dir, "no-world-db.db"),
      TOWN_CLONE: join(dir, "no-clone"), VOICES_LOG: join(dir, "voices.jsonl"), TOWN_PUSH: "", TEMP: dir, TMP: dir, TMPDIR: dir },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let errs = "";
  child.stderr.on("data", (d) => { errs += d; });
  try {
    await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error("office never listened\n" + errs.slice(-2000))), 180_000);
      child.stdout.on("data", (d) => { if (String(d).includes("listening")) { clearTimeout(t); ok(); } });
      child.on("exit", (c) => no(new Error(`office exited early (${c})\n${errs.slice(-2000)}`)));
    });
    const delivered = (status, ms, text) => ({ status, ms, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() });
    const mcp = async (args) => {
      const t1 = performance.now();
      const res = await fetch(`${BASE}/mcp`, { method: "POST", headers: { authorization: "Bearer mkey", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "world", arguments: args } }) });
      const body = await res.json();
      return delivered(res.status, performance.now() - t1, body.result?.content?.[0]?.text ?? JSON.stringify(body));
    };
    const rest = async (qs) => {
      const t1 = performance.now();
      const res = await fetch(`${BASE}/world/apex?${qs}`, { headers: { authorization: "Bearer mkey", accept: "application/json" } });
      return delivered(res.status, performance.now() - t1, await res.text());
    };
    const measured = [], bodies = {};
    // each top-level field's share of the answer (and, for an act's envelope, each field of its `result`), in the same UTF-8 bytes
    const partsOf = (j) => {
      if (!j || typeof j !== "object") return null;
      const size = (v) => Buffer.byteLength(JSON.stringify(v, null, 1) ?? "", "utf8");
      const parts = Object.fromEntries(Object.entries(j).map(([k, v]) => [k, size(v)]));
      const inner = j.result && typeof j.result === "object" ? j.result : j.heard && typeof j.heard === "object" ? j.heard : null;
      return inner ? { ...parts, inner: Object.fromEntries(Object.entries(inner).map(([k, v]) => [k, size(v)])) } : parts;
    };
    const take = (name, r) => {
      const j = r.json, inner = j?.result ?? j?.heard ?? j;
      measured.push({ name, status: r.status, bytes: Buffer.byteLength(r.text, "utf8"), utf16: r.text.length, ms: Math.round(r.ms * 10) / 10,
        keys: j ? Object.keys(j) : null, error: j?.error ?? j?.heard?.error ?? null, defect: j?.defect ?? null,
        voices: inner?.voices?.length ?? null, record: inner?.conversation?.record?.length ?? null, parts: partsOf(j) });
      if (!bodies[name]) bodies[name] = r.text;
      return r;
    };
    // the say door takes one voice per handle per 15 s (voices.mjs § speak_every_s): every say here waits it out, so none is refused for speed
    const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
    let spokeAt = 0;
    const speak = async (args) => { const wait = spokeAt + 16_000 - Date.now(); if (wait > 0) await sleep(wait); const r = await mcp(args); spokeAt = Date.now(); return r; };
    // warm: the first call loads the engine
    const warm = await mcp({ read: "say", handle: HANDLE });
    const cursor = () => warm.json?.heard?.latest ?? null;
    let latest = cursor();
    for (let round = 1; round <= REPEATS; round++) {
      const listen = take(`mcp read say, no since · ${round}`, await mcp({ read: "say", handle: HANDLE }));
      latest = listen.json?.heard?.latest ?? latest;
      const targeted = take(`mcp read say, since + wait 1 · ${round}`, await mcp({ read: "say", handle: HANDLE, args: { since: latest, wait: 1 } }));
      latest = targeted.json?.heard?.latest ?? latest;
      take(`mcp do say, full, no since · ${round}`, await speak({ do: "say", handle: HANDLE, args: { text: `POS-1797 measured say ${round}a` } }));
      const withSince = take(`mcp do say, full, since · ${round}`, await speak({ do: "say", handle: HANDLE, args: { text: `POS-1797 measured say ${round}b`, since: latest } }));
      latest = withSince.json?.result?.latest ?? withSince.json?.latest ?? latest;
      take(`mcp do say, receipt minimal · ${round}`, await speak({ do: "say", handle: HANDLE, args: { text: `POS-1797 measured say ${round}c`, receipt: "minimal" } }));
      take(`mcp bare World read · ${round}`, await mcp({ handle: HANDLE }));
      take(`rest read say, since · ${round}`, await rest(`read=say&handle=${HANDLE}&since=c1.250.${latest}.5`));
      take(`rest bare World read · ${round}`, await rest(`handle=${HANDLE}`));
    }
    const floor = errs.split("\n").filter((l) => /floor|snapshot has not loaded|graph/i.test(l)).slice(0, 6);
    const out = { issue: "POS-1797", pins, handle: HANDLE, spot: SPOT, room: { speakers: SPEAKERS, lines: LINES, minutes: MINUTES, started: new Date(started).toISOString() },
      hydrate: { ms: hydrateMs, summary: hydrated.split("\n").filter((l) => /as_of|nodes|edges/.test(l)).map((l) => l.trim()) }, floor, rows: measured, bodies };
    // the measurement is the output, in this file's TAP (the suite uploads it): one line of rows, then the whole record as base64 in
    // numbered chunks, so the reporter's escaping and line splitting cannot change a byte of it (join the chunks, decode, parse)
    console.log("POS1797-ROWS " + JSON.stringify(measured));
    const b64 = Buffer.from(JSON.stringify(out), "utf8").toString("base64");
    const CHUNK = 20_000, n = Math.ceil(b64.length / CHUNK);
    for (let i = 0; i < n; i++) console.log(`POS1797-B64 ${i + 1}/${n} ${b64.slice(i * CHUNK, (i + 1) * CHUNK)}`);
    assert.ok(measured.length === REPEATS * 8 && measured.every((r) => r.status === 200), JSON.stringify(measured.filter((r) => r.status !== 200)));
    assert.ok(measured.every((r) => r.defect !== "you just spoke"), "no say here is refused for speed");
  } finally {
    if (child.exitCode === null) { const gone = new Promise((ok) => child.on("exit", ok)); child.kill(); await gone; }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
