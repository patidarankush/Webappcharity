-- =====================================================================
-- Season 2 – (1) full prize list from the Season 2 poster (617 prizes, 35 types)
--            (2) remove last season's issuers that were copied into Season 2
-- Draw: 22 January 2027
--
-- Run in Supabase Dashboard -> SQL Editor (paste the whole file, Run).
-- Safe to re-run:
--   * prizes: inserts missing ones and corrects quantity / Hindi name / order of
--     these 35; prizes you added yourself are left alone.
--   * issuers: removes only Season 2 issuers that match a Season 1 issuer
--     (same name + phone) AND have no diary, sale or winner in Season 2.
--     Issuers you have entered or already used in Season 2 are never touched.
-- =====================================================================

INSERT INTO season2.prize_categories (category_name, name_hi, total_quantity, cash_option, sort_order) VALUES
  -- Vehicles (with cash alternative)
  ('THAAR',                   'थार',                         1,   'या 8 लाख',    1),
  ('WAGONR (Petrol)',         'वैगनआर (पेट्रोल)',             1,   'या 4 लाख',    2),
  ('Tractor DI (740)',        'ट्रैक्टर DI (740)',             1,   'या 4.80 लाख', 3),
  ('E-Rickshaw',              'ई-रिक्शा',                     1,   'या 1.20 लाख', 4),
  ('HF Deluxe Bike',          'एचएफ डीलक्स बाइक',            5,   'या 60 हज़ार', 5),
  ('Bullet Bike',             'बुलेट बाइक',                   1,   'या 1.5 लाख',  6),
  ('Electric Bike',           'इलेक्ट्रिक बाइक',               3,   'या 25 हज़ार', 7),
  -- Other prizes
  ('AC (1 Ton)',              'एसी (1 टन)',                   2,   NULL, 8),
  ('Laptop',                  'लैपटॉप',                       2,   NULL, 9),
  ('32 Inch LED TV',          '32 इंच एलईडी टीवी',            3,   NULL, 10),
  ('Sofa Set',                'सोफा सेट',                     3,   NULL, 11),
  ('Godrej Almirah',          'गोदरेज अलमारी',                3,   NULL, 12),
  ('Fridge (165 L)',          'फ्रिज (165 ली.)',               3,   NULL, 13),
  ('Washing Machine',         'वाशिंग मशीन',                  3,   NULL, 14),
  ('Weighing Scale',          'तोल काटा',                     3,   NULL, 15),
  ('Dining Table Set',        'डाइनिंग टेबल सेट',             5,   NULL, 16),
  ('Sports Cycle',            'स्पोर्ट्स साईकिल',              5,   NULL, 17),
  ('Cooler',                  'कूलर',                         5,   NULL, 18),
  ('Sewing Machine',          'सिलाई मशीन',                   5,   NULL, 19),
  ('Electric Geyser',         'इलेक्ट्रिक गीज़र',              5,   NULL, 20),
  ('Kids EV Bike',            'बच्चों की EV बाईक',             5,   NULL, 21),
  ('Kids EV Car',             'बच्चों की EV कार',              5,   NULL, 22),
  ('Induction Stove',         'इंडक्शन चूल्हा',                5,   NULL, 23),
  ('Pedestal Fan (Farrata)',  'फर्राटा पंखा',                 5,   NULL, 24),
  ('Gas Stove',               'गैस चूल्हा',                   9,   NULL, 25),
  ('Battery Spray Pump',      'बैटरी स्प्रे पंप',              9,   NULL, 26),
  ('Mixer',                   'मिक्सर',                       9,   NULL, 27),
  ('Ceiling Fan',             'छत पंखा',                      9,   NULL, 28),
  ('Iron (Press)',            'प्रेस',                        9,   NULL, 29),
  ('Smart Watch',             'स्मार्ट वाच',                   9,   NULL, 30),
  ('Bhagwan Mandir',          'भगवान का मंदिर',               27,  NULL, 31),
  ('Silver Coin',             'चांदी का सिक्का',               27,  NULL, 32),
  ('Helmet',                  'हेलमेट',                       27,  NULL, 33),
  ('Wall Clock',              'दीवार घड़ी',                    201, NULL, 34),
  ('Shyam Baba Photo Frame',  'श्याम बाबा की फोटो फ्रेम',       201, NULL, 35)
ON CONFLICT (category_name) DO UPDATE
  SET name_hi        = EXCLUDED.name_hi,
      total_quantity = EXCLUDED.total_quantity,
      cash_option    = EXCLUDED.cash_option,
      sort_order     = EXCLUDED.sort_order;

-- ---------------------------------------------------------------------
-- (2) Season 2 issuers are entered fresh – remove the copied Season 1 list
-- ---------------------------------------------------------------------
DELETE FROM season2.issuers s2
WHERE EXISTS (SELECT 1 FROM public.issuers s1
              WHERE s1.issuer_name = s2.issuer_name AND s1.contact_number = s2.contact_number)
  AND NOT EXISTS (SELECT 1 FROM season2.diary_allotments a WHERE a.issuer_id = s2.id)
  AND NOT EXISTS (SELECT 1 FROM season2.ticket_sales t WHERE t.issuer_id = s2.id);

-- Check: 35 prize types, 617 prizes, and the number of Season 2 issuers left (0 if none entered yet)
SELECT (SELECT COUNT(*) FROM season2.prize_categories)           AS prize_types,
       (SELECT SUM(total_quantity) FROM season2.prize_categories) AS total_prizes,
       (SELECT COUNT(*) FROM season2.issuers)                     AS season2_issuers;
