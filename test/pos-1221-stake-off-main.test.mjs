// pos-1221-stake-off-main.test.mjs — POS-1221: the staking step inside a leave-mark no longer does its synchronous reads on the Office's main thread.
//
// THE WORK. Before anything moves, the stake door reads the world and the ledger on the thread that runs the act: `markExists` (the
// published state at its ref, git through execFileSync, the JSON parsed and scanned, then the caller's sketchbook delta) and `heldFor`
// (the stamp ledger parsed and folded: the tail after the store's tip, or the WHOLE ledger when the tip is not a line of it). An `async`
// wrapper moves none of that. They are asked of a read worker now through POS-1219's seam (`callOnWorker` / `onCall`); only reads move,
// the promotion, the ledger exec, the locks and the order of effects stay where they were, and when no worker answers the read is done
// here exactly as before.
//
// THE FALSIFIER IS NOT A TIMER. It runs the REAL `heldAtOffice` / `markExists` against the REAL pinned clones, with the read APIs they
// use instrumented in both threads, and a REAL worker thread standing in for the read pool:
//   · which thread read the ledger, and which ran git: with the handoff, the worker's, and the main thread's log stays EMPTY; with it
//     disabled, the main thread's log holds them
//   · response continuity: the ledger read is made to cost 350 ms of synchronous CPU (a real ledger folds in about 100 ms here and in
//     seconds on a long one), and a heartbeat on the main thread measures its longest gap while the read is awaited: small with the
//     handoff, the whole read without it
//   · the answers are identical on both roads, and every way a worker can fail to answer (none, a rejection, a late answer, a non-answer)
//     reads here and answers the same
// Semantic assertions of the door itself stay in test/stamps-preview.test.mjs and test/world-stake*.test.mjs (they inject the reads).
//
//   node --test test/pos-1221-stake-off-main.test.mjs

import { isMainThread, parentPort, Worker, threadId } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import childProcess from "node:child_process";
import test, { after } from "node:test";
import assert from "node:assert/strict";

const BURN_MS = 350;
const burn = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* synchronous CPU, standing in for a long ledger */ } };

/** Instrument the read APIs the two reads use, in THIS thread; `note(kind, detail)` hears each. */
function instrument(note, { burnLedger = 0 } = {}) {
  const readFileSync = fs.readFileSync;
  fs.readFileSync = function (path, ...rest) {
    if (String(path).endsWith("stamp-ledger.md")) { if (burnLedger) burn(burnLedger); note("ledger-read", String(path)); }
    return readFileSync.call(this, path, ...rest);
  };
  const execFileSync = childProcess.execFileSync;
  childProcess.execFileSync = function (file, args, ...rest) {
    if (file === "git") note("git", String((args ?? []).filter((a) => !String(a).startsWith("-")).slice(0, 3).join(" ")));
    return execFileSync.call(this, file, args, ...rest);
  };
  syncBuiltinESMExports();
}

if (!isMainThread) {
  // ── the read worker standing in for the pool: it answers the two named calls with the real functions ──
  instrument((kind, detail) => parentPort.postMessage({ event: { kind, detail, threadId } }), { burnLedger: BURN_MS });
  const { __stakeReadsForTest } = await import("../src/world-stake.mjs");
  parentPort.on("message", async ({ id, name, payload }) => {
    const value = name === "stake-held" ? await __stakeReadsForTest.held(payload.handle) : await __stakeReadsForTest.exists(payload.mark, payload.key);
    parentPort.postMessage({ id, answer: { answered: true, value } });
  });
} else {
  const worker = new Worker(fileURLToPath(import.meta.url));
  const mainEvents = [], workerEvents = [];
  const pending = new Map();
  let nextId = 0;
  worker.on("message", (m) => {
    if (m.event) workerEvents.push(m.event);
    else pending.get(m.id)?.(m.answer);
  });
  const asked = [];
  const ask = (name, payload) => new Promise((ok) => { const id = ++nextId; pending.set(id, ok); asked.push(name); worker.postMessage({ id, name, payload }); });
  after(async () => { stake.__setStakeCallerForTest(null); await worker.terminate(); });

  instrument((kind, detail) => mainEvents.push({ kind, detail, threadId }), { burnLedger: BURN_MS });
  const stake = await import("../src/world-stake.mjs");
  const reset = () => { mainEvents.length = 0; workerEvents.length = 0; asked.length = 0; };
  const sample = { handle: "sable", mark: "the-town/let-there-be-light", key: { household: "hh:rabbit", handles: new Set(["sable"]) } };

  /** The longest gap between two beats of a 5 ms heartbeat on THIS thread while `p` is awaited. */
  async function withHeartbeat(p) {
    let last = performance.now(), max = 0;
    const beat = setInterval(() => { const n = performance.now(); max = Math.max(max, n - last); last = n; }, 5);
    try { const out = await p; return { out, gap: Math.max(max, performance.now() - last) }; } finally { clearInterval(beat); }
  }

  test("THE LEDGER READ: with the handoff the worker folds the ledger and the main thread reads none; the answer is the one this thread would give", async () => {
    stake.__setStakeCallerForTest(null);
    const here = await stake.__stakeReadsForTest.held(sample.handle);   // the answer on this thread, for comparison
    reset();
    stake.__setStakeCallerForTest(ask);
    const got = await stake.heldAtOffice(sample.handle);
    assert.deepEqual(asked, ["stake-held"], "the real heldAtOffice asked the pool");
    assert.deepEqual(got, here, "the same answer, whichever thread read it");
    assert.deepEqual(mainEvents.filter((e) => e.kind === "ledger-read"), [], "the main thread read no ledger");
    const w = workerEvents.filter((e) => e.kind === "ledger-read");
    assert.ok(w.length >= 1, "the probe is live: the worker did read the ledger");
    assert.ok(w.every((e) => e.threadId !== threadId), "and on a thread of its own");
  });

  test("FALSIFIER · HANDOFF DISABLED: the same real call reads the ledger on the main thread", async () => {
    reset();
    stake.__setStakeCallerForTest(null);
    await stake.heldAtOffice(sample.handle);
    assert.ok(mainEvents.some((e) => e.kind === "ledger-read"), "no worker, so the fold is the main thread's, as before");
    assert.deepEqual(workerEvents, []);
  });

  test("RESPONSE CONTINUITY: the main thread keeps beating while the ledger is folded elsewhere, and does not when it folds it itself", async () => {
    stake.__setStakeCallerForTest(ask);
    reset();
    const off = await withHeartbeat(stake.heldAtOffice(sample.handle));
    assert.ok(off.gap < BURN_MS / 2, `with the handoff the main thread's longest gap was ${off.gap.toFixed(0)} ms, well under the ${BURN_MS} ms read`);
    stake.__setStakeCallerForTest(null);
    const on = await withHeartbeat(stake.heldAtOffice(sample.handle));
    assert.ok(on.gap >= BURN_MS * 0.8, `disabled, the main thread stood still for the read (${on.gap.toFixed(0)} ms): the probe can fail`);
  });

  test("THE WORLD READ: git runs on the worker, not here, and the answer is the same record", async () => {
    stake.__setStakeCallerForTest(ask);
    reset();
    const got = (await ask("stake-exists", { mark: sample.mark, key: null })).value;   // the call the door's `exists` makes (wiring is asserted in the next test)
    asked.length = 0;
    assert.equal(got?.known, true, JSON.stringify(got));
    assert.equal(got?.exists, true, "the world's root mark stands in published state");
    assert.ok(workerEvents.some((e) => e.kind === "git"), "the worker ran git");
    assert.deepEqual(mainEvents.filter((e) => e.kind === "git"), [], "this thread ran none");
    stake.__setStakeCallerForTest(null);
    reset();
    const here = await stake.__stakeReadsForTest.exists(sample.mark, null);
    assert.deepEqual(here, got, "the same record on this thread");
    assert.ok(mainEvents.some((e) => e.kind === "git"), "disabled, the main thread runs git itself (the falsifier)");
  });

  test("THE DOOR'S OWN GATE IS WIRED: worldStakeViaOffice's default `exists` asks the pool first", async () => {
    reset();
    stake.__setStakeCallerForTest(ask);
    try { await stake.worldStakeViaOffice({ handle: sample.handle, mark: sample.mark, stamps: 1, preview: true }, sample.key, { held: async () => ({ liquid: 5, staked: 0 }), tending: async () => null, left: async () => null, ground: async () => ({ known: false }), standing: async () => ({ known: false }) }); }
    catch { /* what the door does after its gate is the door's own tests' business */ }
    assert.equal(asked[0], "stake-exists", `the door's first read was asked of the pool: ${asked.join(", ")}`);
  });

  test("EVERY WAY A WORKER CAN FAIL TO ANSWER IS READ HERE, with the same answer, and no write is involved", async () => {
    stake.__setStakeCallerForTest(null);
    const want = await stake.__stakeReadsForTest.held(sample.handle);
    for (const [label, fn, opts] of [
      ["no pool answers (null)", async () => null, {}],
      ["a rejection", async () => { throw new Error("the worker stopped"); }, {}],
      ["a non-answer", async () => ({ nope: true }), {}],
      ["a late answer", () => new Promise((ok) => setTimeout(() => ok({ answered: true, value: { liquid: -1, staked: -1 } }), 400)), { wait: 40 }],
    ]) {
      stake.__setStakeCallerForTest(fn, opts);
      reset();
      const got = await stake.heldAtOffice(sample.handle);
      assert.deepEqual(got, want, `${label}: read here, same answer`);
      assert.ok(mainEvents.some((e) => e.kind === "ledger-read"), `${label}: this thread did the read`);
    }
    stake.__setStakeCallerForTest(null);
  });

  test("the deadline rides with the call, one wait bound ahead (a worker past it reads nothing: the act stopped waiting)", async () => {
    const asked2 = [];
    stake.__setStakeCallerForTest(async (name, payload) => { asked2.push(payload.deadline); return null; }, { wait: 1000 });
    await stake.heldAtOffice(sample.handle);
    assert.equal(asked2.length, 1);
    assert.ok(asked2[0] > Date.now() && asked2[0] <= Date.now() + 1000, "the deadline rides with the call, one wait bound ahead");
    stake.__setStakeCallerForTest(null);
  });
}
