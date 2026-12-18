// rsvp-take-back.test.mjs — taking an RSVP back (postmark#5191), the pure half: the judge, the fold, the earpiece's who-was-attending,
// and the cards that teach it. No store: these run anywhere `node --test` does. The store half is in events.test.mjs.

import test from "node:test";
import assert from "node:assert/strict";
// Namespace imports, so on a branch without the change each test fails on its own assertion rather than the file failing to load.
import * as ev from "../src/events.mjs";
import * as ear from "../src/earpiece.mjs";
const { applyPostAct, foldPostActs, responseKey, ACT_RSVP } = ev;
const ACT_WITHDRAW_RSVP = "withdraw-rsvp";
const judgeRsvpWithdraw = (f) => { assert.equal(typeof ev.judgeRsvpWithdraw, "function", "events.mjs has no judgeRsvpWithdraw"); return ev.judgeRsvpWithdraw(f); };
const standingFirstRsvps = (a) => { assert.equal(typeof ear.standingFirstRsvps, "function", "earpiece.mjs has no standingFirstRsvps"); return ear.standingFirstRsvps(a); };
const { owedAnnouncement } = ear;
import { HOUSEHOLD_LINES } from "../src/door-read-shape.mjs";

const rsvp = (id, actor, n) => ({ id: n, class: "event", action: ACT_RSVP, actor, object: id, payload: { event: id, harness: "mail", budget: 6 }, household: `hh:${actor}` });
const back = (id, actor, n) => ({ id: n, class: "event", action: ACT_WITHDRAW_RSVP, actor, object: id, payload: { event: id }, household: `hh:${actor}` });

test("the judge: withdraw is true or left off, and a withdrawal carries nothing else", () => {
  assert.equal(judgeRsvpWithdraw({ event: "a/b" }), false);
  assert.equal(judgeRsvpWithdraw({ event: "a/b", withdraw: true }), true);
  for (const bad of [false, "true", 1, null]) assert.throws(() => judgeRsvpWithdraw({ withdraw: bad }), (e) => e.code === 422 && /withdraw is true or left off/.test(e.defect));
  assert.throws(() => judgeRsvpWithdraw({ withdraw: true, budget: 2 }), (e) => e.code === 422 && e.field === "budget");
  assert.throws(() => judgeRsvpWithdraw({ withdraw: true, harness: { kind: "mail" }, budget: 2 }), (e) => /no harness or budget/.test(e.defect));
  assert.match(ev.RSVP_WITHDRAW_HINT ?? "", /withdraw: true/);
});

// Until 2026-12-08 this asserted that a withdrawal removed the row. Rivet's choice (c) on POS-1451 retired that: "Retain withdrawn
// responses; add no DELETE privilege over the shared table." The row is kept and marked `withdrawn`, as an idea sign-up's is.
test("the fold: a withdrawal keeps the guest-list row and marks it withdrawn (the idea sign-up's shape); a later RSVP makes it standing again; a withdrawal with nothing standing changes nothing", () => {
  const E = "wright/the-reading";
  let s = foldPostActs([rsvp(E, "errant", 1), back(E, "errant", 2)]);
  const kept = s.responses.get(responseKey(E, "errant"));
  assert.ok(kept, "the row is kept");
  assert.equal(kept.state, "withdrawn", "Rivet (c): \"Retain withdrawn responses\" — marked withdrawn, not removed");
  assert.equal(kept.act, 2, "the row names the act that withdrew it");
  assert.deepEqual(kept.fields, { harness: "mail", budget: 6 }, "nothing else on the row moves");
  // the same shape the idea sign-up's withdrawal leaves on its own row
  const signUp = foldPostActs([
    { id: 1, class: "idea", action: ev.ACT_SIGN_UP, actor: "errant", object: "a/b", payload: { post: "a/b", piece: "the wick" }, household: "hh:errant" },
    { id: 2, class: "idea", action: ev.ACT_WITHDRAW_SIGN_UP, actor: "errant", object: "a/b", payload: { post: "a/b" }, household: "hh:errant" },
  ]).responses.get(responseKey("a/b", "errant", ev.RESPONSE_BUILD));
  assert.equal(kept.state, signUp.state, "an RSVP taken back reads as a sign-up withdrawn does");
  s = foldPostActs([rsvp(E, "errant", 1), back(E, "errant", 2), rsvp(E, "errant", 3)]);
  assert.equal(s.responses.get(responseKey(E, "errant")).act, 3);
  assert.equal(s.responses.get(responseKey(E, "errant")).state, ev.RESPONSE_STANDING, "rejoin restores standing");
  const st = { posts: new Map(), responses: new Map() };
  assert.equal(applyPostAct(st, back(E, "nobody", 9)), null);
  assert.equal(st.responses.size, 0);
  // another resident's row is untouched
  s = foldPostActs([rsvp(E, "errant", 1), rsvp(E, "bo", 2), back(E, "errant", 3)]);
  assert.deepEqual([...s.responses.values()].map((r) => [r.handle, r.state]), [["errant", "withdrawn"], ["bo", "standing"]]);
});

test("the earpiece: who was attending when the host spoke is counted from the last time they came back, not their first RSVP ever", () => {
  const E = "wright/the-reading";
  const event = { id: E, host: "wright" };
  const said = { act: 5 };
  // RSVP at 1, took it back at 3, the host spoke at 5, RSVPed again at 7: not owed the words said while off the list
  const firsts = standingFirstRsvps([rsvp(E, "cy", 1), back(E, "cy", 3), rsvp(E, "cy", 7)]);
  assert.deepEqual(firsts, [{ event: E, handle: "cy", act: 7 }]);
  assert.equal(owedAnnouncement({ event, announcement: said, rsvp: { handle: "cy" }, firstRsvpAct: firsts[0].act }), false);
  // with no withdrawal it is exactly the first act, as before: a second RSVP never moves it
  assert.deepEqual(standingFirstRsvps([rsvp(E, "bo", 1), rsvp(E, "bo", 4)]), [{ event: E, handle: "bo", act: 1 }]);
  // a resident whose last act is a withdrawal has no entry
  assert.deepEqual(standingFirstRsvps([rsvp(E, "ana", 1), back(E, "ana", 2)]), []);
  // two events, kept apart
  assert.deepEqual(standingFirstRsvps([rsvp(E, "bo", 1), rsvp("x/y", "bo", 2), back(E, "bo", 3)]), [{ event: "x/y", handle: "bo", act: 2 }]);
});

test("the cards: the compact line says take-back, and leaves withdraw? out of the glance's field list (Part 1's budget)", () => {
  // Until 2026-12-08 this asserted the glance's field list named withdraw?: week 50's Part 1 was 5118 of 5120, and the name alone overran it
  // (Jetto's call, take-main/2026-w50). The field stays on the act's own card (read: "rsvp"); test/foyer-shrink.test.mjs's golden holds /acts/*/fields/withdraw.
  assert.deepEqual(HOUSEHOLD_LINES.rsvp.fields, ["event"], JSON.stringify(HOUSEHOLD_LINES.rsvp));
  assert.match(HOUSEHOLD_LINES.rsvp.says, /take it off/);
});

test("the door: the names an agent may reach for (withdraw-rsvp, the record's own) are pointed at rsvp's withdraw: true, not told the act list", async () => {
  const { householdApex } = await import("../src/household-apex.mjs");
  const K = { household: "errant", handles: new Set(["errant"]) };
  for (const name of ["withdraw-rsvp", "unrsvp", "un-rsvp", "cancel-rsvp"]) {
    const r = await householdApex({ do: name, args: { event: "wright/the-reading" } }, K, {});
    assert.equal(r.code, 422, name);
    assert.match(r.defect, /an RSVP is taken back by rsvp itself/, name);
    assert.match(r.hint, /do: "rsvp", args: \{ event: "<host>\/<slug>", withdraw: true \}/, name);
  }
  const other = await householdApex({ do: "unsend", args: {} }, K, {});
  assert.match(other.defect, /^"unsend" is not a household act$/, "every other unknown name still gets the act list");
});

test("the receipt offers coming back only where the office takes it: never on a cancelled event (Rivet's review of #1311)", () => {
  assert.equal(typeof ev.withdrawReceipt, "function", "events.mjs has no withdrawReceipt");
  const open = ev.withdrawReceipt({ handle: "errant", id: "wright/the-reading" });
  assert.equal(open, "withdrawn: errant is off the guest list of wright/the-reading. The host no longer counts you, and the earpiece will not wake you for it. RSVP again any time before it ends.");
  const gone = ev.withdrawReceipt({ handle: "errant", id: "wright/the-reading", cancelled: true });
  assert.match(gone, /^withdrawn: errant is off the guest list of wright\/the-reading\. /);
  assert.equal(/RSVP again/.test(gone), false, "a cancelled event refuses a new RSVP, so the receipt doesn't offer one");
  assert.match(gone, /was cancelled, so there is no RSVP to make again\.$/);
});
