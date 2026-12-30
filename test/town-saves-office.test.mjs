// town-saves-office.test.mjs — GitHub is held while one household saves its profile, and another resident's say and read are still
// answered (POS-2091's own "done when", on a real office).
//
// The office is the one test/pos-1219-act-look-workers.test.mjs boots for a say that lands. Its town's GitHub holds the save's push
// (helpers/held-town.mjs), and the test lets go only after the say and the read have been answered: on the office's own thread they
// would wait for the save, and the save for the test.

import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureTown } from "./fixture.mjs";
import { heldTown } from "./helpers/held-town.mjs";
import { indexStore } from "./helpers/office-under-test.mjs";
import { seedStaticKeys } from "./helpers/static-keys.mjs";
import { bootOnFreePort } from "./spawn-office.mjs";
import { openDynamic } from "../src/dynamic-store.mjs";
import { openOauthDb } from "../src/oauth.mjs";
import { WORLD_CLONE } from "../src/world-store.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = !existsSync(join(WORLD_CLONE, "WORLD", "walk-ledger.md")) && `needs the world clone at ${WORLD_CLONE}`;

test("while GitHub holds one household's profile, another resident's say and read are answered, and then the save lands", { skip: SKIP }, async () => {
  const t = heldTown({ engine: true });
  const IX = await indexStore(fixtureTown());
  let office = null;
  try {
    openDynamic(join(t.dir, "dynamic.db")).close();
    openOauthDb(join(t.dir, "oauth.db")).close();
    seedStaticKeys(join(t.dir, "oauth.db"), "speaks=keemin:wright;saves=sill:limen");
    const rows = join(t.dir, "world-rows.json");
    execFileSync(process.execPath, [join(ROOT, "src", "world-hydrate.mjs"), "--world", WORLD_CLONE, "--no-db", "--rows-out", rows, "--no-gexf", "--no-lints"], { stdio: "ignore" });
    const { child, port } = await bootOnFreePort((port) => spawn(process.execPath, [
      join(ROOT, "src", "server.mjs"), "--port", String(port), "--oauth-db", join(t.dir, "oauth.db"), "--roles-db", join(t.dir, "roles.db"),
    ], {
      env: { ...process.env, ...IX.env, OFFICE_READ_WORKERS: "0", WORLD_APEX: "1", WORLD_POSITIONS: "1", WORLD_MOVEMENT_V2: "1", WORLD_PRESENCE: "1",
        WORLD_GRAPH_ROWS: rows, WORLD_STORE_DB: join(t.dir, "no-world-db-here.db"), WORLD_DYNAMIC_DB: join(t.dir, "dynamic.db"),
        VOICES_LOG: join(t.dir, "voices.jsonl"), TOWN_CLONE: t.clone, TOWN_SINGLE_LOG: "1", TOWN_PUSH: "1",
        OFFICE_GIT_NET_WAIT_SEC: "120" }, // the hold ends when the test says, not at the office's own bound
      stdio: ["ignore", "ignore", "ignore"],
    }), { budgetMs: 30_000 });
    office = child;
    const base = `http://127.0.0.1:${port}`;
    const as = (key) => ({ authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" });

    t.hold();
    let saved = null;
    const save = fetch(`${base}/profile/limen`, { method: "PATCH", headers: as("saves"), body: JSON.stringify({ bio: "kept while GitHub was slow" }) })
      .then(async (r) => (saved = { status: r.status, body: await r.json() }));
    await Promise.race([t.reached(), save.then(() => assert.fail(`the save answered before its push was held: ${JSON.stringify(saved)}`))]);

    const say = await fetch(`${base}/mcp`, { method: "POST", headers: as("speaks"),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "world", arguments: { handle: "wright", do: "say", args: { text: "said while GitHub was slow" } } } }) });
    const heard = await say.text();
    const answer = JSON.parse(JSON.parse(heard.split("\n").find((l) => l.startsWith("{")) ?? heard).result?.content?.[0]?.text ?? "{}");
    assert.ok(answer.did === "say" && !answer.error, `the say landed: ${heard.slice(0, 400)}`);
    const read = await fetch(`${base}/residents`, { headers: as("speaks") });
    assert.equal(read.status, 200);
    await read.text();

    assert.equal(saved, null, "both were answered while the save still waited on GitHub");
    assert.deepEqual(t.landed(), []);
    t.letGo();
    await save;
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.ok(saved.body.commit && saved.body.logged?.seq, "and the household reads the answer it always did");
    assert.equal(t.landed().length, 1);
  } finally {
    t.letGo();
    if (office && office.exitCode === null) { const gone = new Promise((ok) => office.on("exit", ok)); office.kill(); await gone; }
    await IX.stop();
    rmSync(t.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
