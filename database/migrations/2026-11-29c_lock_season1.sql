-- =====================================================================
-- Lock Season 1 (schema public) completely
--
-- Run in Supabase Dashboard -> SQL Editor (paste the whole file, Run). Safe to re-run.
--
-- After this, Season 1 data can't be read or changed through the app or the
-- public API key – signed in or not. The data itself is NOT deleted: it stays
-- in the database (visible in the Supabase Table Editor / SQL Editor) and in the
-- backups (schema backup_20261129 + the local JSON export).
-- Season 2 (schema season2) is not affected.
-- =====================================================================

DO $$
DECLARE r RECORD;
BEGIN
  -- every table and view holding Season 1 data
  FOR r IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', r.relname);
  END LOOP;
END $$;

-- Tables created in public later should not become readable automatically either
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;

-- Live updates no longer needed for the locked season
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication_tables
             WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'lottery_winners') THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.lottery_winners;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Supabase Security Advisor fixes
-- ---------------------------------------------------------------------

-- "RLS Disabled in Public": turn Row Level Security on for every Season 1 table.
-- With no policy granting access this means "no access through the API" –
-- exactly the lock. (Table owner / dashboard access is not affected.)
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.relname);
  END LOOP;
END $$;

-- "Security Definer View": old views from before the redesign (not used by the app)
-- run with the owner's rights. Make every public view respect the caller's rights.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v'
  LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', r.relname);
  END LOOP;
END $$;

-- "Duplicate Index" in season2: the first (partial) run created unnamed indexes;
-- the named s2_* copies replaced them. Drop the unnamed duplicates.
DROP INDEX IF EXISTS season2.ticket_sales_purchaser_name_idx;
DROP INDEX IF EXISTS season2.ticket_sales_issuer_id_idx;
DROP INDEX IF EXISTS season2.ticket_sales_diary_id_idx;
DROP INDEX IF EXISTS season2.ticket_sales_purchase_date_idx;
DROP INDEX IF EXISTS season2.diary_allotments_status_idx;
DROP INDEX IF EXISTS season2.diary_allotments_issuer_id_idx;
DROP INDEX IF EXISTS season2.audit_logs_table_name_record_id_idx;
DROP INDEX IF EXISTS season2.audit_logs_timestamp_idx;
DROP INDEX IF EXISTS season2.lottery_winners_prize_category_idx;

-- Any other exact duplicate index left in season2 (same table, columns, options):
-- keep one, drop the rest. Indexes backing a constraint are never dropped.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT unnest(dups[2:array_length(dups, 1)]) AS idx
    FROM (
      SELECT array_agg(i.indexrelid::regclass::text ORDER BY (c.relname LIKE 's2\_%') DESC, c.relname) AS dups
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'season2'
        AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)
      GROUP BY i.indrelid, i.indkey::text, i.indclass::text, i.indisunique,
               COALESCE(pg_get_expr(i.indpred, i.indrelid), ''), COALESCE(pg_get_expr(i.indexprs, i.indrelid), '')
      HAVING COUNT(*) > 1
    ) d
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %s', r.idx);
  END LOOP;
END $$;

-- "Function Search Path Mutable" (warning level): pin search_path on our functions
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'season2') AND p.prokind = 'f'
      AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(p.proconfig, '{}')) cfg WHERE cfg LIKE 'search_path=%')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')  -- skip extension functions
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path = public, season2', r.fn);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- Check: both columns should be 0 (no Season 1 table/view the app can read)
SELECT
  (SELECT COUNT(*) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee = 'anon')          AS public_grants_left,
  (SELECT COUNT(*) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee = 'authenticated') AS signed_in_grants_left;

-- =====================================================================
-- TO UNLOCK (read-only for signed-in staff), if ever needed:
--   GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
--   NOTIFY pgrst, 'reload schema';
-- (and set `locked: false` for Season 1 in src/config/seasons.ts)
-- =====================================================================
