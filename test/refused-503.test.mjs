// refused-503.test.mjs — an act the office refuses with a 503 leaves one line in its log, of fixed words (POS-2209).
//   node --import ./test/helpers/sparse-guard.mjs --test test/refused-503.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { WHY, sayRefused503, whyOf } from "../src/refused-503.mjs";
import { newTiming, runTiming } from "../src/read-timing.mjs";
import { noteMcpRefusal, noteRestRefusal } from "../src/refusal-log.mjs";
import { acquire } from "../src/store-pool.mjs";
import { LOCK_BUSY } from "../src/town-lock.mjs";
import { LAW_MOVED, OFFICE_STARTING } from "../src/act-law.mjs";
import { STORE_LOST } from "../src/fault-words.mjs";
import { TENDING_DEFECT } from "../src/clone-fresh.mjs";
import { UNREACHABLE_DEFECT } from "../src/index-probe.mjs";
import { WORLD_PIN_DEFECT } from "../src/world-tool.mjs";
import { PenUnreachableError } from "../src/world2-pen.mjs";
import { UNCONFIRMED_DEFECT } from "../src/unconfirmed.mjs";
import { notLandedError } from "../src/write.mjs";

/** What the office's log hears while `fn` runs. */
async function heard(fn) {
  const was = console.error, out = []; console.error = (...a) => out.push(a.join(" "));
  try { await fn(); } finally { console.error = was; }
  return out.filter((l) => /refused an act with 503/.test(l));
}
const SECRET = "the-heron-feather-order", key = { household: "the-aa-house", handles: new Set(["a1"]) };
const bounce = (defect, code = 503) => ({ error: "bounce", code, defect, hint: `${SECRET} hint` });
const ago = (ms) => { const tm = newTiming(); tm.t0 -= ms; return tm; };

test("each reason has its word, read from the office's own sentence where it is made: a reworded one turns this red, not silent", () => {
  for (const [defect, why] of [[LOCK_BUSY.defect, "town-lock"], [UNCONFIRMED_DEFECT, "unconfirmed"], [notLandedError("x").defect, "lost-push"], [LAW_MOVED.defect, "law-moved"], [OFFICE_STARTING.defect, "starting"], [TENDING_DEFECT, "town-copy"],
    [UNREACHABLE_DEFECT, "store-unreachable"], [STORE_LOST, "store-unreachable"], [new PenUnreachableError(null).message, "store-unreachable"], [WORLD_PIN_DEFECT, "pins"], ["town-pin-mismatch", "pins"],
    ["the law that binds this act cannot be read", "law-unread"], ["the class layer could not be read, so the office cannot tell one kind from another", "law-unread"], ["whose ground this is could not be read", "unread"],
    ["the world is frozen for the engine cutover", "frozen"], ["not-yet-open", "not-open"], [`an error nobody has read: ${SECRET}`, "unclassified"], [null, "unclassified"], [undefined, "unclassified"]]) assert.equal(whyOf(defect), why, String(defect));
  for (const [word] of WHY) assert.match(word, /^[a-z]+(-[a-z]+)*$/);
});

test("a pool with no free connection is said as that, whatever sentence it became; a reason with a word of its own keeps it", async () => {
  const tm = newTiming(), full = { options: { max: 2, connectionTimeoutMillis: 5 }, connect: async () => { throw new Error("timeout exceeded when trying to connect"); } };
  await runTiming(tm, () => assert.rejects(acquire(full, "acts"), { code: "store-acquire-timeout" })); assert.equal(tm.no_connection, true);
  const why = async (defect) => /why=(\S+)/.exec((await heard(() => runTiming(tm, () => sayRefused503({ defect }))))[0])[1];
  assert.equal(await why(new PenUnreachableError(null).message), "no-connection"); assert.equal(await why("odd"), "no-connection"); assert.equal(await why(LOCK_BUSY.defect), "town-lock");
  const gone = newTiming(); await runTiming(gone, () => assert.rejects(acquire({ connect: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); } }, "acts"))); assert.equal(gone.no_connection, undefined, "a store that is away is not a full pool");
});

test("the line: fixed words and how long it waited, from both doors; no key, name, path, word of the caller's or sentence of the refusal's", async () => {
  const rest = (method, path, act, call, code = 503) => heard(() => runTiming(ago(30_012), () => noteRestRefusal({ method, tel: { key, path, act, call } }, code, bounce(LOCK_BUSY.defect, code))));
  const args = { do: "leave-mark", args: { handle: "a1", body: SECRET } };
  const line = (act, door) => new RegExp(`^\\[office\\] refused an act with 503: act=${act} door=${door} why=town-lock waited_ms=3\\d{4}$`);
  assert.match((await rest("POST", "/world/apex", { name: "world", args }, { tool: "world", do: "leave-mark" }))[0], line("world:leave-mark", "POST /world/apex"));
  assert.match((await rest("POST", "/world/say"))[0], line("world:say", "POST /world/say"));
  assert.match((await rest("PATCH", "/home/a1"))[0], line("household:home", "PATCH /home/\\{handle\\}"));
  assert.match((await rest("POST", `/${SECRET}`))[0], line("other", "rest"));
  assert.match((await rest("POST", "/world/apex", { name: "world", args: { do: SECRET } }, { tool: "world", do: "other" }))[0], line("world:other", "POST /world/apex"));
  // not a 503, and not an act: no line
  assert.deepEqual([...await rest("POST", "/world/say", null, null, 409), ...await rest("POST", "/world/say", null, null, 500), ...await rest("GET", "/world/say"), ...await rest("POST", "/world/apex", null, { tool: "world", read: "view" })], []);
});

test("the MCP door, through its own handler: an act refused with a 503 says so once, and what the caller reads is unchanged", async () => {
  const { handleMcp } = await import("../src/mcp.mjs"), was = process.env.WORLD_FREEZE; process.env.WORLD_FREEZE = "1";
  const call = (args) => new Promise((done, fail) => {
    const req = Readable.from([JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "world_say", arguments: args } })]); Object.assign(req, { method: "POST", headers: {}, tel: {} });
    const res = { setHeader() {}, writeHead() { return res; }, end: (b) => done(JSON.parse(b)) }; try { handleMcp(req, res, { key, asOf: "x", req }); } catch (e) { fail(e); }
  });
  try {
    let reply; const lines = await heard(() => runTiming(ago(5), async () => { reply = await call({ text: SECRET, handle: "a1" }); }));
    const body = JSON.parse(reply.result.content[0].text); assert.deepEqual([body.code, body.defect], [503, "the world is frozen for the engine cutover"]);
    assert.equal(lines.length, 1); assert.match(lines[0], /^\[office\] refused an act with 503: act=world_say door=mcp why=frozen waited_ms=\d+$/);
  } finally { if (was === undefined) delete process.env.WORLD_FREEZE; else process.env.WORLD_FREEZE = was; }
  const said = await heard(() => noteMcpRefusal({ method: "tools/call", params: { name: SECRET, arguments: { do: SECRET } } }, { key }, { result: { isError: true, content: [{ text: JSON.stringify(bounce("odd")) }] } }, { writeShaped: () => true }));
  assert.match(said[0], /act=other door=mcp why=unclassified waited_ms=unknown$/, "with nobody to name it, no name is copied");
});

test("only the first 400 characters are searched: a sentence that repeats a long text of the caller's can't hold the office up", () => {
  assert.equal(whyOf(`${"x".repeat(395)} GitHub`), "unclassified"); assert.equal(whyOf(`${"x ".repeat(190)}GitHub ${"x".repeat(5000)}`), "github");
  const t0 = performance.now(); assert.equal(whyOf("law ".repeat(60_000)), "unclassified"); assert.ok(performance.now() - t0 < 500, "240,000 characters took seconds before");
});

test("it never throws: an odd call, a log that can't be written", () => {
  assert.doesNotThrow(() => sayRefused503(undefined, { log: () => { throw new Error("full"); } })); assert.doesNotThrow(() => noteRestRefusal({ method: "POST", tel: { key, path: { toString: 1 } } }, 503, bounce({ toString: 1 })));
});
