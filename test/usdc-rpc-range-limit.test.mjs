// usdc-rpc-range-limit.test.mjs — POS-1080: the USDC watch's public-read fallback is REAL when a provider caps a range.
//
// Wright (POS-1080): "Make the fallback real: drop the provider that caps a read at 50 blocks, or re-read in pieces of its own limit
// when it refuses." Chosen: keep it and re-read in pieces. 1rpc.io/base answers a range over 50 with "eth_getLogs is limited to 0 -
// 50 blocks range", so the watch's 800-block scan failed on it and, with the other two providers down, the sentinel went DOWN.
//
// The REAL `baseRpc` runs here over an injected `fetchImpl` (no network), under the REAL `scanRange` and `watch`. Every provider's
// stub is a Base that honours address + topics + block range, like the real one, and counts what it was asked. Invented chain, invented
// hashes. Held:
//   · the whole 800-block INCLUSIVE range is covered through a 50-block cap: pieces end at lo+49, no hole, no shared boundary,
//     the token and recipient filters unchanged on every piece, and the logs come back whole and in the same order
//   · a later piece failing fails the provider whole, and a failed span reaches no cursor and no journal
//   · every attempted provider's error is on the final failure, not only the last
//   · non-log calls and the funding verifier's refusal/unreadable distinction are exactly what they were
//   · the fourth provider is in the list
//
//   node --test test/usdc-rpc-range-limit.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { baseRpc, rangeLimitOf, RPCS, INTAKE, USDC, TRANSFER_TOPIC, verifyUsdcPayment, BASE_BLIND } from "../src/usdc-witness.mjs";
import { scanRange, watch, MAX_SPAN } from "../tools/usdc-watch.mjs";

const pad32 = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const PAYER = "0x1111111111111111111111111111111111111111";
const log = (block, n = 1) => ({
  transactionHash: "0x" + String(n).padStart(2, "0").repeat(32), blockNumber: "0x" + block.toString(16), address: USDC,
  topics: [TRANSFER_TOPIC, pad32(PAYER), pad32(INTAKE)], data: "0x" + (5_000_000).toString(16).padStart(64, "0"),
});

/** One provider as a fetch handler: honours the filter and the range; `cap` refuses wider ranges in 1rpc's words; `fail` fails it. */
function provider({ logs = [], cap = null, head = 100_000, fail = null, failAtPiece = null, capText = (n) => `eth_getLogs is limited to 0 - ${n} blocks range` } = {}) {
  const seen = [];
  const handler = async (body) => {
    const { method, params } = body;
    if (fail) throw new Error(fail);
    if (method === "eth_blockNumber") return { result: "0x" + head.toString(16) };
    if (method !== "eth_getLogs") return { result: null };
    const f = params[0];
    const lo = Number(BigInt(f.fromBlock)), hi = Number(BigInt(f.toBlock));
    seen.push({ lo, hi, address: f.address, topics: f.topics });
    if (cap && hi - lo + 1 > cap) return { error: { code: -32602, message: capText(cap) } };
    if (failAtPiece !== null && seen.length === failAtPiece) return { error: { code: -32000, message: "piece failed: upstream hiccup" } };
    return { result: logs.filter((l) => { const b = Number(BigInt(l.blockNumber)); return b >= lo && b <= hi; }) };
  };
  return { handler, seen };
}

/** A fetchImpl routing each URL to its provider. */
const net = (byUrl) => async (url, init) => {
  const p = byUrl[url];
  if (!p) throw new Error(`no route to ${url}`);
  const body = JSON.parse(init.body);
  const out = await p.handler(body);
  return { json: async () => ({ jsonrpc: "2.0", id: 1, ...out }) };
};

const A = "https://a.example/rpc", B = "https://b.example/rpc", C = "https://c.example/rpc";
const FROM = 10_000, TO = 10_799;   // exactly 800 inclusive blocks: MAX_SPAN
const ARRIVALS = [log(FROM, 1), log(FROM + 49, 2), log(FROM + 50, 3), log(FROM + 399, 4), log(TO - 1, 5), log(TO, 6)];   // both edges and both sides of piece boundaries

test("the list holds the fourth public provider, and rangeLimitOf reads only a range refusal's own number", () => {
  assert.deepEqual(RPCS.slice(0, 3), ["https://mainnet.base.org", "https://base.publicnode.com", "https://1rpc.io/base"]);
  assert.equal(RPCS[3], "https://base.gateway.tenderly.co");
  assert.equal(RPCS.length, 4);
  assert.equal(rangeLimitOf("eth_getLogs is limited to 0 - 50 blocks range"), 50);
  assert.equal(rangeLimitOf("You can make eth_getLogs requests with up to a 10 block range. Based on your parameters, this block range should work: [0x3e4659c, 0x3e465a5]"), 10);
  assert.equal(rangeLimitOf("ranges over 100 blocks are not supported on free plan"), 100);
  assert.equal(rangeLimitOf("block range extends beyond current head block: requested 65300659, head 65300561"), null, "a lagging node is not a range limit");
  assert.equal(rangeLimitOf("request limit reached"), null);
  assert.equal(rangeLimitOf("limited to 0 blocks range"), null, "no progress is possible at 0");
  assert.equal(rangeLimitOf(undefined), null);
});

test("A 50-BLOCK CAP: the real fallback covers all 800 inclusive blocks in pieces ending at lo+49, no hole, no duplicate boundary, filters unchanged", async () => {
  const p = provider({ logs: ARRIVALS, cap: 50 });
  const rpc = (m, ps) => baseRpc(m, ps, { urls: [A], fetchImpl: net({ [A]: p }) });
  const got = await scanRange({ rpc, from: FROM, to: TO, maxSpan: MAX_SPAN });
  assert.deepEqual(got.map((x) => x.block), ARRIVALS.map((l) => Number(BigInt(l.blockNumber))), "every arrival, both edges included, none twice");
  const pieces = p.seen.filter((s) => s.hi - s.lo + 1 <= 50);
  assert.equal(p.seen[0].hi - p.seen[0].lo + 1, 800, "the whole span is asked first, as the watch asks it");
  assert.equal(pieces.length, 16, "800 blocks in pieces of 50");
  assert.deepEqual(pieces.map((s) => [s.lo, s.hi]).slice(0, 2), [[FROM, FROM + 49], [FROM + 50, FROM + 99]], "inclusive: the first piece ends at lo + 49");
  assert.equal(pieces.at(-1).hi, TO, "the last piece ends at the span's own end");
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].lo, pieces[i - 1].hi + 1, "no hole and no shared boundary block");
  for (const s of p.seen) {
    assert.equal(s.address, USDC);
    assert.deepEqual(s.topics, [TRANSFER_TOPIC, null, pad32(INTAKE)], "the token and recipient filters ride every piece unchanged");
  }
});

test("a range that does not divide evenly ends on its own last block, and a refusal that fits no pieces fails over", async () => {
  const p = provider({ logs: [log(FROM), log(FROM + 6)], cap: 7 });
  const out = await baseRpc("eth_getLogs", [{ address: USDC, topics: [TRANSFER_TOPIC], fromBlock: "0x" + FROM.toString(16), toBlock: "0x" + (FROM + 9).toString(16) }], { urls: [A], fetchImpl: net({ [A]: p }) });
  assert.equal(out.length, 2);
  assert.deepEqual(p.seen.slice(1).map((s) => [s.lo, s.hi]), [[FROM, FROM + 6], [FROM + 7, FROM + 9]]);
  const tiny = provider({ cap: 1 });   // 800 one-block pieces: past the bound, so this provider is given up on, not hammered
  const good = provider({ logs: ARRIVALS });
  const got = await baseRpc("eth_getLogs", [{ address: USDC, topics: [TRANSFER_TOPIC], fromBlock: "0x" + FROM.toString(16), toBlock: "0x" + TO.toString(16) }], { urls: [A, B], fetchImpl: net({ [A]: tiny, [B]: good }) });
  assert.equal(got.length, ARRIVALS.length);
  assert.equal(tiny.seen.length, 1, "bounded work: the refusing provider was asked once, never 800 times");
});

test("a LATER PIECE FAILING fails the provider whole: the next provider answers, and with none left the whole span rejects with no partial logs", async () => {
  const flaky = provider({ logs: ARRIVALS, cap: 50, failAtPiece: 8 });
  const rescue = provider({ logs: ARRIVALS });
  const rpc = (urls, byUrl) => (m, ps) => baseRpc(m, ps, { urls, fetchImpl: net(byUrl) });
  const got = await scanRange({ rpc: rpc([A, B], { [A]: flaky, [B]: rescue }), from: FROM, to: TO });
  assert.equal(got.length, ARRIVALS.length, "the second provider read the whole span itself");
  const flaky2 = provider({ logs: ARRIVALS, cap: 50, failAtPiece: 8 });
  await assert.rejects(scanRange({ rpc: rpc([A], { [A]: flaky2 }), from: FROM, to: TO }), /piece failed: upstream hiccup/, "a late failed piece cannot become success");
});

test("THE WATCH: a span that fails late reaches no report, no cursor and no journal row", async () => {
  const flaky = provider({ logs: ARRIVALS, cap: 50, failAtPiece: 9, head: TO + 12 });   // safe head = head - 12 = TO
  const journal = [];
  const rpc = (m, ps) => baseRpc(m, ps, { urls: [A], fetchImpl: net({ [A]: flaky }) });
  await assert.rejects(watch({ rpc, cursor: FROM - 1, minConf: 12, entries: [], engine: {}, journal }), /piece failed/);
  assert.deepEqual(journal, [], "nothing was handed forward");
  const sawAll = flaky.seen.filter((s) => s.hi - s.lo + 1 <= 50).length;
  assert.ok(sawAll < 16, "it stopped at the failed piece instead of going on");
});

test("ALL PROVIDERS FAIL: every attempted provider's error is on the thrown error and in its message, not only the last", async () => {
  const byUrl = { [A]: provider({ fail: "connect ETIMEDOUT" }), [B]: provider({ cap: 50, failAtPiece: 3, logs: [] }), [C]: provider({ logs: [] }) };
  byUrl[C] = { handler: async () => ({ error: { code: -32011, message: "request limit reached" } }), seen: [] };
  let caught;
  try { await baseRpc("eth_getLogs", [{ address: USDC, topics: [TRANSFER_TOPIC], fromBlock: "0x" + FROM.toString(16), toBlock: "0x" + TO.toString(16) }], { urls: [A, B, C], fetchImpl: net(byUrl) }); }
  catch (e) { caught = e; }
  assert.match(caught.message, /^all RPCs failed: /);
  for (const want of ["connect ETIMEDOUT", "piece failed: upstream hiccup", "request limit reached"]) assert.ok(caught.message.includes(want), `${want} is in the message`);
  assert.equal(caught.failures.length, 3);
  assert.ok(caught.failures[0].startsWith(A) && caught.failures[1].startsWith(B) && caught.failures[2].startsWith(C), "each named by its provider, in order");
  // and a watch's head failure carries them too, past the old 160-character cut
  const heads = { [A]: { handler: async () => { throw new Error("A ".repeat(100) + "ZEBRA-A"); }, seen: [] }, [B]: { handler: async () => { throw new Error("B ".repeat(100) + "ZEBRA-B"); }, seen: [] } };
  await assert.rejects(watch({ rpc: (m, ps) => baseRpc(m, ps, { urls: [A, B], fetchImpl: net(heads) }), entries: [], engine: {} }), (e) => e.message.includes("ZEBRA-A") && e.message.includes("ZEBRA-B"));
});

test("NON-LOG CALLS ARE UNTOUCHED: a refusal that names a block limit on any other method fails over as before, never subdivided", async () => {
  const a = { handler: async () => ({ error: { code: -32602, message: "limited to 0 - 50 blocks range" } }), seen: [] };
  const b = provider({ head: 77 });
  assert.equal(await baseRpc("eth_blockNumber", [], { urls: [A, B], fetchImpl: net({ [A]: a, [B]: b }) }), "0x4d");
  assert.equal(await baseRpc("eth_getTransactionReceipt", ["0x" + "ab".repeat(32)], { urls: [B], fetchImpl: net({ [B]: provider() }) }), null, "a receipt's null is still the receipt's answer");
});

test("A LOG QUERY THAT DOES NOT ANSWER WITH A LIST, or a piece that returns a log outside it, is not a complete answer", async () => {
  const notAList = { handler: async () => ({ result: null }), seen: [] };
  const good = provider({ logs: ARRIVALS });
  const f = [{ address: USDC, topics: [TRANSFER_TOPIC], fromBlock: "0x" + FROM.toString(16), toBlock: "0x" + TO.toString(16) }];
  assert.equal((await baseRpc("eth_getLogs", f, { urls: [A, B], fetchImpl: net({ [A]: notAList, [B]: good }) })).length, ARRIVALS.length, "fails over from a null");
  const stray = provider({ cap: 50, logs: [] });
  const inner = stray.handler;
  stray.handler = async (b) => { const r = await inner(b); return r.result ? { result: [log(1)] } : r; };   // every piece answers with a block far outside it
  await assert.rejects(baseRpc("eth_getLogs", f, { urls: [A], fetchImpl: net({ [A]: stray }) }), /outside the piece/);
});

test("THE FUNDING DOOR'S VERIFIER IS UNCHANGED: a down chain is unreadable (BASE_BLIND), a missing receipt is a refusal, a good one verifies", async () => {
  const down = (m, ps) => baseRpc(m, ps, { urls: [A, B], fetchImpl: net({ [A]: provider({ fail: "connect ETIMEDOUT" }), [B]: provider({ fail: "ECONNREFUSED" }) }) });
  const txhash = "0x" + "cd".repeat(32);
  const blind = await verifyUsdcPayment({ txhash, rpc: down });
  assert.equal(blind.unreadable, true);
  assert.equal(blind.refused, BASE_BLIND, "the payer reads the town's own sentence, never the providers' words");
  const none = await verifyUsdcPayment({ txhash, rpc: (m, ps) => baseRpc(m, ps, { urls: [A], fetchImpl: net({ [A]: provider() }) }) });
  assert.equal(none.verified, false);
  assert.match(none.refused, /no such transaction/);
  assert.equal(none.unreadable, undefined);
});
