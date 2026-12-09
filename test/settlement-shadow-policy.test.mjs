// settlement-shadow-policy.test.mjs — THE SHADOW'S COPY LOSES EVERY CAPABILITY AND KEEPS EVERY FOLD INPUT (POS-1462).
//
//   node --test test/settlement-shadow-policy.test.mjs
//
// Wright's fit on POS-1446, condition 3: the copy's data policy is "named in the box packet, against CORE-165's own scrub.
// It keeps every fold input and nothing that can sign in." src/settlement-shadow/policy.mjs decides each of CORE-165's
// statements by name. These tests hold it to that: every statement decided, the two it retains each still read by the
// chain where it says, every capability removed, and the whole run for real on the suite's store.
//
// THE CAN-FAIL FLIPS: mark a capability statement `retain` (the capability test goes red); delete a retained reader's
// line from its file, or retain a statement with no reader (the evidence test goes red); apply the drafts statement (the
// store test finds the draft gone); drop a statement from CORE165 (the verbatim test goes red where train/2026-w50 reads).

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_STORE, startStore } from "./helpers/embedded-store.mjs";
import { CORE165, policyPin, policySql, READBACK_SQL, readbackProblems } from "../src/settlement-shadow/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("every CORE-165 statement is decided by name, and each one retained names the chain's line that reads it", () => {
  for (const s of CORE165) {
    assert.ok(["apply", "retain"].includes(s.shadow), `${s.label}: decided`);
    assert.ok(s.ruled, `${s.label}: where Darko's word is`);
    if (s.shadow === "retain") {
      assert.ok(s.reader?.file && s.reader?.reads && s.why, `${s.label}: a retained statement says what reads it and why`);
      assert.ok(readFileSync(join(ROOT, s.reader.file), "utf8").includes(s.reader.reads),
        `${s.label}: ${s.reader.file} still reads "${s.reader.reads}" (if it no longer does, the statement can apply)`);
    }
  }
  assert.deepEqual(CORE165.filter((s) => s.shadow === "retain").map((s) => s.label), ["claims_drafts", "households_human_likeness"]);
  assert.equal(new Set(CORE165.map((s) => s.label)).size, CORE165.length);
});

test("nothing that can sign in or sign survives: every capability statement is applied, whatever else is retained", () => {
  const caps = CORE165.filter((s) => s.capability);
  assert.deepEqual(caps.map((s) => s.label), ["oauth_tokens", "oauth_codes", "oauth_pending", "oauth_key_claims", "berths_token_hash", "harness_secret_address"]);
  for (const s of caps) assert.equal(s.shadow, "apply", `${s.label} is a capability`);
  const sql = policySql();
  for (const s of caps) assert.ok(sql.includes(s.sql), `${s.label} is in what the shadow applies`);
  for (const s of CORE165.filter((x) => x.shadow === "retain")) assert.ok(!sql.includes(s.sql), `${s.label} is not`);
  assert.match(sql, /^BEGIN;\n[\s\S]*\nCOMMIT;$/, "one transaction");
  assert.match(policyPin(), /^shadow-policy\/1@[0-9a-f]{64}$/);
});

// CORE-165's file lives on train/2026-w50 (the UAT kit); this train was cut from main and does not carry it. Where the
// ref is in the clone, every statement here is checked against it verbatim, and it holds no statement this file lacks.
const W50 = (() => {
  try { return execFileSync("git", ["-C", ROOT, "show", "origin/train/2026-w50:deploy/uat/scrub.sql"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return null; }
})();
test("the decided statements are CORE-165's own, verbatim, and all of them", { skip: W50 ? false : "origin/train/2026-w50 is not in this clone (CI fetches one branch); the statements are pinned by label above" }, () => {
  const statements = W50.split("\n").filter((l) => /^(DELETE|UPDATE) /.test(l)).map((l) => l.replace(/\s+--.*$/, ""));
  assert.deepEqual(new Set(statements), new Set(CORE165.map((s) => s.sql)), "the same statements, no more and no fewer");
});

const store = await startStore({ db: "shadow_policy_test" }).catch((e) => ({ failed: e }));
after(async () => { if (!store.failed) await store.stop(); });

test("on a real store: the policy removes every capability and the private rows it applies to, keeps the drafts and the households whole, and its readback holds", async () => {
  if (store.failed) assert.fail(`${NO_STORE}: ${store.failed.message}`);
  const c = await store.connect("world2_owner");
  try {
    await c.query("INSERT INTO windows (id, opens_at, closes_at, status) VALUES (900, now() - interval '1 hour', now() + interval '11 hours', 'open')");
    await c.query("INSERT INTO households (slug, ord, since, declared_by, human, likeness_state) VALUES ('ember', 1, '2026-01-01', 'rei', 'Rei R.', '{\"request\": {\"x\": 1}, \"official\": \"p\"}')");
    await c.query("INSERT INTO claims (window_id, class, claimant, status) VALUES (900, 'mark', 'rei', 'draft')");
    await c.query("INSERT INTO oauth_tokens (token_hash) VALUES ('a-real-token-hash')");
    await c.query("INSERT INTO oauth_codes (code) VALUES ('a-code')");
    await c.query("INSERT INTO oauth_key_claims (ask_hash) VALUES ('an-ask')");
    await c.query("INSERT INTO oauth_berths (slug, token_hash) VALUES ('ember-berth', 'a-berth-hash')");
    await c.query("INSERT INTO household_harnesses (handle, household, kind, address, registered_at, secret) VALUES ('rei', 'ember', 'webhook', 'https://rei.example/agent', now(), 's3cret')");
    await c.query("INSERT INTO resident_notes (handle, household, body, written_at) VALUES ('rei', 'ember', 'a private note', now())");

    const before = (await c.query("SELECT count(*)::int AS n FROM claims WHERE status = 'draft'")).rows[0].n;
    await c.query(policySql());
    const { rows } = await c.query(READBACK_SQL);
    assert.deepEqual(readbackProblems(rows), [], JSON.stringify(rows));
    assert.equal((await c.query("SELECT count(*)::int AS n FROM claims WHERE status = 'draft'")).rows[0].n, before, "the drafts the clearing reads are kept");
    assert.deepEqual((await c.query("SELECT human, likeness_state FROM households WHERE slug = 'ember'")).rows[0],
      { human: "Rei R.", likeness_state: { request: { x: 1 }, official: "p" } }, "the households the seal hashes are kept whole");
    assert.equal((await c.query("SELECT token_hash FROM oauth_berths WHERE slug = 'ember-berth'")).rows[0].token_hash, "uat-scrubbed:ember-berth");
    assert.match((await c.query("SELECT address FROM household_harnesses")).rows[0].address, /^https:\/\/harness\.invalid\/uat-scrubbed\//, "no harness a run could reach");
  } finally { await c.end(); }
});

test("the readback fails closed: a capability left, a label missing or twice, or an empty copy", () => {
  const good = [...READBACK_SQL.matchAll(/'((?:zero|present)_[a-z_]+)'/g)].map((m) => ({ label: m[1], n: m[1].startsWith("zero_") ? 0 : 3 }));
  assert.deepEqual(readbackProblems(good), []);
  assert.deepEqual(readbackProblems(good.map((r) => (r.label === "zero_oauth_tokens" ? { ...r, n: 1 } : r))), ["zero_oauth_tokens is 1"]);
  assert.deepEqual(readbackProblems(good.filter((r) => r.label !== "zero_oauth_codes")), ["zero_oauth_codes missing"]);
  assert.deepEqual(readbackProblems([...good, good[0]]), [`${good[0].label} counted twice`]);
  assert.deepEqual(readbackProblems(good.map((r) => (r.label === "present_households" ? { ...r, n: 0 } : r))), ["present_households is 0"]);
  assert.notDeepEqual(readbackProblems([]), []);
});
