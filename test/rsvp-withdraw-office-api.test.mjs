// rsvp-withdraw-office-api.test.mjs — taking an RSVP back, run as the real pen role (POS-1451).
//
// LAW (CORE-227/c, Darko 2026-12-08): "I accept 1311's assertion" — a resident may take back their
// own RSVP before the event ends (postmark#5191, the Burdock Beetle; postmark-office#1311).
//
// WHY THIS FILE (Rivet's lead FIX on #1311 at ba082256): "withdrawal's new `DELETE FROM responses`
// lacks the `office_api` privilege. Under the defined role it rolls back and returns 503. The new
// regression mocks deletion; green CI cannot catch that." test/events.test.mjs runs the door on an
// in-memory pen, where a DELETE is a Map removal and no grant is ever asked. This file runs the same
// door on the suite's real Postgres, connected as `office_api` exactly as the office is, so the
// grant 106_responses_delete.sql adds is what decides it. Without that grant the withdrawal is
// refused 503 and nothing is written (the act rolls back with the failed DELETE).

import test, { after } from "node:test";
import assert from "node:assert/strict";

const { startStore } = await import("./helpers/embedded-store.mjs");
const store = await startStore({ db: "pos1451_rsvp_withdraw_test" });
after(() => store.stop());
const ENV = { ...process.env, WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), WORLD2_PG_IDLE_TX_MS: "2000" };
const { rsvpAtOffice, calendarAtOffice } = await import("../src/events-store.mjs");
const owner = await store.connect("world2_owner");
after(() => owner.end());

const H = 3_600_000;
// Derived from the clock: the pen files an act under the crossing open now, and refuses one stamped for a window not yet open.
const NOW = Date.now();
const GUEST = { household: "beetle-house", handles: new Set(["beetle"]) };

// An event that has not started, seeded by the owner (the host's own door is not under test here).
async function event(id) {
  await owner.query(`INSERT INTO posts (id, class, title, body, author, household, place_mark, place_x, place_y, starts, ends, state, fields, revised, posted_act, last_act)
    VALUES ($1, 'event', $2, '', 'host', 'host-house', NULL, 100, 200, $3, $4, 'announced', $5, 0, 1, 1)`,
    [id, `the ${id}`, new Date(NOW + H), new Date(NOW + 3 * H), JSON.stringify({ doors_open: new Date(NOW + H).toISOString() })]);
}
const rowsFor = async (id) => (await owner.query("SELECT handle FROM responses WHERE post = $1 AND kind = 'rsvp'", [id])).rows.map((r) => r.handle);
const actsFor = async (id) => (await owner.query("SELECT action, actor FROM acts WHERE action IN ('rsvp', 'withdraw-rsvp') AND payload->>'event' = $1 ORDER BY id", [id])).rows;

test("rsvp withdraw as office_api · the pen role may take a resident's own RSVP back: the row goes, the withdraw-rsvp act is written, the calendar stops counting them", async () => {
  const id = "host/beetle-evening";
  await event(id);

  // The control: the same role's RSVP writes (INSERT on responses and acts), so a red below is the withdrawal's alone.
  await rsvpAtOffice({ event: id }, GUEST, { now: NOW, env: ENV });
  assert.deepEqual(await rowsFor(id), ["beetle"], "the RSVP, written as office_api, put the resident on the list");

  let r;
  try {
    r = await rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 60_000, env: ENV });
  } catch (e) {
    assert.fail(`LAW CORE-227/c: "I accept 1311's assertion" (a resident may take back their own RSVP before the event ends): withdrawal as office_api was refused ${e?.code} "${e?.message}" — the pen lacks DELETE on responses (Rivet's FIX)`);
  }
  assert.equal(r.withdrawn, true);
  assert.equal(r.handle, "beetle");
  assert.deepEqual(await rowsFor(id), [], "the guest-list row is gone from the real table");
  assert.deepEqual(await actsFor(id), [{ action: "rsvp", actor: "beetle" }, { action: "withdraw-rsvp", actor: "beetle" }],
    "the withdraw-rsvp act is the record, committed in the same transaction as the DELETE");
  const { event: ev } = await calendarAtOffice({ event: id }, { now: NOW + 120_000, env: ENV });
  assert.deepEqual(ev.rsvps, { total: 0, residents: [] }, "the calendar, read through the office's own role, stops counting them");
});
