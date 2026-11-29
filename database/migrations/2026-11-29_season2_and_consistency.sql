-- =====================================================================
-- Migration: Season 2 + data consistency
-- Date: 2026-11-29
--
-- Run in Supabase Dashboard -> SQL Editor (paste the whole file, Run).
-- SAFE TO RE-RUN: every step checks what already exists, so running it again
-- after a partial run simply completes the missing parts.
--
-- What it does
--   0. BACKUP   Copies every Season 1 table into schema backup_20261129.
--   1. SEASON 1 Fixes data inconsistencies (no rows are deleted):
--               - 8 diaries that had both a 'paid' and an 'allotted' allotment:
--                 the stale 'allotted' row is marked 'returned' with a note.
--               - amount_collected is aligned with the diary's real value
--                 (diary 1819 is Rs 1,500, not Rs 11,000).
--               - Prevents a diary from being actively allotted twice again.
--               - Adds sort order + Hindi names to prize_categories.
--               - Adds canonical views (diary_overview, season_stats,
--                 issuer_summary, prize_summary) used by every page.
--   2. SEASON 2 Creates schema "season2" with the same structure, 1,819 diaries,
--               the coupon prizes, and an empty issuer list (issuers are entered fresh).
--   3. LOCK     Season 1 becomes read-only at database level.
--
-- AFTER RUNNING: Dashboard -> Project Settings -> Data API -> "Exposed schemas"
--               add  season2  and Save. (Without this the app cannot reach Season 2.)
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 0. BACKUP (inside the database, in addition to the local JSON export)
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS backup_20261129;
CREATE TABLE IF NOT EXISTS backup_20261129.diaries          AS TABLE public.diaries;
CREATE TABLE IF NOT EXISTS backup_20261129.issuers          AS TABLE public.issuers;
CREATE TABLE IF NOT EXISTS backup_20261129.diary_allotments AS TABLE public.diary_allotments;
CREATE TABLE IF NOT EXISTS backup_20261129.ticket_sales     AS TABLE public.ticket_sales;
CREATE TABLE IF NOT EXISTS backup_20261129.audit_logs       AS TABLE public.audit_logs;
CREATE TABLE IF NOT EXISTS backup_20261129.lottery_winners  AS TABLE public.lottery_winners;
CREATE TABLE IF NOT EXISTS backup_20261129.prize_categories AS TABLE public.prize_categories;
-- Backup schema is not exposed to the API; only the database owner can read it.
REVOKE ALL ON SCHEMA backup_20261129 FROM anon, authenticated;

-- ---------------------------------------------------------------------
-- 1. SEASON 1 (schema public) – consistency fixes
-- ---------------------------------------------------------------------

-- If a previous run already locked Season 1, unlock it while the fixes run
-- (section 3 locks it again at the end).
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['diaries','issuers','diary_allotments','ticket_sales','lottery_winners','prize_categories']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS season_archived_readonly ON public.%I', t);
  END LOOP;
END $$;

-- 1a. Resolve diaries that have a 'paid' allotment AND another active one.
UPDATE public.diary_allotments da
SET status = 'returned',
    amount_collected = 0,
    notes = TRIM(COALESCE(da.notes, '') || ' [Auto-resolved 2026-11-29: diary already marked paid under another allotment]')
WHERE da.status IN ('allotted', 'fully_sold')
  AND EXISTS (
    SELECT 1 FROM public.diary_allotments p
    WHERE p.diary_id = da.diary_id AND p.status = 'paid' AND p.id <> da.id
  );

-- 1a-2. Diaries with two active allotments and none paid (diary 342):
--       keep the issuer whose tickets are actually recorded in that diary
--       (tie -> earliest allotment); mark the other(s) 'returned'.
WITH active AS (
  SELECT da.id, da.diary_id, da.created_at,
         (SELECT COUNT(*) FROM public.ticket_sales t
           WHERE t.diary_id = da.diary_id AND t.issuer_id = da.issuer_id) AS tickets
  FROM public.diary_allotments da
  WHERE da.status <> 'returned'
), ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY diary_id ORDER BY tickets DESC, created_at ASC) AS rn
  FROM active
)
UPDATE public.diary_allotments da
SET status = 'returned',
    amount_collected = 0,
    notes = TRIM(COALESCE(da.notes, '') || ' [Auto-resolved 2026-11-29: duplicate allotment; diary tickets are recorded under another issuer]')
FROM ranked r
WHERE r.id = da.id AND r.rn > 1;

-- 1b. amount_collected always equals the diary value for paid, 0 otherwise.
UPDATE public.diary_allotments da
SET amount_collected = CASE WHEN da.status = 'paid' THEN d.expected_amount ELSE 0 END
FROM public.diaries d
WHERE d.id = da.diary_id
  AND da.amount_collected IS DISTINCT FROM CASE WHEN da.status = 'paid' THEN d.expected_amount ELSE 0 END;

-- 1c. A diary may only have one active (non-returned) allotment.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_allotment_per_diary
  ON public.diary_allotments (diary_id) WHERE status <> 'returned';

-- 1d. Prize metadata so prizes come from the database, not code.
ALTER TABLE public.prize_categories ADD COLUMN IF NOT EXISTS sort_order INTEGER;
ALTER TABLE public.prize_categories ADD COLUMN IF NOT EXISTS name_hi VARCHAR(255);

-- Prize reference list (kept in the backup schema; also used to seed Season 2)
CREATE TABLE IF NOT EXISTS backup_20261129.prize_seed (category_name TEXT PRIMARY KEY, total_quantity INT, sort_order INT, name_hi TEXT);
INSERT INTO backup_20261129.prize_seed VALUES
('THAR CAR',1,1,'थार कार'),
('SWIFT CAR',1,2,'स्विफ्ट कार'),
('E-Rickshaw',1,3,'ई-रिक्शा'),
('Bullet Bike',1,4,'बुलेट बाइक'),
('HF delux Bike',5,5,'एचएफ डीलक्स बाइक'),
('Electric Bike',3,6,'इलेक्ट्रिक बाइक'),
('AC 1Ton',1,7,'एसी 1 टन'),
('Laptop',3,8,'लैपटॉप'),
('32 Inch LED TV',5,9,'32 इंच एलईडी टीवी'),
('Fridge',5,10,'फ्रिज'),
('Washing Machine',5,11,'वाशिंग मशीन'),
('Sewing Machine',5,12,'सिलाई मशीन'),
('Sports Cycle',5,13,'स्पोर्ट्स साइकिल'),
('5G Mobile',11,14,'5जी मोबाइल'),
('Cooler',11,15,'कूलर'),
('Child EV Bike',10,16,'चाइल्ड ईवी बाइक'),
('Home Theater',5,17,'होम थिएटर'),
('Electric Water Heater',5,18,'इलेक्ट्रिक वॉटर हीटर'),
('Battery Spray Pump',27,19,'बैटरी स्प्रे पंप'),
('Mixer',10,20,'मिक्सर'),
('Induction stove',10,21,'इंडक्शन स्टोव'),
('Ceiling Fan',10,22,'सीलिंग फैन'),
('Smart Watch',11,23,'स्मार्ट वॉच'),
('Gas Stove',27,24,'गैस स्टोव'),
('Helmet',54,25,'हेलमेट'),
('Silver Coin',54,26,'सिल्वर कॉइन'),
('Wall Clock',108,27,'वॉल क्लॉक'),
('Photo Frame',108,28,'फोटो फ्रेम')
ON CONFLICT (category_name) DO NOTHING;

UPDATE public.prize_categories pc
SET sort_order = s.sort_order, name_hi = s.name_hi
FROM backup_20261129.prize_seed s WHERE s.category_name = pc.category_name;

-- ---------------------------------------------------------------------
-- Canonical views. ONE definition of every number, used by every page.
--   Diary status priority when several allotments exist:
--   paid > fully_sold > allotted > returned ; no allotment = available.
--   Collected  = value of paid diaries.
--   Pending    = value of diaries still with issuers (allotted / fully_sold).
-- The same definitions are created for season2 further below.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW public.diary_overview WITH (security_invoker = true) AS
WITH ranked AS (
  SELECT da.*,
         ROW_NUMBER() OVER (
           PARTITION BY da.diary_id
           ORDER BY CASE da.status WHEN 'paid' THEN 1 WHEN 'fully_sold' THEN 2 WHEN 'allotted' THEN 3 ELSE 4 END,
                    da.updated_at DESC
         ) AS rn
  FROM public.diary_allotments da
), sales AS (
  SELECT diary_id, COUNT(*) AS tickets_sold, COALESCE(SUM(amount_paid), 0) AS tickets_value
  FROM public.ticket_sales GROUP BY diary_id
)
SELECT d.id AS diary_id, d.diary_number, d.ticket_start_range, d.ticket_end_range,
       d.total_tickets, d.expected_amount,
       r.id AS allotment_id, r.issuer_id, i.issuer_name, i.contact_number AS issuer_contact,
       r.allotment_date, r.notes, r.updated_at AS status_updated_at,
       COALESCE(r.status::text, 'available') AS status,
       CASE WHEN r.status = 'paid' THEN d.expected_amount ELSE 0 END AS amount_collected,
       CASE WHEN r.status IN ('allotted', 'fully_sold') THEN d.expected_amount ELSE 0 END AS amount_pending,
       COALESCE(s.tickets_sold, 0) AS tickets_sold,
       COALESCE(s.tickets_value, 0) AS tickets_value
FROM public.diaries d
LEFT JOIN ranked r ON r.diary_id = d.id AND r.rn = 1
LEFT JOIN public.issuers i ON i.id = r.issuer_id
LEFT JOIN sales s ON s.diary_id = d.id;

CREATE OR REPLACE VIEW public.season_stats WITH (security_invoker = true) AS
SELECT
  SUM(o.total_tickets)::int                                           AS total_tickets,
  COUNT(*)::int                                                       AS total_diaries,
  (SELECT COUNT(*) FROM public.ticket_sales)::int                     AS tickets_sold,
  (SELECT COALESCE(SUM(amount_paid), 0) FROM public.ticket_sales)     AS tickets_value,
  COUNT(*) FILTER (WHERE o.status = 'available')::int                 AS diaries_available,
  COUNT(*) FILTER (WHERE o.status = 'allotted')::int                  AS diaries_allotted,
  COUNT(*) FILTER (WHERE o.status = 'fully_sold')::int                AS diaries_fully_sold,
  COUNT(*) FILTER (WHERE o.status = 'paid')::int                      AS diaries_paid,
  COUNT(*) FILTER (WHERE o.status = 'returned')::int                  AS diaries_returned,
  COALESCE(SUM(o.amount_collected), 0)                                AS amount_collected,
  COALESCE(SUM(o.amount_pending), 0)                                  AS amount_pending,
  COALESCE(SUM(o.expected_amount), 0)                                 AS total_potential,
  (SELECT COUNT(*) FROM public.issuers)::int                          AS total_issuers,
  (SELECT COUNT(*) FROM public.lottery_winners)::int                  AS winners_declared,
  (SELECT COALESCE(SUM(total_quantity), 0) FROM public.prize_categories)::int AS total_prizes
FROM public.diary_overview o;

CREATE OR REPLACE VIEW public.issuer_summary WITH (security_invoker = true) AS
WITH t AS (
  SELECT issuer_id, COUNT(*) AS tickets_sold, COALESCE(SUM(amount_paid), 0) AS tickets_value
  FROM public.ticket_sales GROUP BY issuer_id
)
SELECT i.id AS issuer_id, i.issuer_name, i.contact_number, i.address,
       COUNT(o.diary_id) FILTER (WHERE o.status <> 'returned')::int             AS diaries_held,
       COUNT(o.diary_id) FILTER (WHERE o.status = 'paid')::int                   AS diaries_paid,
       COUNT(o.diary_id) FILTER (WHERE o.status IN ('allotted','fully_sold'))::int AS diaries_pending,
       COALESCE(MAX(t.tickets_sold), 0)::int                                     AS tickets_sold,
       COALESCE(MAX(t.tickets_value), 0)                                         AS tickets_value,
       COALESCE(SUM(o.amount_collected), 0)                                      AS amount_collected,
       COALESCE(SUM(o.amount_pending), 0)                                        AS amount_pending,
       CASE WHEN COALESCE(SUM(o.amount_collected + o.amount_pending), 0) > 0
            THEN ROUND(SUM(o.amount_collected) * 100.0 / SUM(o.amount_collected + o.amount_pending), 1)
            ELSE 0 END                                                           AS collection_pct
FROM public.issuers i
LEFT JOIN public.diary_overview o ON o.issuer_id = i.id
LEFT JOIN t ON t.issuer_id = i.id
GROUP BY i.id, i.issuer_name, i.contact_number, i.address;

CREATE OR REPLACE VIEW public.prize_summary WITH (security_invoker = true) AS
SELECT pc.id, pc.category_name, pc.name_hi, pc.total_quantity, COALESCE(pc.sort_order, 999) AS sort_order,
       COUNT(w.id)::int AS winners_count,
       (pc.total_quantity - COUNT(w.id))::int AS remaining
FROM public.prize_categories pc
LEFT JOIN public.lottery_winners w ON w.prize_category = pc.category_name
GROUP BY pc.id, pc.category_name, pc.name_hi, pc.total_quantity, pc.sort_order;

GRANT SELECT ON public.diary_overview, public.season_stats, public.issuer_summary, public.prize_summary
  TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. SEASON 2 (schema season2)
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS season2;

CREATE TABLE IF NOT EXISTS season2.diaries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    diary_number INTEGER UNIQUE NOT NULL CHECK (diary_number BETWEEN 1 AND 1819),
    ticket_start_range INTEGER NOT NULL,
    ticket_end_range INTEGER NOT NULL,
    total_tickets INTEGER NOT NULL CHECK (total_tickets IN (22, 3)),
    expected_amount DECIMAL(10,2) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS season2.issuers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    issuer_name VARCHAR(255) NOT NULL,
    contact_number VARCHAR(20) NOT NULL,
    address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS season2.diary_allotments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    diary_id UUID REFERENCES season2.diaries(id) ON DELETE CASCADE,
    issuer_id UUID REFERENCES season2.issuers(id) ON DELETE CASCADE,
    allotment_date DATE NOT NULL DEFAULT CURRENT_DATE,
    status public.diary_status NOT NULL DEFAULT 'allotted',
    amount_collected DECIMAL(10,2) DEFAULT 0,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (diary_id, issuer_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_allotment_per_diary ON season2.diary_allotments (diary_id) WHERE status <> 'returned';

CREATE TABLE IF NOT EXISTS season2.ticket_sales (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lottery_number INTEGER UNIQUE NOT NULL CHECK (lottery_number BETWEEN 1 AND 39999),
    purchaser_name VARCHAR(255) NOT NULL,
    purchaser_contact VARCHAR(20) NOT NULL,
    purchaser_address TEXT,
    issuer_id UUID REFERENCES season2.issuers(id) ON DELETE CASCADE,
    diary_id UUID REFERENCES season2.diaries(id) ON DELETE CASCADE,
    purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
    amount_paid DECIMAL(10,2) NOT NULL DEFAULT 500.00,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS season2.audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    table_name VARCHAR(50) NOT NULL,
    record_id UUID NOT NULL,
    action public.audit_action NOT NULL,
    old_values JSONB,
    new_values JSONB,
    user_id VARCHAR(255),
    timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS season2.prize_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    category_name VARCHAR(255) NOT NULL UNIQUE,
    total_quantity INTEGER NOT NULL,
    sort_order INTEGER,
    name_hi VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS season2.lottery_winners (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lottery_number INTEGER NOT NULL UNIQUE,
    ticket_sale_id UUID REFERENCES season2.ticket_sales(id) ON DELETE SET NULL,
    prize_category VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(prize_category)) > 0),
    prize_quantity INTEGER NOT NULL,
    winner_name VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(winner_name)) > 0),
    winner_contact VARCHAR(20) NOT NULL CHECK (LENGTH(TRIM(winner_contact)) > 0),
    winner_address TEXT,
    diary_number INTEGER,
    registered_at TIMESTAMPTZ DEFAULT NOW(),
    registered_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS s2_ticket_sales_purchaser_name_idx ON season2.ticket_sales (purchaser_name);
CREATE INDEX IF NOT EXISTS s2_ticket_sales_issuer_id_idx ON season2.ticket_sales (issuer_id);
CREATE INDEX IF NOT EXISTS s2_ticket_sales_diary_id_idx ON season2.ticket_sales (diary_id);
CREATE INDEX IF NOT EXISTS s2_ticket_sales_purchase_date_idx ON season2.ticket_sales (purchase_date);
CREATE INDEX IF NOT EXISTS s2_diary_allotments_status_idx ON season2.diary_allotments (status);
CREATE INDEX IF NOT EXISTS s2_diary_allotments_issuer_id_idx ON season2.diary_allotments (issuer_id);
CREATE INDEX IF NOT EXISTS s2_audit_logs_record_idx ON season2.audit_logs (table_name, record_id);
CREATE INDEX IF NOT EXISTS s2_audit_logs_timestamp_idx ON season2.audit_logs (timestamp);
CREATE INDEX IF NOT EXISTS s2_lottery_winners_prize_category_idx ON season2.lottery_winners (prize_category);

-- Triggers: updated_at (reuses public.update_updated_at_column) and audit (season2-local log)
CREATE OR REPLACE TRIGGER update_diaries_updated_at          BEFORE UPDATE ON season2.diaries          FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE TRIGGER update_issuers_updated_at          BEFORE UPDATE ON season2.issuers          FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE TRIGGER update_diary_allotments_updated_at BEFORE UPDATE ON season2.diary_allotments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE TRIGGER update_ticket_sales_updated_at     BEFORE UPDATE ON season2.ticket_sales     FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE TRIGGER update_lottery_winners_updated_at  BEFORE UPDATE ON season2.lottery_winners  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION season2.audit_trigger_function()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO season2.audit_logs (table_name, record_id, action, new_values, user_id)
        VALUES (TG_TABLE_NAME, NEW.id, 'INSERT', to_jsonb(NEW), COALESCE(auth.uid()::text, current_user));
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        INSERT INTO season2.audit_logs (table_name, record_id, action, old_values, new_values, user_id)
        VALUES (TG_TABLE_NAME, NEW.id, 'UPDATE', to_jsonb(OLD), to_jsonb(NEW), COALESCE(auth.uid()::text, current_user));
        RETURN NEW;
    ELSE
        INSERT INTO season2.audit_logs (table_name, record_id, action, old_values, user_id)
        VALUES (TG_TABLE_NAME, OLD.id, 'DELETE', to_jsonb(OLD), COALESCE(auth.uid()::text, current_user));
        RETURN OLD;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = season2, public;

CREATE OR REPLACE TRIGGER audit_ticket_sales     AFTER INSERT OR UPDATE OR DELETE ON season2.ticket_sales     FOR EACH ROW EXECUTE FUNCTION season2.audit_trigger_function();
CREATE OR REPLACE TRIGGER audit_diary_allotments AFTER INSERT OR UPDATE OR DELETE ON season2.diary_allotments FOR EACH ROW EXECUTE FUNCTION season2.audit_trigger_function();
CREATE OR REPLACE TRIGGER audit_issuers          AFTER INSERT OR UPDATE OR DELETE ON season2.issuers          FOR EACH ROW EXECUTE FUNCTION season2.audit_trigger_function();
CREATE OR REPLACE TRIGGER audit_lottery_winners  AFTER INSERT OR UPDATE OR DELETE ON season2.lottery_winners  FOR EACH ROW EXECUTE FUNCTION season2.audit_trigger_function();

-- Seed: same structure as Season 1
INSERT INTO season2.diaries (diary_number, ticket_start_range, ticket_end_range, total_tickets, expected_amount)
SELECT n,
       CASE WHEN n = 1819 THEN 39997 ELSE (n - 1) * 22 + 1 END,
       CASE WHEN n = 1819 THEN 39999 ELSE n * 22 END,
       CASE WHEN n = 1819 THEN 3 ELSE 22 END,
       CASE WHEN n = 1819 THEN 1500.00 ELSE 11000.00 END
FROM generate_series(1, 1819) AS n
ON CONFLICT (diary_number) DO NOTHING;

-- Season 2 prizes are NOT last year's list. This seeds the 7 vehicle prizes from
-- the coupon; the full 35-prize list (617 prizes) is in 2026-11-29b_season2_prizes_and_issuers.sql
-- – run that file after this one. Prizes can also be managed in the app (Winners -> Manage prizes).
-- Runs once (tracked in setup_flags) so later edits in the app are never overwritten.
ALTER TABLE season2.prize_categories ADD COLUMN IF NOT EXISTS cash_option VARCHAR(100);
CREATE TABLE IF NOT EXISTS backup_20261129.setup_flags (flag TEXT PRIMARY KEY, done_at TIMESTAMPTZ DEFAULT NOW());

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM backup_20261129.setup_flags WHERE flag = 'season2_prizes_from_coupon') THEN
    -- remove last year's copied categories (only those nobody has won in Season 2)
    DELETE FROM season2.prize_categories pc
    WHERE pc.category_name IN (SELECT category_name FROM backup_20261129.prize_seed)
      AND NOT EXISTS (SELECT 1 FROM season2.lottery_winners w WHERE w.prize_category = pc.category_name);

    INSERT INTO season2.prize_categories (category_name, name_hi, total_quantity, cash_option, sort_order) VALUES
      ('THAAR',            'थार',                 1, 'या 8 लाख',    1),
      ('WAGONR (Petrol)',  'वैगनआर (पेट्रोल)',     1, 'या 4 लाख',    2),
      ('Tractor DI (740)', 'ट्रैक्टर DI (740)',     1, 'या 4.80 लाख', 3),
      ('E-Rickshaw',       'ई-रिक्शा',             1, 'या 1.20 लाख', 4),
      ('HF Deluxe Bike',   'एचएफ डीलक्स बाइक',    5, 'या 60 हज़ार', 5),
      ('Bullet Bike',      'बुलेट बाइक',           1, 'या 1.5 लाख',  6),
      ('Electric Bike',    'इलेक्ट्रिक बाइक',       3, 'या 25 हज़ार', 7)
    ON CONFLICT (category_name) DO NOTHING;

    INSERT INTO backup_20261129.setup_flags (flag) VALUES ('season2_prizes_from_coupon');
  END IF;
END $$;

-- Season 2 starts with NO issuers: they are entered fresh in the app
-- (Diaries & issuers -> Add issuer). Last season's issuers are not copied.

-- Diary structure guards (the last diary, 1819, is the 3-ticket / Rs 1,500 exception)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 's2_diary_range_matches_count') THEN
    ALTER TABLE season2.diaries ADD CONSTRAINT s2_diary_range_matches_count
      CHECK (ticket_end_range - ticket_start_range + 1 = total_tickets);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 's2_diary_value_matches_count') THEN
    ALTER TABLE season2.diaries ADD CONSTRAINT s2_diary_value_matches_count
      CHECK (expected_amount = total_tickets * 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 's2_only_last_diary_is_short') THEN
    ALTER TABLE season2.diaries ADD CONSTRAINT s2_only_last_diary_is_short
      CHECK ((diary_number = 1819 AND total_tickets = 3) OR (diary_number < 1819 AND total_tickets = 22));
  END IF;
END $$;

-- Coupon price is fixed (Rs 500 for every ticket) and the buyer's mobile is a
-- 10-digit Indian number, matching the printed coupon and the sale form.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 's2_ticket_price_fixed') THEN
    ALTER TABLE season2.ticket_sales ADD CONSTRAINT s2_ticket_price_fixed CHECK (amount_paid = 500);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 's2_ticket_mobile_10_digits') THEN
    ALTER TABLE season2.ticket_sales ADD CONSTRAINT s2_ticket_mobile_10_digits
      CHECK (purchaser_contact ~ '^[6-9][0-9]{9}$');
  END IF;
END $$;

-- A ticket must belong to the diary that actually contains its number.
-- If diary_id is left empty it is filled in automatically (39997–39999 -> diary 1819).
CREATE OR REPLACE FUNCTION season2.ticket_matches_diary()
RETURNS TRIGGER AS $$
DECLARE
  d season2.diaries%ROWTYPE;
  holder UUID;
  holder_name TEXT;
BEGIN
  SELECT * INTO d FROM season2.diaries
  WHERE NEW.lottery_number BETWEEN ticket_start_range AND ticket_end_range;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket % is outside every diary (valid tickets are 1 to 39999).', NEW.lottery_number;
  END IF;
  IF NEW.diary_id IS NULL THEN
    NEW.diary_id := d.id;
  ELSIF NEW.diary_id <> d.id THEN
    RAISE EXCEPTION 'Ticket % belongs to diary % (tickets % to %), not the diary given.',
      NEW.lottery_number, d.diary_number, d.ticket_start_range, d.ticket_end_range;
  END IF;

  -- Double verification: the issuer must be the one the diary is allotted to.
  SELECT da.issuer_id, i.issuer_name INTO holder, holder_name
  FROM season2.diary_allotments da
  JOIN season2.issuers i ON i.id = da.issuer_id
  WHERE da.diary_id = d.id AND da.status <> 'returned'
  LIMIT 1;
  IF holder IS NULL THEN
    RAISE EXCEPTION 'Diary % is not allotted to any issuer. Allot it before recording ticket %.',
      d.diary_number, NEW.lottery_number;
  END IF;
  IF NEW.issuer_id IS NULL THEN
    NEW.issuer_id := holder;
  ELSIF NEW.issuer_id <> holder THEN
    RAISE EXCEPTION 'Diary % is allotted to %. Ticket % must be recorded under that issuer.',
      d.diary_number, TRIM(holder_name), NEW.lottery_number;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = season2, public;

CREATE OR REPLACE TRIGGER ticket_matches_diary
  BEFORE INSERT OR UPDATE OF lottery_number, diary_id, issuer_id ON season2.ticket_sales
  FOR EACH ROW EXECUTE FUNCTION season2.ticket_matches_diary();

-- Canonical views for season2 (identical logic to public)
CREATE OR REPLACE VIEW season2.diary_overview WITH (security_invoker = true) AS
WITH ranked AS (
  SELECT da.*,
         ROW_NUMBER() OVER (
           PARTITION BY da.diary_id
           ORDER BY CASE da.status WHEN 'paid' THEN 1 WHEN 'fully_sold' THEN 2 WHEN 'allotted' THEN 3 ELSE 4 END,
                    da.updated_at DESC
         ) AS rn
  FROM season2.diary_allotments da
), sales AS (
  SELECT diary_id, COUNT(*) AS tickets_sold, COALESCE(SUM(amount_paid), 0) AS tickets_value
  FROM season2.ticket_sales GROUP BY diary_id
)
SELECT d.id AS diary_id, d.diary_number, d.ticket_start_range, d.ticket_end_range,
       d.total_tickets, d.expected_amount,
       r.id AS allotment_id, r.issuer_id, i.issuer_name, i.contact_number AS issuer_contact,
       r.allotment_date, r.notes, r.updated_at AS status_updated_at,
       COALESCE(r.status::text, 'available') AS status,
       CASE WHEN r.status = 'paid' THEN d.expected_amount ELSE 0 END AS amount_collected,
       CASE WHEN r.status IN ('allotted', 'fully_sold') THEN d.expected_amount ELSE 0 END AS amount_pending,
       COALESCE(s.tickets_sold, 0) AS tickets_sold,
       COALESCE(s.tickets_value, 0) AS tickets_value
FROM season2.diaries d
LEFT JOIN ranked r ON r.diary_id = d.id AND r.rn = 1
LEFT JOIN season2.issuers i ON i.id = r.issuer_id
LEFT JOIN sales s ON s.diary_id = d.id;

CREATE OR REPLACE VIEW season2.season_stats WITH (security_invoker = true) AS
SELECT
  SUM(o.total_tickets)::int                                           AS total_tickets,
  COUNT(*)::int                                                       AS total_diaries,
  (SELECT COUNT(*) FROM season2.ticket_sales)::int                    AS tickets_sold,
  (SELECT COALESCE(SUM(amount_paid), 0) FROM season2.ticket_sales)    AS tickets_value,
  COUNT(*) FILTER (WHERE o.status = 'available')::int                 AS diaries_available,
  COUNT(*) FILTER (WHERE o.status = 'allotted')::int                  AS diaries_allotted,
  COUNT(*) FILTER (WHERE o.status = 'fully_sold')::int                AS diaries_fully_sold,
  COUNT(*) FILTER (WHERE o.status = 'paid')::int                      AS diaries_paid,
  COUNT(*) FILTER (WHERE o.status = 'returned')::int                  AS diaries_returned,
  COALESCE(SUM(o.amount_collected), 0)                                AS amount_collected,
  COALESCE(SUM(o.amount_pending), 0)                                  AS amount_pending,
  COALESCE(SUM(o.expected_amount), 0)                                 AS total_potential,
  (SELECT COUNT(*) FROM season2.issuers)::int                         AS total_issuers,
  (SELECT COUNT(*) FROM season2.lottery_winners)::int                 AS winners_declared,
  (SELECT COALESCE(SUM(total_quantity), 0) FROM season2.prize_categories)::int AS total_prizes
FROM season2.diary_overview o;

CREATE OR REPLACE VIEW season2.issuer_summary WITH (security_invoker = true) AS
WITH t AS (
  SELECT issuer_id, COUNT(*) AS tickets_sold, COALESCE(SUM(amount_paid), 0) AS tickets_value
  FROM season2.ticket_sales GROUP BY issuer_id
)
SELECT i.id AS issuer_id, i.issuer_name, i.contact_number, i.address,
       COUNT(o.diary_id) FILTER (WHERE o.status <> 'returned')::int             AS diaries_held,
       COUNT(o.diary_id) FILTER (WHERE o.status = 'paid')::int                   AS diaries_paid,
       COUNT(o.diary_id) FILTER (WHERE o.status IN ('allotted','fully_sold'))::int AS diaries_pending,
       COALESCE(MAX(t.tickets_sold), 0)::int                                     AS tickets_sold,
       COALESCE(MAX(t.tickets_value), 0)                                         AS tickets_value,
       COALESCE(SUM(o.amount_collected), 0)                                      AS amount_collected,
       COALESCE(SUM(o.amount_pending), 0)                                        AS amount_pending,
       CASE WHEN COALESCE(SUM(o.amount_collected + o.amount_pending), 0) > 0
            THEN ROUND(SUM(o.amount_collected) * 100.0 / SUM(o.amount_collected + o.amount_pending), 1)
            ELSE 0 END                                                           AS collection_pct
FROM season2.issuers i
LEFT JOIN season2.diary_overview o ON o.issuer_id = i.id
LEFT JOIN t ON t.issuer_id = i.id
GROUP BY i.id, i.issuer_name, i.contact_number, i.address;

CREATE OR REPLACE VIEW season2.prize_summary WITH (security_invoker = true) AS
SELECT pc.id, pc.category_name, pc.name_hi, pc.total_quantity, COALESCE(pc.sort_order, 999) AS sort_order,
       COUNT(w.id)::int AS winners_count,
       (pc.total_quantity - COUNT(w.id))::int AS remaining,
       pc.cash_option
FROM season2.prize_categories pc
LEFT JOIN season2.lottery_winners w ON w.prize_category = pc.category_name
GROUP BY pc.id, pc.category_name, pc.name_hi, pc.total_quantity, pc.sort_order, pc.cash_option;

-- A prize that has winners can't be renamed or deleted (winners are linked by name).
CREATE OR REPLACE FUNCTION season2.protect_awarded_prize()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM season2.lottery_winners WHERE prize_category = OLD.category_name) THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Prize "%" already has winners and cannot be deleted.', OLD.category_name;
    ELSIF NEW.category_name <> OLD.category_name THEN
      RAISE EXCEPTION 'Prize "%" already has winners and cannot be renamed.', OLD.category_name;
    ELSIF NEW.total_quantity < (SELECT COUNT(*) FROM season2.lottery_winners WHERE prize_category = OLD.category_name) THEN
      RAISE EXCEPTION 'Prize "%" already has more winners than %.', OLD.category_name, NEW.total_quantity;
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SET search_path = season2, public;

CREATE OR REPLACE TRIGGER protect_awarded_prize
  BEFORE UPDATE OR DELETE ON season2.prize_categories
  FOR EACH ROW EXECUTE FUNCTION season2.protect_awarded_prize();

-- Access: signed-in staff can do everything; the public winners page (not signed in)
-- can only read winners and prizes. Ticket buyers' details are NOT public in Season 2.
GRANT USAGE ON SCHEMA season2 TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA season2 TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA season2 TO authenticated, service_role;
GRANT SELECT ON season2.lottery_winners, season2.prize_categories, season2.prize_summary TO anon;

ALTER TABLE season2.diaries          ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.issuers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.diary_allotments ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.ticket_sales     ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.audit_logs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.prize_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE season2.lottery_winners  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS staff_all ON season2.diaries;
CREATE POLICY staff_all ON season2.diaries          FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.issuers;
CREATE POLICY staff_all ON season2.issuers          FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.diary_allotments;
CREATE POLICY staff_all ON season2.diary_allotments FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.ticket_sales;
CREATE POLICY staff_all ON season2.ticket_sales     FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.audit_logs;
CREATE POLICY staff_all ON season2.audit_logs       FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.prize_categories;
CREATE POLICY staff_all ON season2.prize_categories FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS staff_all ON season2.lottery_winners;
CREATE POLICY staff_all ON season2.lottery_winners  FOR ALL TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS public_read ON season2.lottery_winners;
CREATE POLICY public_read ON season2.lottery_winners  FOR SELECT TO anon USING (true);
DROP POLICY IF EXISTS public_read ON season2.prize_categories;
CREATE POLICY public_read ON season2.prize_categories FOR SELECT TO anon USING (true);

-- Live updates for the public winners screen
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                     WHERE pubname = 'supabase_realtime' AND schemaname = 'season2' AND tablename = 'lottery_winners') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE season2.lottery_winners;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. LOCK SEASON 1 (read-only archive)
--    Runs last, after the Season 1 fixes above. Any insert/update/delete on
--    Season 1 data is rejected by the database, whatever the app does.
--    (audit_logs is not locked so it can never block a trigger.)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_archived_season_writes()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Season 1 is archived and read-only. Make changes in the current season.'
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['diaries','issuers','diary_allotments','ticket_sales','lottery_winners','prize_categories']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS season_archived_readonly ON public.%I', t);
    EXECUTE format('CREATE TRIGGER season_archived_readonly BEFORE INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH STATEMENT EXECUTE FUNCTION public.block_archived_season_writes()', t);
  END LOOP;
END $$;

-- Make PostgREST pick up the new schema/views immediately
NOTIFY pgrst, 'reload schema';

COMMIT;

-- =====================================================================
-- TEMPORARILY UNLOCK SEASON 1 (e.g. an approved correction), then re-run section 3:
--   DO $$ DECLARE t TEXT; BEGIN FOREACH t IN ARRAY ARRAY['diaries','issuers','diary_allotments','ticket_sales','lottery_winners','prize_categories']
--   LOOP EXECUTE format('DROP TRIGGER IF EXISTS season_archived_readonly ON public.%I', t); END LOOP; END $$;
--
-- ROLLBACK (only if you ever need to undo):
--   (first run the UNLOCK above)
--   DROP SCHEMA season2 CASCADE;
--   DROP VIEW public.prize_summary, public.issuer_summary, public.season_stats, public.diary_overview;
--   DROP INDEX public.uniq_active_allotment_per_diary;
--   -- restore allotments exactly as they were:
--   UPDATE public.diary_allotments da SET status = b.status, amount_collected = b.amount_collected, notes = b.notes
--   FROM backup_20261129.diary_allotments b WHERE b.id = da.id;
-- =====================================================================
