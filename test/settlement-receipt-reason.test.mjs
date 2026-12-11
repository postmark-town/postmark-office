// settlement-receipt-reason.test.mjs — the receipt names why each mark that went, went (POS-937/a; POS-1025).
//
// Wright, 2026-11-07 15:53:23Z: for each mark the receipt reports as gone, the writer reads the town's
// WHITE_PAGES/stamp-ledger.md for that mark's newest `for: unstake` line and names the date, the line
// number and who withdrew; with none, it says "no stake withdrawal on the ledger". No store change, no
// carry-through from the world, no judgment. An unread ledger is not an empty one.
//
// Since the printout (POS-1025) the marks that went are the printout's `removed` (the clearing retired
// them before its seal), listed as `removed`. This drives the actual writer (deploy/settlement-receipt.mjs)
// over an invented printout report and a temporary ledger. Invented residents and marks only.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { escalate, isPreflightWarning } from "../deploy/settlement-escalate.mjs";
import { preflightWords } from "../src/settlement-preflight.mjs";
import { SealRefusal, refusedAnswer } from "../world2/tools/settlement-seal.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECEIPT = join(ROOT, "deploy", "settlement-receipt.mjs");
const SIG = "S".repeat(86);
const unstake = (date, mark, who, n = 1) => `- ${date} · stake:world-mark/${mark} → ${who} · ${n} · for: unstake · sig: ${SIG}`;
const pathOf = (slug) => `WORLD/marks/${slug}/mark.md`;

/** Compose a receipt the way settlement-auto.sh's `report` function does, with a town snapshot holding `ledgerLines` (or none). */
function compose({ written = [], removed = [], printout = undefined, ledgerLines = null, snapshot = true, seal = undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "receipt-reason-"));
  try {
    const env = { ...process.env, SETTLEMENT_STATUS: "published", SETTLEMENT_AT: "2026-11-07T17:45:00Z" };
    delete env.SETTLEMENT_TOWN_SNAPSHOT;
    const put = (name, body) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(body)); return p; };
    env.SETTLEMENT_PRINTOUT_JSON = put("printout.json", printout ?? {
      status: "printed", settlement: 214, window: 213,
      written: written.map((id) => ({ id, path: pathOf(id) })),
      removed: removed.map((r) => (typeof r === "string" ? { slug: r, path: pathOf(r) } : r)),
      reframed: [], summary: { written: written.length, removed: removed.length, reframed: 0 },
    });
    if (seal !== undefined) env.SETTLEMENT_SEAL_JSON = put("seal.json", seal);
    else delete env.SETTLEMENT_SEAL_JSON;
    if (snapshot) {
      const town = join(dir, "town");
      mkdirSync(join(town, "WHITE_PAGES"), { recursive: true });
      if (ledgerLines !== null) writeFileSync(join(town, "WHITE_PAGES", "stamp-ledger.md"), ledgerLines.join("\n") + "\n");
      env.SETTLEMENT_TOWN_SNAPSHOT = town;
    }
    return JSON.parse(execFileSync(process.execPath, [RECEIPT], { encoding: "utf8", env }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const HEADER = ["# stamp-ledger — the town's stamps, witnessed", "", "Machine-first, append-only.", ""]; // 4 physical lines before the first entry
const entryOf = (r, mark) => r.stake_withdrawals.find((e) => e.mark === mark);

test("a removed mark gets its NEWEST matching unstake: date, physical 1-based line, and who actually withdrew", () => {
  const ledger = [
    ...HEADER,
    unstake("2026-10-01", "ana-one/the-lamp", "ana-one"),            // line 5: an older unstake of the same mark
    "- 2026-10-02 · MINT → ren-two · 1 · for: letter-1 (sent) · sig: " + SIG,
    unstake("2026-10-28", "ana-one/the-lamp", "bo-three", 2),        // line 7: the newest, by another hand than the owner
  ];
  const r = compose({ removed: ["ana-one/the-lamp"], ledgerLines: ledger });
  assert.deepEqual(r.stake_withdrawals, [{
    mark: "ana-one/the-lamp", listed_as: "removed", found: true, date: "2026-10-28", line: 7, by: "bo-three",
    said: "stake withdrawn 2026-10-28 by bo-three (stamp-ledger.md line 7)",
  }]);
});

test("the withdrawer is the ledger's, never inferred from the mark's owner", () => {
  const r = compose({ removed: ["ana-one/the-lamp"], ledgerLines: [...HEADER, unstake("2026-10-30", "ana-one/the-lamp", "cy-four")] });
  assert.equal(entryOf(r, "ana-one/the-lamp").by, "cy-four");
});

test("siblings and other kinds never match: a longer slug, another owner, a post, a pot, a close, a stake-in, and a malformed amount", () => {
  const mark = "ana-one/the-lamp";
  const ledger = [
    ...HEADER,
    unstake("2026-10-03", "ana-one/the-lamp-two", "ana-one"),                                  // a sibling slug that starts the same
    unstake("2026-10-04", "other-owner/the-lamp", "other-owner"),                              // same slug, another owner
    `- 2026-10-05 · stake:post/ana-one/the-lamp → ana-one · 1 · for: unstake · via: api`,       // another kind
    `- 2026-10-06 · stake:pot/ana-one/the-lamp → ana-one · 1 · for: unstake · via: api`,
    `- 2026-10-07 · stake:world-mark/ana-one/the-lamp → ana-one · 1 · for: close · sig: ${SIG}`, // a close, not an unstake
    `- 2026-10-08 · ana-one → stake:world-mark/ana-one/the-lamp · 1 · via: api · sig: ${SIG}`,   // the stake going IN
    `- 2026-10-09 · stake:world-mark/ana-one/the-lamp → ana-one · 0 · for: unstake · sig: ${SIG}`, // a zero amount is no line
  ];
  const r = compose({ removed: [mark], ledgerLines: ledger });
  assert.deepEqual(entryOf(r, mark), { mark, listed_as: "removed", found: false, date: null, line: null, by: null, said: "no stake withdrawal on the ledger" });
});

test("no match says the exact sentence; a mark that has one beside one that has none each get their own answer", () => {
  const ledger = [...HEADER, unstake("2026-10-30", "ana-one/the-lamp", "ana-one")];
  const r = compose({ removed: ["ana-one/the-lamp", "dee-five/the-door"], ledgerLines: ledger });
  assert.equal(entryOf(r, "ana-one/the-lamp").found, true);
  assert.equal(entryOf(r, "dee-five/the-door").said, "no stake withdrawal on the ledger");
  assert.equal(entryOf(r, "dee-five/the-door").found, false);
});

test("only marks the printout actually removed are named: a removal with nothing on main to remove names no one", () => {
  const ledger = [...HEADER, unstake("2026-10-30", "ana-one/the-lamp", "ana-one")];
  const r = compose({ removed: ["ana-one/the-lamp", { slug: "bo-three/the-gate", path: null, note: "not on main: nothing to remove" }], ledgerLines: ledger });
  assert.deepEqual(r.stake_withdrawals.map((e) => e.mark), ["ana-one/the-lamp"]);
  assert.equal(r.channels.unpublished, 1);
  // the printout block still carries both, with the note, for the keeper
  assert.deepEqual(r.printout.removed.map((g) => g.id), ["ana-one/the-lamp", "bo-three/the-gate"]);
  assert.equal(r.printout.removed[1].note, "not on main: nothing to remove");
});

test("AN UNREAD LEDGER IS NOT AN EMPTY ONE: no snapshot, or no ledger file in it: found is null and the sentence says so", () => {
  const removed = ["ana-one/the-lamp"];
  for (const [name, r] of [
    ["no town snapshot", compose({ removed, snapshot: false })],
    ["a snapshot with no ledger file", compose({ removed, snapshot: true, ledgerLines: null })],
  ]) {
    const e = entryOf(r, "ana-one/the-lamp");
    assert.equal(e.found, null, name);
    assert.match(e.said, /^could not read the stake ledger: /, name);
    assert.doesNotMatch(e.said, /no stake withdrawal on the ledger/, `${name}: never called an empty ledger`);
    assert.deepEqual([e.date, e.line, e.by], [null, null, null], name);
  }
  assert.match(entryOf(compose({ removed, snapshot: false }), "ana-one/the-lamp").said, /no town snapshot/);
  assert.match(entryOf(compose({ removed, ledgerLines: null }), "ana-one/the-lamp").said, /could not be read in the town snapshot \(ENOENT\)/);
});

test("a printout that removed nothing names no one, reads no ledger and adds no key", () => {
  const r = compose({ written: ["ana-one/x"], snapshot: false });
  assert.equal("stake_withdrawals" in r, false, "a zero-removal receipt carries no such key");
  assert.deepEqual(r.channels, { published: 1, unpublished: 0, reframed: 0 });
});

test("a refused printout names no one and counts nothing: a refusal never reads as a quiet zero", () => {
  const r = compose({ printout: { status: "refused", refused: "reframe-refused", detail: "…" }, snapshot: false });
  assert.equal("stake_withdrawals" in r, false);
  assert.equal(r.channels, null);
  assert.equal(r.class, "printout-refused");
  assert.equal(r.printout.status, "refused");
});

test("a ledger with CRLF endings still matches, on the same physical line", () => {
  const r = compose({ removed: ["ana-one/the-lamp"], ledgerLines: [...HEADER, unstake("2026-10-30", "ana-one/the-lamp", "ana-one") + "\r"] });
  assert.deepEqual([entryOf(r, "ana-one/the-lamp").found, entryOf(r, "ana-one/the-lamp").line], [true, 5]);
});

// ── THE PREFLIGHT'S RECORDS, THROUGH THIS WRITER TO THE ESCALATION GATE (POS-1292) ──
//
// The seal answers its preflight warnings as `preflight`; the receipt keeps them, unchanged, as `seal.preflight`, and
// `preflight-warning` files over the receipt and nothing else. Lose that projection and the warnings reach nobody, so the real
// writer is driven here and its receipt handed to the real escalator.

const UNFUNDED = { settlement: 12, window: 502, status: "disagrees", keeps: ["ann/stool"] };
const UNMEASURED = { settlement: 13, window: 503, status: "unmeasured", why: "the World's verdict could not be rebuilt from S13's frozen header: snapshot S13 names no law sha" };
const record = (p) => ({ ...p, words: preflightWords(p) });
const SEALED = (preflight) => ({ status: "sealed", sealed: [{ settlement: 12, window: 502 }, { settlement: 13, window: 503 }], ...(preflight === undefined ? {} : { preflight }) });

/** The escalator over a receipt, against a stub GitHub that records every request. */
async function escalateOver(receipt) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null });
    if ((opts.method || "GET") === "GET") return new Response("[]", { status: 200 });
    return new Response(JSON.stringify({ number: 1, html_url: "https://github.com/x/1" }), { status: 201 });
  };
  try {
    const r = await escalate({ klass: "preflight-warning", receipt, token: "t", repo: "postmark-town/postmark", log: () => {}, receiptPath: "/srv/postmark-harbor/settlement-auto.json" });
    return { ...r, calls };
  } finally { globalThis.fetch = real; }
}

test("POS-1292 · the receipt keeps the seal's preflight records unchanged, and preflight-warning files over THIS writer's receipt", async () => {
  const preflight = [record(UNFUNDED), record(UNMEASURED)];
  const r = compose({ written: ["ana-one/x"], snapshot: false, seal: SEALED(preflight) });
  assert.deepEqual(r.seal.preflight, preflight, "the records, as the seal answered them");
  assert.deepEqual(r.seal.sealed, SEALED().sealed, "and the rest of the seal block as before");
  const filed = await escalateOver(r);
  assert.equal(filed.filed, true, "the warnings reach an issue");
  const created = filed.calls.find((c) => c.method === "POST").body;
  assert.equal(created.title, "settlement warning: preflight-warning");
  assert.ok(created.body.includes(`- S12 (window 502), disagrees, marks: \`ann/stool\`: ${preflight[0].words}`), created.body);
  assert.ok(created.body.includes(`- S13 (window 503), unmeasured: ${preflight[1].words}`), created.body);
  // a blocked crossing keeps the warnings of the decisions before the block
  const blocked = compose({ snapshot: false, seal: { status: "blocked", sealed: [], blocked: { settlement: 14, window: 504, reason: "…" }, waiting: [], preflight: [record(UNMEASURED)] } });
  assert.deepEqual(blocked.seal.preflight, [record(UNMEASURED)]);
  assert.equal((await escalateOver(blocked)).filed, true);
});

test("POS-1292 · an empty preflight, records with no warning, or none at all: the receipt files no preflight-warning", async () => {
  for (const [seal, what] of [
    [SEALED([]), "an empty preflight"],
    [SEALED([{ settlement: 12, window: 502, status: "agrees", keeps: [], missing: [] }]), "a record with no warning"],
    [SEALED([{ ...record(UNFUNDED), words: "" }]), "a record whose words are empty"],
    [SEALED(undefined), "a seal with no preflight"],
    [undefined, "no seal at all"],
  ]) {
    const r = compose({ written: ["ana-one/x"], snapshot: false, seal });
    assert.equal(isPreflightWarning(r), false, what);
    const no = await escalateOver(r);
    assert.equal(no.filed, false, `${what} filed an issue`);
    assert.equal(no.reason, "not-a-preflight-warning");
    assert.deepEqual(no.calls, [], "the gate comes before any request");
  }
});

// POS-1292 review (FIX): the seal CLI's refused answer (settlement-seal.mjs § refusedAnswer, which the seal tests drive from a real
// later refusal) keeps the earlier decisions' warnings, and this writer's receipt of that refusal files them; one with none files nothing.
test("POS-1292 · a REFUSED seal's earlier warnings reach the receipt and file preflight-warning; a refusal with none files nothing", async () => {
  const preflight = [record(UNFUNDED)];
  const refusal = Object.assign(new SealRefusal("seal-failed", "S13 (window 503) could not be sealed: the store went away mid-seal"), { preflight });
  const r = compose({ snapshot: false, printout: { status: "refused", refused: "not-reached", detail: "…" }, seal: refusedAnswer(refusal) });
  assert.equal(r.seal.status, "refused");
  assert.equal(r.seal.refused, "seal-failed", "still the refusal");
  assert.deepEqual(r.seal.preflight, preflight, "with S12's warning, unchanged");
  const filed = await escalateOver(r);
  assert.equal(filed.filed, true);
  assert.ok(filed.calls.find((c) => c.method === "POST").body.body.includes(preflight[0].words));
  const quiet = compose({ snapshot: false, printout: { status: "refused", refused: "not-reached", detail: "…" }, seal: refusedAnswer(new SealRefusal("seal-failed", "S12 (window 502) could not be sealed")) });
  assert.equal("preflight" in quiet.seal, false);
  assert.equal((await escalateOver(quiet)).filed, false, "a refusal with no warning files no preflight-warning");
});
