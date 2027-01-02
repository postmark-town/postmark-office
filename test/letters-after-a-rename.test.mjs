// letters-after-a-rename.test.mjs — A RENAME MAKES NOBODY LOOK AWAY, AND MOVES NO INVITED HOUSE'S FIRST LETTER (POS-2257).
//   node --import ./test/helpers/sparse-guard.mjs --import ./test/helpers/town-pins-env.mjs --import ./test/helpers/world-pins-env.mjs --test test/letters-after-a-rename.test.mjs
//
// A rename rewrites nothing: a letter, an act and a page edit keep the name they were made under. Two reads asked only for the name of today:
//   1  last active (src/last-active.mjs): somebody just renamed looked as if they had been gone since before they came
//   2  the invitation facts (src/invite-facts.mjs): an invited house's first delivered letter, which its inviter's 10 stamps wait for, came out later
//      than it was, and past the 30 days it counted as too late
//
// And one asked who an inviter is: the invitation keeps the name its inviter had that day, and the 10 went to the house's first resident after a rename
//   3  who is paid (src/invite-pay.mjs § inviterRecipient): the person who was named, under the name they have now
//
// A real Postgres, and the rename's own store transaction (registry-store.mjs § renameResidentInStore), twice. Every household, resident and letter is invented.

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { startStore } from "./helpers/embedded-store.mjs";

const store = await startStore({ db: "letters_after_a_rename" });
after(() => store.stop?.());
const skip = store.skip ?? false;
const owner = async (fn) => { const c = await store.connect("world2_owner"); try { return await fn(c); } finally { await c.end(); } };
const q = (sql, ...p) => owner(async (c) => (await c.query(sql, p)).rows);

// the-quill, who becomes wander, and then wanderer, in the house that castle invited; ink, a housemate; sid, who writes to them
const QUILL = "the-quill", WANDER = "wander", WANDERER = "wanderer", INVITED = "2026-11-20T09:00:00.000Z";
const letter = (from, to, day) => q("INSERT INTO town_letters (id, from_h, to_h, date, box, owner, path, json, digest, delivered_at) VALUES ($1, $2, $3, $4, 'inbox', $3, $1, '{}', md5($1), $5)",
  `${from}-${day}-to-${to}`, from, to, day, `${day}T12:00:00.000Z`);

let lastActiveFor, inviteStoreFacts, planInvitePay, renameResidentInStore;
if (!skip) {
  await q("TRUNCATE households, household_pins CASCADE");
  await q(`INSERT INTO households (slug, ord, name, residents, accounts, since, declared_by, invited_by) VALUES
    ('keep', 0, 'The Keep', ARRAY['the-quill','ink'], '[{"login":"aa-gh","id":7101}]', '2026-11-20', 'ink', $1::jsonb), ('castle', 1, 'The Castle', ARRAY['sid'], '[{"login":"bb-gh","id":7202}]', '2026-10-01', 'sid', NULL)`, JSON.stringify({ by: "castle", named: "sid", at: INVITED }));
  await q("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('the-quill', 'aa-gh', 7101, '2026-11-20'), ('ink', 'aa-gh', 7101, '2026-11-20'), ('sid', 'bb-gh', 7202, '2026-10-01')");
  await q("INSERT INTO ashore (handle, at, sha, road) VALUES ('the-quill', '2026-11-20T10:00:00Z', $1, 'declare')", "a".repeat(40));
  ({ lastActiveFor } = await import("../src/last-active.mjs")); ({ inviteStoreFacts } = await import("../src/invite-facts.mjs"));
  ({ planInvitePay } = await import("../src/invite-pay.mjs")); ({ renameResidentInStore } = await import("../src/registry-store.mjs"));
}
/** The operator's own store transaction, as tools/rename-resident.mjs runs it. */
const rename = (from, to, residents, slug = "keep") => owner(async (c) => {
  const { rows: [pin] } = await c.query("SELECT handle, login, gh_id, pinned, renamed, note, retired, renamed_to FROM household_pins WHERE handle = $1", [from]);
  await renameResidentInStore(c, { from, to, date: "2026-11-28", pin, household: { slug, residents }, lock: [] });
});
const active = (...handles) => owner(async (c) => Object.fromEntries([...(await lastActiveFor(c, handles))].map(([h, v]) => [h, [v.at, v.what]])));
/** The facts the pay pass reads; `names`: what a read of the residents' names answers instead, when it can't be made. */
const facts = (names = null) => owner((c) => inviteStoreFacts(async (sql, params) => (names && /FROM household_pins\b/.test(sql) ? names() : (await c.query(sql, params)).rows)));
const LEDGER = () => ({ welcomes: new Map(), invitedPaid: new Map(), inviterPaid: new Map(), paidInMonth: new Map(), isMeep: () => false });
/** What the inviter is owed at `now`, by the plan the pay pass makes of these facts. */
const inviterSide = async (now) => { const f = await facts(); const row = planInvitePay({ rows: f.rows, houses: f.houses, facts: f.facts, ledger: LEDGER(), holds: f.holds ?? new Map(), now: new Date(now) }).invitations[0]; return [row.inviter_side.status, row.activation.first_letter, row.ashore]; };
const FIRST = "2026-11-25T12:00:00.000Z", ASHORE = "2026-11-20T10:00:00.000Z";

test("somebody's last act, their letter and their page edit stay theirs through a rename, and through the next", { skip }, async () => {
  await letter(QUILL, "sid", "2026-11-25"); await letter("sid", QUILL, "2026-11-26");   // a letter TO them is not their act
  const was = await active(QUILL, "ink", "sid");
  assert.deepEqual(was, { [QUILL]: [FIRST, "letter"], sid: ["2026-11-26T12:00:00.000Z", "letter"] }, "control: ink has done nothing yet");
  await rename(QUILL, WANDER, [QUILL, "ink"]);
  assert.deepEqual(await active(WANDER, "ink", "sid"), { [WANDER]: [FIRST, "letter"], sid: was.sid }, "the letter sent under the old name, and nobody else moves");
  // an act in the World and an edit to their page keep the old name too
  await q("INSERT INTO acts (at, actor, action, object, class, payload, household) VALUES ('2026-11-26T08:00:00Z', $1, 'say', 'x', 'say', '{}'::jsonb, 'keep')", QUILL);
  assert.deepEqual((await active(WANDER))[WANDER], ["2026-11-26T08:00:00.000Z", "say"]);
  await q("INSERT INTO office_town_journal (written_at, class, act, household, handle, payload) VALUES ('2026-11-27T08:00:00.000Z', 'update', 'home', 'keep', $1, '{}')", QUILL);
  assert.deepEqual((await active(WANDER))[WANDER], ["2026-11-27T08:00:00.000Z", "update"]);
  await rename(WANDER, WANDERER, [WANDER, "ink"]);
  assert.deepEqual(await active(WANDERER, "ink"), { [WANDERER]: ["2026-11-27T08:00:00.000Z", "update"] }, "the next name finds both of the names before it");
});

test("an invited house's first letter keeps its date through a rename, and its inviter's stamps their day", { skip }, async () => {
  assert.deepEqual(await inviterSide("2026-11-29T12:00:00Z"), ["in-week", FIRST, ASHORE], "the letter of 25 November, twice renamed away from");
  assert.deepEqual(await inviterSide("2026-12-03T12:00:00Z"), ["owed", FIRST, ASHORE], "a week after it, the 10 are owed");
  await letter(WANDERER, "sid", "2026-12-01");
  assert.deepEqual((await inviterSide("2026-12-03T12:00:00Z")).slice(0, 2), ["owed", FIRST], "a letter under the name of today doesn't move it");
  await q("DELETE FROM town_letters WHERE from_h = $1", WANDERER); await letter(WANDERER, "sid", "2026-12-28");
  assert.deepEqual((await inviterSide("2027-01-10T12:00:00Z")).slice(0, 2), ["owed", FIRST], "nor one past the 30 days, which alone would have come too late");
});

test("the inviter's 10 go to the person who was named, under the name they have now; to the house's first resident only when they have left it", { skip }, async () => {
  // the tower, a house of three: bea brought the mill in, and the mill has sent its first letter
  await q(`INSERT INTO households (slug, ord, name, residents, accounts, since, declared_by, invited_by) VALUES
    ('mill', 2, 'The Mill', ARRAY['moss'], '[{"login":"cc-gh","id":7303}]', '2026-11-20', 'moss', $1::jsonb), ('tower', 3, 'The Tower', ARRAY['ada','bea','cy'], '[{"login":"dd-gh","id":7404}]', '2026-10-01', 'ada', NULL)`,
    JSON.stringify({ by: "tower", named: "bea", at: INVITED }));
  await q("INSERT INTO household_pins (handle, login, gh_id, pinned) VALUES ('moss', 'cc-gh', 7303, '2026-11-20'), ('ada', 'dd-gh', 7404, '2026-10-01'), ('bea', 'dd-gh', 7404, '2026-10-01'), ('cy', 'dd-gh', 7404, '2026-10-01')");
  await letter("moss", "ada", "2026-11-21");
  const paid = async () => { const f = await facts(); const row = planInvitePay({ rows: f.rows, houses: f.houses, facts: f.facts, ledger: LEDGER(), now: new Date("2026-12-03T12:00:00Z") }).invitations.find((i) => i.household === "mill");
    return [row.inviter_side.status, row.inviter_side.to, row.inviter_side.line?.handle, row.named]; };
  assert.deepEqual(await paid(), ["owed", "bea", "bea", "bea"], "control: before any rename");
  await rename("bea", "beatrix", ["ada", "bea", "cy"], "tower");
  assert.deepEqual(await paid(), ["owed", "beatrix", "beatrix", "bea"], "the same person; the record keeps the name of its day");
  await rename("beatrix", "trixie", ["ada", "beatrix", "cy"], "tower");
  assert.deepEqual(await paid(), ["owed", "trixie", "trixie", "bea"], "and through the next name");
  // the names can't be read for a moment: no facts, so nothing is planned and nobody is paid in her place (deploy/invite-pass.mjs § FAILS CLOSED)
  await assert.rejects(facts(() => { throw new Error("timeout exceeded when trying to connect"); }), /timeout exceeded/, "the read fails");
  await assert.rejects(facts(() => null), /the residents' names could not be read/, "or isn't made");
  await q("UPDATE households SET residents = ARRAY['ada','cy'] WHERE slug = 'tower'"); await q("UPDATE households SET residents = residents || 'trixie'::text WHERE slug = 'castle'");
  assert.deepEqual(await paid(), ["owed", "ada", "ada", "bea"], "moved to another house: the tower's first resident, as before");
});
