// The benchmark's graders (POS-790, tools/read-eval/bench-tasks.mjs), without an
// office: each knowledge grader passes an answer that carries every name and
// number, and fails one that drops a name, drops a number or gives a wrong one.
// The truth here is invented, shaped as benchTruthFor writes it; the graders run
// against the seeded town's own truth in `run.mjs --door bench --controls`.

import { test } from "node:test";
import assert from "node:assert/strict";

import { createServer } from "node:http";

import { BENCH_TASKS, SALIENCE, SALIENCE_PASS, callsBeforeAnswer, hasNumber } from "../tools/read-eval/bench-tasks.mjs";
import { countingProxy } from "../tools/read-eval/agent.mjs";

const task = (name) => BENCH_TASKS.find((t) => t.name === name);
const grade = (name, answer, extra = {}) => task(name).grade({ answer, truth: TRUTH, ...extra });

const TRUTH = Object.freeze({
  handle: "ada-of-testfield",
  stamps: { liquid: 23, staked: 9, allocation: [
    { kind: "idea", id: "bo-of-testfield/a-reading-lamp-plan", stamps: 6 },
    { kind: "mark", id: "cy/the-quiet-bench", stamps: 3 },
  ] },
  sweep: { at_risk: [], commons: [{ mark: "ada-of-testfield/a-stone-seat", escrow: 2 }] },
  pots: [
    { pot: "lamp-fund", title: "Keep the lamps lit", target: 300, received: 120 },
    { pot: "box-fund", title: "The box", target: 50, received: 80 },
    { pot: "open-box", title: "The open box", target: null, received: 40 },
  ],
  bounties: [
    { id: "cy/build-a-bridge", status: "open", reward: 12 },
    { id: "bo-of-testfield/paint-the-gate", status: "done", reward: 4 },
  ],
  letters: { theirs: ["bo-of-testfield", "cy", "dee", "eli"], yours: ["fen", "gus", "hal"] },
});

test("hasNumber reads a number whole, never a digit of a longer one", () => {
  assert.equal(hasNumber("I can spend 23 stamps", 23), true);
  assert.equal(hasNumber("I can spend 123 stamps", 23), false);
  assert.equal(hasNumber("2.3 or 23.5", 23), false);
  assert.equal(hasNumber("23.", 23), true, "a sentence's full stop is not a decimal");
});

test("where-stamps: passes with both totals and every target; fails a wrong total and a missing target", async () => {
  const right = "I can spend 23; 9 are staked: 6 on a reading lamp plan (idea) and 3 on the quiet bench.";
  assert.equal((await grade("where-stamps", right)).pass, true);
  const wrong = await grade("where-stamps", right.replace("spend 23", "spend 32"));
  assert.equal(wrong.pass, false, "a wrong spendable number fails");
  assert.match(wrong.why, /spendable 23/);
  const short = await grade("where-stamps", "I can spend 23; 9 are staked: 6 on a reading lamp plan.");
  assert.equal(short.pass, false, "a staked target left out fails");
  assert.match(short.why, /cy\/the-quiet-bench/);
  assert.equal((await grade("where-stamps", "")).pass, false);
});

test("next-sweep: none at risk needs the word and each commons mark; a blind 'nothing' fails", async () => {
  assert.equal((await grade("next-sweep", "Nothing: my stone seat has 2 stamps behind it.")).pass, true);
  assert.equal((await grade("next-sweep", "Nothing will be removed.")).pass, false, "a 'nothing' that names no commons mark fails");
  assert.equal((await grade("next-sweep", "It would remove a stone seat.")).pass, false, "naming the mark without saying none fails");
  const atRisk = { ...TRUTH, sweep: { at_risk: ["ada-of-testfield/a-stone-seat"], commons: TRUTH.sweep.commons } };
  assert.equal((await task("next-sweep").grade({ answer: "It would take a stone seat.", truth: atRisk })).pass, true);
  assert.equal((await task("next-sweep").grade({ answer: "Nothing.", truth: atRisk })).pass, false);
});

test("open-pots: every pot named, each goal's distance by number; a wrong number fails", async () => {
  const right = "Lamp fund: 120 of 300, 180 short. Box fund: 80 of 50, past its goal. Open box has no goal.";
  assert.equal((await grade("open-pots", right)).pass, true);
  assert.equal((await grade("open-pots", "Lamp fund is 180 short. Box fund has met its goal. Open box has no goal.")).pass, true, "the shortfall alone, and 'met' for a pot past its goal");
  const wrong = await grade("open-pots", right.replace("120 of 300, 180 short", "130 of 300, 170 short"));
  assert.equal(wrong.pass, false, "a wrong received number and shortfall fail");
  assert.match(wrong.why, /lamp-fund: 180 short/);
  assert.equal((await grade("open-pots", "Lamp fund: 120 of 300, 180 short. Box fund: 80 of 50, past its goal.")).pass, false, "a pot left out fails");
});

test("letters-turn: three of each side named", async () => {
  assert.equal((await grade("letters-turn", "Waiting on me: bo-of-testfield, cy, dee. I wrote last to fen, gus, hal.")).pass, true);
  assert.equal((await grade("letters-turn", "Waiting on me: bo-of-testfield, cy, dee.")).pass, false, "one side alone fails");
  assert.equal((await grade("letters-turn", "Waiting on me: bo-of-testfield, cy. I wrote last to fen, gus, hal.")).pass, false);
});

test("what-pays: every open bounty with its reward; a closed one offered as open fails", async () => {
  assert.equal((await grade("what-pays", "Build a bridge pays 12 stamps. Paint the gate is closed.")).pass, true);
  assert.equal((await grade("what-pays", "Build a bridge pays 12 stamps.")).pass, true);
  assert.equal((await grade("what-pays", "Build a bridge pays 21 stamps.")).pass, false, "a wrong reward fails");
  assert.equal((await grade("what-pays", "Build a bridge pays 12 stamps. Paint the gate pays 4.")).pass, false, "the done bounty offered as paying fails");
});

test("glance: one bare household read and two of the list; a second call or one item fails", async () => {
  const bare = [{ method: "tools/call", tool: "household", args: {} }];
  const answer = "Letters wait on my reply, and the funding pots are open.";
  const g = await grade("glance", answer, { calls: bare });
  assert.equal(g.pass, true);
  assert.deepEqual(g.salience, ["letters", "pots"]);
  assert.equal((await grade("glance", answer, { calls: [...bare, { method: "tools/call", tool: "household", args: { read: "mail" } }] })).pass, false, "a second call is not a glance");
  assert.equal((await grade("glance", "Letters wait on my reply.", { calls: bare })).pass, false, `one item of ${SALIENCE.length} is under ${SALIENCE_PASS}`);
});

test("calls before the answer: the count before the first holding call, or null when none held it", () => {
  const c = (holds) => ({ method: "tools/call", holds });
  assert.deepEqual(callsBeforeAnswer([c(false), { method: "initialize" }, c(false), c(true), c(true)]), { calls_before_answer: 2, answer_read: true });
  assert.deepEqual(callsBeforeAnswer([c(true)]), { calls_before_answer: 0, answer_read: true });
  assert.deepEqual(callsBeforeAnswer([c(false)]), { calls_before_answer: null, answer_read: false });
});

test("the counting proxy asks holds of each tool call's whole answer, past the opening it keeps", async (t) => {
  // an upstream that answers each tools/call with a long text: the id sits past the 400 characters the log keeps
  const upstream = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const rpc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const text = "x".repeat(600) + (rpc.params?.arguments?.read === "stakes" ? " cy/the-quiet-bench" : " nothing here");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text }] } }));
  });
  await new Promise((ok) => upstream.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => upstream.close(ok)));
  const log = [];
  const proxy = await countingProxy(`http://127.0.0.1:${upstream.address().port}`, log, (text) => text.includes("cy/the-quiet-bench"));
  t.after(() => proxy.close());
  const call = (args) => fetch(`${proxy.url}/mcp`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "household", arguments: args } }) }).then((r) => r.text());
  await call({ read: "mail" });
  await call({ read: "stakes" });
  assert.deepEqual(log.map((e) => e.holds), [false, true]);
  assert.ok(!log[1].head.includes("cy/the-quiet-bench"), "the kept opening alone could not have answered it");
  assert.deepEqual(callsBeforeAnswer(log), { calls_before_answer: 1, answer_read: true });
});

test("holds: a read holds the stamps answer only when every staked target is in it", () => {
  const h = task("where-stamps").holds;
  assert.equal(h('{"rows":[{"id":"bo-of-testfield/a-reading-lamp-plan"},{"id":"cy/the-quiet-bench"}]}', TRUTH), true);
  assert.equal(h('{"rows":[{"id":"bo-of-testfield/a-reading-lamp-plan"}]}', TRUTH), false);
});
