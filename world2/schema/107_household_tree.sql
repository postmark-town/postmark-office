-- 107 — households.tree_design, tree_public, tree_asked_at: THE DONORS' TREE A HOUSEHOLD ASKED FOR (CORE-342, the build of CORE-284)
--
-- SIGNED. CORE-284's two sides: Emily and Kogane for the Project (2026-12-21, "The Project accepts the plan as it stands after Jetto's
-- answer"), Darko for Platform (2026-12-22, "1 and 2 are yeses"), whose second yes is the go for this one store change: "three new fields
-- on a household, all empty or off until a household asks for a tree". Platform's plan (Jetto, 2026-12-20): "Beside the Hearth choice, which
-- the office already keeps (`households.hearth`, migration 093). Three new fields on the household: which design (none until it asks),
-- whether it is shown on the public Hearth (off by default), and when it asked."
--
-- ── THE SHAPE ───────────────────────────────────────────────────────────────
--
--   tree_design    NULL until the household asks; then the id of a REGISTERED design (a folder on the town repo's
--                  PROJECTS/household-trees/, complete: four stage pictures, four stage lines and its tree.md). The id's own
--                  spelling only, as 093's: lowercase letters, digits and hyphens, at most 40. WHICH ids are registered is the town
--                  repo's, checked by the writer against the town clone at the write, not by the schema.
--   tree_public    false (the default) until the household switches its tree on for its public Hearth. NOT NULL, so "off" has
--                  one spelling.
--   tree_asked_at  NULL until the household first asks; then when it asked. Cleared when the household withdraws its tree.
--
-- Every existing household reads NULL / false / NULL after this lands: no old donor is enrolled, and nothing shows. Nothing
-- DERIVED is kept here: the months a household gave, its stage and its rings are folded fresh from the ledger's named receipts
-- on every read (src/household-tree.mjs), so a corrected receipt corrects the tree with no special case.
--
-- ── WHO WRITES THEM ─────────────────────────────────────────────────────────
--
-- ONE writer, `src/registry-store.mjs § setHouseholdTree`, reached ONLY from `src/household-tree.mjs § chooseTree`, which is the
-- `tree` setting of `PATCH /households/<slug>/settings` (WLD-28's one settings door): exactly whoever can already save the household's
-- Hearth (a GitHub-signed-in credential the household's own record BINDS, and not an agent's own key). The store statement repeats the
-- binding. No resident key, no Iris delegation and no preview ever writes them.
--
-- Not in registry-store.mjs's `COLUMNS`, for 050's, 081's, 085's and 093's reason: a ceremony's upsert rebuilds a row from what it knew
-- and would reset them. They are PRIVATE: none is on src/registry-public.mjs's named public list. The public print and GET /households
-- carry ONE derived key, `tree` (the design's id), and only while `tree_public` is true; otherwise not even that key, so nothing moves on
-- the first crossing after this lands.
--
-- ── IDEMPOTENT. APPLY AS `world2_owner`, 019's idiom ────────────────────────
--
--   sudo -n -u postgres psql -v ON_ERROR_STOP=1 -d world2_dev \
--     -c "SET ROLE world2_owner;" -f world2/schema/107_household_tree.sql
--
-- THE PRODUCTION MIGRATION IS THE OPERATOR'S BOX ACT (Jetto's, after the office PR merges, on Darko's go); nothing in the code lane applies
-- it. Until it lands every registry read answers as before (the columns are read through the row's own jsonb, like `hearth`), the tree read
-- answers "not asked", and the write refuses 503 by name.
--
-- ── HOW TO PROVE IT LANDED ──────────────────────────────────────────────────
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_name = 'households' AND column_name LIKE 'tree\_%' ORDER BY column_name;
--        -- tree_asked_at | timestamp with time zone | YES |
--        -- tree_design   | text                     | YES |
--        -- tree_public   | boolean                  | NO  | false
--   SELECT conname FROM pg_constraint WHERE conname = 'households_tree_design_id';
--   SELECT count(*) FROM households WHERE tree_design IS NOT NULL OR tree_public OR tree_asked_at IS NOT NULL;   -- 0 until a household asks
--   node tools/registry-drain.mjs --check                                                                          -- still byte-equal
--
-- No new grants: `office_api` already holds UPDATE on `households` (019).

BEGIN;

ALTER TABLE households ADD COLUMN IF NOT EXISTS tree_design text
  CONSTRAINT households_tree_design_id CHECK (tree_design ~ '^[a-z0-9][a-z0-9-]{0,39}$');
ALTER TABLE households ADD COLUMN IF NOT EXISTS tree_public boolean NOT NULL DEFAULT false;
ALTER TABLE households ADD COLUMN IF NOT EXISTS tree_asked_at timestamptz;

COMMIT;
