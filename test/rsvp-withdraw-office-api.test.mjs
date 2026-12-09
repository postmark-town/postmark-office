// rsvp-withdraw-office-api.test.mjs — taking an RSVP back, run as the real pen role (POS-1451).
//
// LAW (CORE-227/c, Darko 2026-12-08): "I accept 1311's assertion" — a resident may take back their
// own RSVP before the event ends (postmark#5191, the Burdock Beetle; postmark-office#1311).
//
// HOW (Rivet, Office lead, on POS-1451, choosing (c)): "Retain withdrawn responses; add no DELETE
// privilege over the shared table. … Make the view standing-only, align calendar/announcement
// queries and the reducer/rebuild, and preserve the own-key/end guards. Rejoin already restores
// standing … Keep the actual-role regression." So a withdrawal keeps the guest-list row and marks
// it `withdrawn` with an UPDATE, as the idea sign-up's withdrawal does (events.mjs § applyPostAct),
// and every reader of the list reads standing rows only.
//
// WHY THIS FILE: test/events.test.mjs runs the door on an in-memory pen, where no grant is ever asked
// and a view is whatever the stub says it is. This file runs the same doors on the suite's real
// Postgres, connected as `office_api` exactly as the office is, with every world2/schema migration
// applied, so the pen's real privileges and 106's real view decide it.

import test, { after } from "node:test";
import assert from "node:assert/strict";

const { startStore } = await import("./helpers/embedded-store.mjs");
const store = await startStore({ db: "pos1451_rsvp_withdraw_test" });
after(() => store.stop());
const ENV = { ...process.env, WORLD2_PG: "1", WORLD2_PG_URL: store.url("office_api"), WORLD2_PG_IDLE_TX_MS: "2000" };
const { rsvpAtOffice, calendarAtOffice, announceAtOffice, eventActs } = await import("../src/events-store.mjs");
const { rsvpsFor, earpieceAtOffice } = await import("../src/earpiece-store.mjs");
const { compareRebuild } = await import("../world2/tools/events-rebuild.mjs");
const owner = await store.connect("world2_owner");
after(() => owner.end());
const pen = await store.connect("office_api");
after(() => pen.end());

const H = 3_600_000;
// Derived from the clock: the pen files an act under the crossing open now, and refuses one stamped for a window not yet open.
const NOW = Date.now();
const GUEST = { household: "beetle-house", handles: new Set(["beetle"]) };
const HOST = { household: "host-house", handles: new Set(["host"]) };

// An event that has not started, seeded by the owner (the host's own door is not under test here).
async function event(id) {
  await owner.query(`INSERT INTO posts (id, class, title, body, author, household, place_mark, place_x, place_y, starts, ends, state, fields, revised, posted_act, last_act)
    VALUES ($1, 'event', $2, '', 'host', 'host-house', NULL, 100, 200, $3, $4, 'announced', $5, 0, 1, 1)`,
    [id, `the ${id}`, new Date(NOW + H), new Date(NOW + 3 * H), JSON.stringify({ doors_open: new Date(NOW + H).toISOString() })]);
}
// The table itself, read by the owner: the row is kept, and its state says whether it stands.
const rowsFor = async (id) => (await owner.query("SELECT handle, state FROM responses WHERE post = $1 AND kind = 'rsvp' ORDER BY handle", [id])).rows;
const actsFor = async (id) => (await owner.query("SELECT action, actor FROM acts WHERE action IN ('rsvp', 'withdraw-rsvp') AND payload->>'event' = $1 ORDER BY id", [id])).rows;
// The earpiece's own two readers of the list, both through the event_rsvps view: its deliverer's (rsvpsFor) on the pen's own
// connection, and the resident's earpiece read, through the office's own transaction.
const earpieceGuests = async (id) => (await rsvpsFor(pen, [id])).map((r) => r.handle);
const calendarGuests = async (id, now) => (await calendarAtOffice({ event: id }, { now, env: ENV })).event.rsvps;
// The calendar's LIST read (calendarAtOffice with no event: GET /calendar, the site's calendar page, town-read-v2's "N RSVPs" line),
// a separate query from the one-event read above. The event sits in coming/now/ended by phase; its entry carries `rsvps`.
const calendarListGuests = async (id, now) => {
  const list = await calendarAtOffice({}, { now, env: ENV });
  const entry = [...list.now, ...list.coming, ...list.ended].find((e) => e.id === id);
  assert.ok(entry, `the calendar's list read carries ${id}`);
  return entry.rsvps;
};

test("rsvp withdraw as office_api · the row is kept and marked withdrawn; the calendar, the announcement's count and the earpiece's view all drop the guest; the pen holds no DELETE on responses", async () => {
  const id = "host/beetle-evening";
  await event(id);

  // The control: the same role's RSVP writes, and every reader sees the guest, so a red below is the withdrawal's alone.
  await rsvpAtOffice({ event: id }, GUEST, { now: NOW, env: ENV });
  assert.deepEqual(await rowsFor(id), [{ handle: "beetle", state: "standing" }], "the RSVP, written as office_api, put the resident on the list");
  assert.deepEqual(await earpieceGuests(id), ["beetle"], "control: the earpiece's view shows a standing guest");
  assert.deepEqual(await calendarGuests(id, NOW), { total: 1, residents: ["beetle"] }, "control: the calendar counts a standing guest");
  assert.deepEqual(await calendarListGuests(id, NOW), { total: 1, residents: ["beetle"] }, "control: the calendar's list read counts a standing guest");

  let r;
  try {
    r = await rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 60_000, env: ENV });
  } catch (e) {
    assert.fail(`LAW CORE-227/c: "I accept 1311's assertion" (a resident may take back their own RSVP before the event ends): withdrawal as office_api was refused ${e?.code} "${e?.defect ?? e?.message}"`);
  }
  assert.equal(r.withdrawn, true);
  assert.equal(r.handle, "beetle");

  // Rivet (c): "Retain withdrawn responses" — the row is still there, marked as the idea sign-up's withdrawal marks its own.
  assert.deepEqual(await rowsFor(id), [{ handle: "beetle", state: "withdrawn" }], "the guest-list row is kept, with state withdrawn (and is not standing)");
  assert.deepEqual(await actsFor(id), [{ action: "rsvp", actor: "beetle" }, { action: "withdraw-rsvp", actor: "beetle" }],
    "the withdraw-rsvp act is the record, beside the RSVP it undoes");

  // Rivet (c): "Make the view standing-only" — "Earpiece readers use that view, so a retained withdrawn RSVP would remain a guest there."
  assert.deepEqual(await earpieceGuests(id), [], "the earpiece's event_rsvps view, read as office_api, no longer holds the withdrawn guest");
  await assert.rejects(earpieceAtOffice({ event: id }, GUEST, { env: ENV }), (e) => e.code === 404 && /beetle is not on the guest list/.test(e.defect),
    "the resident's earpiece read says they are not on the guest list");
  // "align calendar/announcement queries"
  assert.deepEqual(await calendarGuests(id, NOW + 120_000), { total: 0, residents: [] }, "the calendar, read through the office's own role, stops counting them");
  assert.deepEqual(await calendarListGuests(id, NOW + 120_000), { total: 0, residents: [] },
    "the calendar's list read (GET /calendar, the site's calendar page, town-read-v2's RSVP count) stops counting the withdrawn guest");
  const said = await announceAtOffice({ event: id, text: "Bring a lamp." }, HOST, { now: NOW + 180_000, env: ENV });
  assert.match(said.receipt, /wakes the 0 residents who RSVPed/, "the host's announcement counts no withdrawn guest");

  // Rivet (c): "add no DELETE privilege over the shared table"
  const { rows: [{ del }] } = await owner.query("SELECT has_table_privilege('office_api', 'responses', 'DELETE') AS del");
  assert.equal(del, false, "office_api holds no DELETE on responses: votes, builds and stakes stay out of the pen's reach");

  // A second withdrawal has nothing standing to take back (the own-key 403 and the before-end 409 are below).
  await assert.rejects(rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 200_000, env: ENV }),
    (e) => e.code === 409 && /beetle is not on the guest list/.test(e.defect));
});

test("rsvp withdraw as office_api · rejoin restores standing: withdraw then RSVP again, and every reader counts the guest once more", async () => {
  const id = "host/beetle-return";
  await event(id);
  await rsvpAtOffice({ event: id }, GUEST, { now: NOW, env: ENV });
  await rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 60_000, env: ENV });
  assert.deepEqual(await rowsFor(id), [{ handle: "beetle", state: "withdrawn" }]);
  const back = await rsvpAtOffice({ event: id, budget: 4 }, GUEST, { now: NOW + 120_000, env: ENV });
  assert.match(back.receipt, /you are on the guest list/);
  assert.deepEqual(await rowsFor(id), [{ handle: "beetle", state: "standing" }], "the RSVP's upsert sets the kept row standing again");
  assert.deepEqual(await earpieceGuests(id), ["beetle"], "the earpiece's view shows them again");
  assert.deepEqual(await calendarGuests(id, NOW + 180_000), { total: 1, residents: ["beetle"] });
  const { rows: [b] } = await owner.query("SELECT (fields->>'budget')::int AS budget FROM responses WHERE post = $1 AND handle = 'beetle' AND kind = 'rsvp'", [id]);
  assert.equal(b.budget, 4, "the new RSVP's own budget, not the withdrawn one's");
});

test("rsvp withdraw as office_api · the guards hold: another household's key is refused 403, an ended event 409, and nothing is written", async () => {
  const id = "host/beetle-guarded";
  await event(id);
  await rsvpAtOffice({ event: id }, GUEST, { now: NOW, env: ENV });
  const before = await actsFor(id);
  await assert.rejects(rsvpAtOffice({ event: id, withdraw: true, handle: "beetle" }, HOST, { now: NOW, env: ENV }), (e) => e.code === 403);
  await assert.rejects(rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 4 * H, env: ENV }), (e) => e.code === 409 && /has ended/.test(e.defect));
  assert.deepEqual(await actsFor(id), before, "a refused withdrawal wrote no act");
  assert.deepEqual(await rowsFor(id), [{ handle: "beetle", state: "standing" }], "a refused withdrawal left the guest standing");
});

test("rsvp withdraw as office_api · the past calendar and the rebuild: an ended event lists only standing guests, and the act log alone derives the kept withdrawn row", async () => {
  const id = "host/beetle-past";
  await event(id);
  const OTHER = { household: "moth-house", handles: new Set(["moth"]) };
  await rsvpAtOffice({ event: id }, GUEST, { now: NOW, env: ENV });
  await rsvpAtOffice({ event: id }, OTHER, { now: NOW, env: ENV });
  await rsvpAtOffice({ event: id, withdraw: true }, GUEST, { now: NOW + 60_000, env: ENV });
  const past = await calendarAtOffice({ past: true }, { now: NOW + 4 * H, env: ENV });
  const ours = past.past.find((e) => e.id === id);
  assert.ok(ours, "the ended event is on the past list");
  assert.deepEqual(ours.rsvps, { total: 1, residents: ["moth"] }, "the past list counts the standing guest only");

  // The rebuild (world2/tools/events-rebuild.mjs): the stored rows for this event against what its acts alone fold to. The event's
  // post row was seeded by hand above, so only its responses are compared; the fold must reproduce `withdrawn` from the act.
  const acts = (await eventActs(owner)).filter((a) => a.object === id && (a.action === "rsvp" || a.action === "withdraw-rsvp"));
  const { rows: responses } = await owner.query("SELECT * FROM responses WHERE post = $1 AND kind = 'rsvp' ORDER BY post, handle", [id]);
  const out = compareRebuild({ posts: [], responses }, acts);
  assert.deepEqual(out.drift, [], "the act log alone derives the stored guest list, withdrawn row included");
  assert.equal(out.counts.responses, 2);
});
