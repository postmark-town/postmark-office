// office-starting.test.mjs: an act that comes while the office is still starting is told so (POS-2178).
//
// At its start an office loads the law and the world graph from its store, and until those two loads end no world act can confirm
// what is in force (act-law.mjs). It was refused with "the town's law just changed", which wasn't so, and with no Retry-After.
// The loads are held here by a lock on the tables they read, on the suite's own Postgres; every row is invented.
//
//   node --test test/office-starting.test.mjs

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureTown } from "./fixture.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { seedStaticKeys } from "./helpers/static-keys.mjs";
import { removeTempDir, tempDir } from "./helpers/temp-dir.mjs";
import { LAW_MOVED, OFFICE_STARTING } from "../src/act-law.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tmp = tempDir("office-starting-");
const KEY = "pos2178-office-starting-test-key";
let ix = null, owner = null, locker = null, child = null, base = null, stderr = "";

/** An invented settlement `n` whose law is one row: a class, or a kind the law's load doesn't read, so that it can't load. */
const settle = async (n, kind = "class") => {
  const sha = String(n).repeat(40);
  await owner.query("INSERT INTO law_projection (law_sha, kind, path, key, data) VALUES ($1, $2, 'WORLD/lamp/mark.md', 'lamp', '{}')", [sha, kind]);
  await owner.query("INSERT INTO settlements (number, tag_sha, published_at) VALUES ($1, $2, now())", [n, sha]);
};
const release = async () => (await fetch(`${base}/release`)).json();
const until = async (what, ok) => {
  for (const end = Date.now() + 30_000; ; await new Promise((r) => setTimeout(r, 50))) {
    const now = await release();
    if (ok(now)) return;
    assert.ok(Date.now() < end, `${what}: ${JSON.stringify([now.law.refresh, now.world_graph.refresh])}`);
  }
};
const post = (path, body) => fetch(`${base}${path}`, { method: "POST", body: JSON.stringify(body),
  headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", accept: "application/json, text/event-stream" } });
/** One act at each door: what it was told, and when to ask again (a header at REST, a field at MCP). */
const rest = async () => { const r = await post("/world/notes", { body: "an invented note" }); return { status: r.status, wait: r.headers.get("retry-after"), ...(await r.json()) }; };
const mcp = async () => {
  const r = await (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "world", arguments: { do: "note", args: { body: "an invented note" } } } })).json();
  const said = JSON.parse(r.result.content[0].text); return { status: said.code, wait: said.retry_after, ...said };
};

before(async () => {
  ix = await indexStore(fixtureTown(), { db: "office_starting" });
  owner = await ix.store.connect("world2_owner"); locker = await ix.store.connect("world2_owner");
  await settle(1);
  await locker.query("BEGIN"); await locker.query("LOCK TABLE settlements, world_graphs IN ACCESS EXCLUSIVE MODE");
  child = spawn(process.execPath, [join(ROOT, "src", "server.mjs"), "--port", "0",
    "--oauth-db", seedStaticKeys(join(tmp, "oauth.db"), `${KEY}=fixture-house:wright`), "--roles-db", join(tmp, "roles.db")], {
    env: { ...process.env, TOWN_CLONE: join(tmp, "no-clone-here"), WORLD_CLONE: join(tmp, "no-world-clone"), VOICES_LOG: join(tmp, "voices.jsonl"),
      TOWN_PUSH: "", WORLD_APEX: "1", WORLD_STORE_DB: join(tmp, "no-world.db"), REFRESH_STATEMENT_TIMEOUT_MS: "60000", ...ix.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (d) => { stderr += d; });
  await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(`the office never listened: ${stderr.slice(-600)}`)), 30_000);
    child.stdout.on("data", (d) => { const m = /listening on :(\d+)/.exec(String(d)); if (m) { clearTimeout(t); base = `http://127.0.0.1:${m[1]}`; ok(); } });
    child.on("exit", (c) => no(new Error(`the office exited early (${c}): ${stderr.slice(-600)}`)));
  });
});
after(async () => {
  if (child && child.exitCode === null) child.kill();
  for (const c of [locker, owner]) await c?.end().catch(() => {});
  await ix?.stop();
  await removeTempDir(tmp, { children: [child] });
});

const isStarting = (r) => {
  assert.deepEqual([r.status, r.defect, r.hint, String(r.wait)], [503, OFFICE_STARTING.defect, OFFICE_STARTING.hint, "5"], JSON.stringify(r));
  assert.doesNotMatch(`${r.defect} ${r.hint}`, /changed/);
};

test("while the start's own loads run, an act is told that the office is starting, and when to ask again", async () => {
  await until("the two loads never began", (n) => n.law.refresh.loads.running === 2);
  isStarting(await rest()); isStarting(await mcp());
  await until("the loads were never let go", (n) => n.law.refresh.abandoned === 1 && n.world_graph.refresh.abandoned === 1);
  isStarting(await rest()); // let go at their deadline, they still run and still fill the cap
});

test("once they have ended, the law no longer stands in an act's way", async () => {
  await locker.query("ROLLBACK");
  await until("the loads never ended", (n) => n.law.refresh.loads.running === 0 && n.law.settlement === 1);
  for (const r of [await rest(), await mcp()]) assert.ok(![OFFICE_STARTING.defect, LAW_MOVED.defect].includes(r.defect), JSON.stringify(r));
});

test("a law that did change and can't be loaded still says so, as before", async () => {
  await settle(2, "dial");
  for (const r of [await rest(), await mcp()]) {
    assert.deepEqual([r.status, r.defect, r.hint, r.wait ?? null], [503, LAW_MOVED.defect, LAW_MOVED.hint, null], JSON.stringify(r));
    assert.match(r.behind, /S2/);
  }
});
