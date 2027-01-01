-- 109 — a private report may hold 3,000 characters, and be about the filer's own
--       household (POS-2200, the store step under POS-2198)
--
-- WHY: a household that wants something private of its own taken down had no way to
-- ask for it privately. 084 held a report to 600 characters and to another household.
--
-- ── WHAT IT CHANGES, AND NOTHING ELSE ───────────────────────────────────────
--
--   · the CHECK on `reports.body`: 1 to 3000 characters, was 1 to 600. Same name.
--   · the CHECK `household <> about_household` goes.
--
-- Row level security, the three policies, the grants, the index, every column and
-- every other check stay as 084 made them. Who reads a report doesn't change: the
-- filing household and the town's hands. No policy, trigger, view or count in the
-- store, and no read in the office's code, compares `about_household` with anything.
--
-- FOUND BY WHAT THEY SAY, not by name: 084 gave the two checks no names, so each
-- store named them itself. A check that says neither the old thing nor the new is
-- one this file doesn't know: it stops and changes nothing.
--
-- ── IDEMPOTENT. APPLY AS `world2_owner`, BEFORE THE OFFICE CODE ─────────────
--
--   sudo -n -u postgres psql -v ON_ERROR_STOP=1 -d "$DB" \
--     -c "SET ROLE world2_owner;" -f world2/schema/109_private_report_room.sql
--
-- A second run changes nothing. It waits at most 5 s for its lock, then reads the
-- table once to check the rows it holds. Ahead of the code it is safe: the office
-- checks both things itself (src/reports.mjs, src/report-store.mjs) and goes on
-- refusing them until its own code changes.
--
-- ── THE WAY BACK ────────────────────────────────────────────────────────────
--
-- ROLL BACK THE OFFICE'S CODE, AND LEAVE THIS STANDING. The older code refuses a
-- long report and one about one's own household by itself, and still shows those
-- already filed to the people who may read them. The wider table harms nothing.
--
-- Only if the old checks must return: first count what they would refuse,
--
--   SET ROLE world2_owner;
--   SELECT count(*) FROM reports WHERE length(body) > 600 OR household = about_household;
--
-- and only at 0:
--
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';   -- busy: it gives up, changes nothing, and can be tried again
--   ALTER TABLE reports DROP CONSTRAINT reports_body_check;   -- its name on this store: \d reports
--   ALTER TABLE reports ADD CONSTRAINT reports_body_check CHECK (length(body) BETWEEN 1 AND 600);
--   ALTER TABLE reports ADD CONSTRAINT reports_check CHECK (household <> about_household);
--   COMMIT;
--
-- Above 0 the second statement or the third refuses, and the whole of it is undone.
-- Then leave it. Never shorten or delete a report to make room for a check, and
-- don't add one as NOT VALID: the hands could no longer move the reports it refuses.
--
-- ── HOW TO PROVE IT LANDED ──────────────────────────────────────────────────
--
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'public.reports'::regclass AND contype = 'c' ORDER BY 1;
--   -- length(body) <= 3000, and no row that names about_household
--
-- CONSUMERS: src/report-store.mjs (the one writer); migrations-landed.mjs (the probe);
-- test/pos2200-private-report-room.test.mjs.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  c record;
  sized int := 0;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS says FROM pg_constraint
            WHERE conrelid = 'public.reports'::regclass AND contype = 'c' LOOP
    IF c.says = 'CHECK (((length(body) >= 1) AND (length(body) <= 3000)))' THEN
      sized := sized + 1;
    ELSIF c.says = 'CHECK (((length(body) >= 1) AND (length(body) <= 600)))' THEN
      EXECUTE format('ALTER TABLE public.reports DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.reports ADD CONSTRAINT %I CHECK (length(body) BETWEEN 1 AND 3000)', c.conname);
      sized := sized + 1;
    ELSIF c.says = 'CHECK ((household <> about_household))' THEN
      EXECUTE format('ALTER TABLE public.reports DROP CONSTRAINT %I', c.conname);
    ELSIF c.says LIKE '%length(body)%' OR c.says LIKE '%about_household%' THEN
      RAISE EXCEPTION '109: reports has a check this file does not know, % says %; nothing was changed', c.conname, c.says;
    END IF;
  END LOOP;
  IF sized <> 1 THEN
    RAISE EXCEPTION '109: reports has % checks on the length of body, and there must be one; nothing was changed', sized;
  END IF;
END $$;

COMMIT;
