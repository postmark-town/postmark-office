-- 110 — office_media: a household may delete its own upload that nothing uses, and
--       the in-use list (POS-737)
--
-- RULED (Darko, 2026-11-21 21:18 EST, POS-737/c, "Yes, both"), on the call
-- "give a household a delete for its own pictures that nothing uses, with a
-- receipt. Deletion is permanent; a picture still in use can't be deleted."
--
-- TWO CHANGES, AND NOTHING ELSE:
--
--   · CHECK office_media_deleted_cause_known: 080 admitted two causes, 'sweep'
--     and 'takedown'. The household's own delete (src/media-own-delete.mjs §
--     THE HOUSEHOLD'S OWN DELETE) records a third, 'household', with the
--     resident who asked in `deleted_by`. No new column, no new grant on
--     office_media (080 granted office_api UPDATE), and a row is still never
--     deleted: it is the receipt.
--   · TABLE office_media_in_use, its trigger and one SELECT grant: the in-use
--     list (below, at its statements).
--
-- READ AGAINST 103–109: none of them touches office_media, this check or the
-- new table, so a fresh store (every file in order) and the live one (080 long
-- applied, 103–109 by hand) reach the same state. Only 080 names the check, and
-- this file replaces it whole; the table is new. The order of 110 against them
-- changes nothing.
--
-- CODE BEFORE THE STORE: the office on this code against a store without 110
-- frees nothing, by either door. The in-use list is a source both read, and a
-- list that is not there is unread, so the sweep refuses its run (nothing
-- written, not even the clock) and the household's delete answers 503. So 110
-- goes on the store before the code ships (deploy/DEPLOY.md § 110).
--
-- ⚑ IDEMPOTENT, because it is applied by hand (025's reason): the check is
-- dropped and re-added, the table and function made only if absent or
-- replaced, the trigger dropped and re-made, all in one transaction. Apply as
-- `world2_owner` by the runbook's step-1 idiom (deploy/DEPLOY.md § 110).
--
-- ── HOW TO PROVE IT LANDED ───────────────────────────────────────────────────
--
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'office_media_deleted_cause_known';
--     -- CHECK (((deleted_cause IS NULL) OR (deleted_cause = ANY (ARRAY['sweep'::text, 'takedown'::text, 'household'::text]))))
--   SELECT has_table_privilege('office_api', 'office_media_in_use', 'SELECT'),
--          has_table_privilege('office_api', 'office_media_in_use', 'INSERT'),
--          EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'office_media_in_use_fence');
--     -- t | f | t

BEGIN;

ALTER TABLE office_media DROP CONSTRAINT IF EXISTS office_media_deleted_cause_known;
ALTER TABLE office_media ADD CONSTRAINT office_media_deleted_cause_known
  CHECK (deleted_cause IS NULL OR deleted_cause IN ('sweep', 'takedown', 'household'));

-- ── THE IN-USE LIST ─────────────────────────────────────────────────────────
--
-- A file the town has marked as in use counts as used, for the daily sweep and
-- the household's own delete alike (src/media-sweep.mjs § inUseKeys, read in
-- both callers' one reference set). Keyed by the upload's own identity, the
-- ledger's key (household, sha): never a hash-wide mark across households. It
-- is normally empty; read whole and empty, it is an answer.
--
-- READ, NEVER WRITTEN, by the office: office_api may SELECT it and nothing
-- more, and no door writes it. It has no row security, so the office's read of
-- it is whole or refused (the reader refuses it if security is ever turned on).
--
-- THE FENCE. Marking shares the deletion's row: a mark takes the file's ledger
-- row and clears its unused clock in the same transaction (the trigger below),
-- so a deletion that read the sources before the mark misses its claim (the
-- sweep's claim needs a clock older than its grace, the household's the clock
-- it stamped). A file already claimed for freeing, or not in the ledger,
-- cannot be marked: the mark is refused rather than stand for a file that is
-- going. Unmarking takes the same row, so it waits for a claim in flight.

CREATE TABLE IF NOT EXISTS office_media_in_use (
  household text NOT NULL,
  sha       text NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household, sha)
);

REVOKE ALL ON office_media_in_use FROM PUBLIC;
GRANT SELECT ON office_media_in_use TO office_api;

CREATE OR REPLACE FUNCTION office_media_in_use_fence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM 1 FROM office_media WHERE household = OLD.household AND sha = OLD.sha FOR UPDATE;
    RETURN OLD;
  END IF;
  UPDATE office_media SET unreferenced_since = NULL
   WHERE household = NEW.household AND sha = NEW.sha AND deleted_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RAISE EXCEPTION 'office_media_in_use: no live upload %/% to mark (not in the ledger, or already claimed for freeing)', NEW.household, NEW.sha
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS office_media_in_use_fence ON office_media_in_use;
CREATE TRIGGER office_media_in_use_fence BEFORE INSERT OR UPDATE OR DELETE ON office_media_in_use
  FOR EACH ROW EXECUTE FUNCTION office_media_in_use_fence();

COMMIT;
