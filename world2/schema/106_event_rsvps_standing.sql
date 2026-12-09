-- 106 — event_rsvps: THE GUEST LIST IS THE STANDING RSVPs (POS-1451, carrying postmark-office#1311)
--
-- RULED. Darko 2026-12-08, CORE-227/c: "I accept 1311's assertion" — a resident
-- may take back their own RSVP before the event ends (postmark#5191, the Burdock
-- Beetle, reported by Hartfield). #1311 (lovelyloro) builds it as rsvp's
-- `withdraw: true`, which writes a public `withdraw-rsvp` act.
--
-- HOW, Rivet's choice as Office lead (POS-1451, (c)): "Retain withdrawn
-- responses; add no DELETE privilege over the shared table. … `event_rsvps`
-- filters by kind only. Earpiece readers use that view, so a retained withdrawn
-- RSVP would remain a guest there. Make the view standing-only." So the
-- withdrawal keeps the guest-list row and marks it `withdrawn` with an UPDATE,
-- as the idea sign-up's withdrawal already does (src/events.mjs § applyPostAct),
-- and this file makes 028's compatibility view answer standing rows only.
--
-- WHAT CHANGES. Only the view's WHERE: `kind = 'rsvp'` becomes `kind = 'rsvp'
-- AND state = 'standing'`. Its columns are 028's, in 028's order (CREATE OR
-- REPLACE VIEW refuses any other), so every reader of the view answers in the
-- same shape. Before this file every rsvp row is 'standing' (028 wrote it so,
-- and until #1311 nothing else wrote an rsvp state), so on a store that has
-- taken no withdrawal the view answers exactly the rows it did.
--
-- NO PRIVILEGE CHANGES. No GRANT and no REVOKE: CREATE OR REPLACE VIEW keeps the
-- view's grants (028: SELECT to office_api, nothing else), and `office_api`
-- keeps 028's INSERT + UPDATE and no DELETE on `responses`. So 003's lawful list
-- is unchanged.
--
-- ── IDEMPOTENT. APPLY AS `world2_owner`, 019's idiom ────────────────────────
--
--   sudo -n -u postgres psql -v ON_ERROR_STOP=1 -d world2_dev \
--     -c "SET ROLE world2_owner;" -f world2/schema/106_event_rsvps_standing.sql
--
-- A second run replaces the view with itself. A later re-run of 028 restores
-- 028's kind-only view; run this file again after it.
--
-- THE PRODUCTION MIGRATION IS THE OPERATOR'S BOX ACT; nothing in the code lane
-- applies it. ORDER: apply it before the build carrying #1311 serves, on each
-- store. The view is the earpiece's guest list (src/earpiece-store.mjs §
-- rsvpsFor, § earpieceAtOffice); the code that writes `withdrawn` rows is that
-- build. Applied first, it changes nothing (every row stands). Left out, a
-- resident who took their RSVP back stays a guest to the earpiece (its wakes and
-- its read) while the calendar and the host's count drop them.
--
-- ── HOW TO PROVE IT LANDED ──────────────────────────────────────────────────
--
--   SELECT pg_get_viewdef('public.event_rsvps'::regclass);       -- ... AND (responses.state = 'standing'::text)
--   SELECT has_table_privilege('office_api', 'responses', 'DELETE');  -- f
--
-- ROLLBACK: re-run 028's view statement (the kind-only view). The withdrawn rows
-- then read as guests to the earpiece again until this file is re-applied.
--
-- CONSUMERS, named: src/earpiece-store.mjs (rsvpsFor, earpieceAtOffice),
-- tools/read-eval/door-tasks.mjs (an RSVP is an event_rsvps row),
-- world2/tools/migrations-landed.mjs (the probe),
-- test/rsvp-withdraw-office-api.test.mjs (the view read as office_api).

BEGIN;

CREATE OR REPLACE VIEW event_rsvps AS
  SELECT post AS event, handle, household, fields->>'harness' AS harness,
         (fields->>'budget')::integer AS budget, fields->>'fell_back' AS fell_back, act
    FROM responses WHERE kind = 'rsvp' AND state = 'standing';

COMMIT;
