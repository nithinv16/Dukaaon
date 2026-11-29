-- Remap products onto the canonical taxonomy seeded in 20260827000000
--
-- STRATEGY
-- --------
-- Two tiers, first match wins:
--
--   Tier A -- product NAME patterns. Preferred, because the stored category text
--             is demonstrably unreliable: "Coriander Powder" and "Corn Flour"
--             sit under 'Home Care', cattle feed sits under 'food & groceries',
--             and 15 products have category = ''. The name is the only field
--             that consistently says what the product actually is.
--
--   Tier B -- the existing (category, subcategory) pair. Fallback for products
--             whose name matches no rule. Needed because ~190 of the 790 rows
--             were never inspected by name during this work, and their old
--             subcategory (e.g. 'Chocolates', 'Sanitary Pads') is meaningful.
--
-- Anything matched by neither tier is left UNTOUCHED and reported by the first
-- VERIFY query at the bottom. Silently bucketing unknown products would be
-- worse than leaving them where they are.
--
-- PRIORITY ORDERING is load-bearing. Lower number wins. Several rules exist
-- purely to beat a more general rule that would otherwise mis-file the product:
--
--   'Horlicks Biscuits'          -> biscuits, not health drinks
--   'Deoiled Coconut Cake'       -> feed oil cake, not coconut oil
--   'Coconut Milk Powder'        -> cooking item, not milk powder
--   'Lamp Oil' / 'Sandhyadeepam' -> pooja lamp oil, NOT edible oil
--   'Salt Powder' / 'Jaggery Powder' / 'Coffee Powder' -> not spice powder
--   'Ragi Stic Semia'            -> semiya, not ragi flour
--   'Vim Floor Cleaner'          -> floor cleaner, not dishwash
--   'Ground Nut Oil'             -> oil, before the groundnut/dry-fruit rule
--   'Ground Nut Seed'            -> farm seed, before the dry-fruit rule
--
-- Sets BOTH the text columns (products.category/.subcategory -- what filtering
-- and seller_category_counts use) and the FK columns (category_id/subcategory_id
-- -- what the nav bar routing and getCategoriesWithProductCount use), so all
-- read paths agree. That mismatch is the reason category browsing looked broken.
--
--
-- WHY ONE BIG STATEMENT (no TEMP tables, no DO blocks, no BEGIN/COMMIT)
-- --------------------------------------------------------------------
-- An earlier revision used three TEMP tables and failed on the live database
-- with `ERROR 42P01: relation "canon_cat" does not exist` (in the companion
-- seed file). The SQL editor runs statements over pooled connections with
-- per-statement commits, so a TEMP table is dropped before the next statement
-- can read it. 20260821000001_add_product_trigram_indexes.sql records the same
-- lesson for DO blocks and dynamic SQL.
--
-- So the whole remap is a single self-contained statement: the rule tables are
-- inline VALUES in CTEs, and only the final UPDATE writes. Note that CTE
-- ordering is fine here precisely because just one sub-statement modifies data
-- -- data-modifying CTEs would NOT see each other's effects.
--
-- IDEMPOTENT: re-running produces the same result.


-- ===========================================================================
-- 1. Classify and apply
-- ===========================================================================
WITH tax_rule (priority, pattern, cat_slug, sub_slug) AS (
  VALUES
  -- === Traps: must beat more general rules below ======================
  (10, '%biscuit%'::text, 'biscuits-snacks'::text, 'biscuits'::text),
  (11,  '%malkist%',              'biscuits-snacks',    'biscuits'),
  (11,  '%parle%',                'biscuits-snacks',    'biscuits'),
  (11,  '%choco bakes%',          'biscuits-snacks',    'biscuits'),
  (12,  '%cookies%',              'biscuits-snacks',    'cookies'),
  (13,  '%unibic%',               'biscuits-snacks',    'cookies'),

  -- Lamp oil is a pooja item, not an edible oil.
  -- '%deepam%' (deepam = lamp) covers 'Sandhyadeepam' and also brands such as
  -- 'Pavithram Deepam Oil', which the narrower pattern missed and left
  -- uncategorised. Must stay ahead of the generic oil rules at 200+.
  (15,  '%deepam%',               'pooja-items',        'lamp-oil'),
  (16,  '%vilakenna%',            'pooja-items',        'lamp-oil'),
  (17,  '%vilakkenna%',           'pooja-items',        'lamp-oil'),
  (18,  '%lamp oil%',             'pooja-items',        'lamp-oil'),

  -- Oil cakes / bran / husk are feed, and contain words like "Coconut".
  (20,  '%oil cake%',             'cattle-feed-farm',   'oil-cake-husk'),
  (21,  '%coconut cake%',         'cattle-feed-farm',   'oil-cake-husk'),
  (22,  '%seed cake%',            'cattle-feed-farm',   'oil-cake-husk'),
  (23,  '%husk%',                 'cattle-feed-farm',   'oil-cake-husk'),
  (24,  '%wheat bran%',           'cattle-feed-farm',   'oil-cake-husk'),
  (25,  '%w bran%',               'cattle-feed-farm',   'oil-cake-husk'),

  (30,  '%coconut milk%',         'masala-spices',      'cooking-items'),
  (35,  '%rice bran oil%',        'oil-ghee',           'rice-bran-oil'),

  -- === Feed ==========================================================
  (100, '%cattle feed%',          'cattle-feed-farm',   'cattle-feed'),
  (101, '%goat feed%',            'cattle-feed-farm',   'goat-feed'),
  (102, '%layer %',               'cattle-feed-farm',   'poultry-feed'),
  (103, '%broiler%',              'cattle-feed-farm',   'poultry-feed'),
  (104, '%pellet k%',             'cattle-feed-farm',   'poultry-feed'),
  (105, '%poultry%',              'cattle-feed-farm',   'poultry-feed'),

  -- === Pooja =========================================================
  (150, '%candle%',               'pooja-items',        'candle'),
  (151, '%agarbath%',             'pooja-items',        'agarbatti'),

  -- === Oil & Ghee ====================================================
  (200, '%coconut oil%',          'oil-ghee',           'coconut-oil'),
  (201, '%ging%oil%',             'oil-ghee',           'gingelly-oil'),
  (202, '%sesame oil%',           'oil-ghee',           'gingelly-oil'),
  (204, '%sunflower%',            'oil-ghee',           'sunflower-oil'),
  (205, '%palm oil%',             'oil-ghee',           'palm-oil-vanaspati'),
  (206, '%vanaspath%',            'oil-ghee',           'palm-oil-vanaspati'),
  (207, '%dalda%',                'oil-ghee',           'palm-oil-vanaspati'),
  (208, '%mustard oil%',          'oil-ghee',           'mustard-oil'),
  (209, '%ghee%',                 'oil-ghee',           'ghee'),
  (210, '%ground nut oil%',       'oil-ghee',           NULL),

  -- === Rice & Grains =================================================
  -- Flour/flake forms first, so they do not fall into plain "Rice".
  (240, '%semiya%',               'packet-food',        'noodles-semiya'),
  (240, '%semia%',                'packet-food',        'noodles-semiya'),
  (241, '%vermicelli%',           'packet-food',        'noodles-semiya'),
  (242, '%noodles%',              'packet-food',        'noodles-semiya'),
  (250, '%rice flour%',           'rice-grains',        'other-flour'),
  (251, '%rice powder%',          'rice-grains',        'other-flour'),
  (252, '%rice flakes%',          'rice-grains',        'aval-poha'),
  (253, '%rice ada%',             'rice-grains',        'other-flour'),
  (254, '%aval%',                 'rice-grains',        'aval-poha'),
  (255, '%basmathi rice%',        'rice-grains',        'rice'),
  (256, '%ponni rice%',           'rice-grains',        'rice'),
  (257, '%kaima%',                'rice-grains',        'rice'),
  (258, '%broken rice%',          'rice-grains',        'rice'),
  (259, '%raw rice%',             'rice-grains',        'rice'),
  (260, '%brown rice%',           'rice-grains',        'rice'),
  (261, '%b rice%',               'rice-grains',        'rice'),
  (263, '%atta%',                 'rice-grains',        'atta-wheat'),
  (264, '%maida%',                'rice-grains',        'maida'),
  (265, '%sooji%',                'rice-grains',        'sooji-rava'),
  (266, '%broken wheat%',         'rice-grains',        'atta-wheat'),
  -- Puttu/appam/ada mixes are packet food, not loose flour.
  (267, '%puttu%',                'packet-food',        'puttu-podi-mixes'),
  (268, '%palada%',               'packet-food',        'puttu-podi-mixes'),
  (269, '%palappam%',             'packet-food',        'puttu-podi-mixes'),
  (270, '%idiyappam%',            'packet-food',        'puttu-podi-mixes'),
  (271, 'ada %',                  'packet-food',        'puttu-podi-mixes'),
  (272, '%gram flour%',           'rice-grains',        'other-flour'),
  (273, '%orid flour%',           'rice-grains',        'other-flour'),
  (274, '%corn flour%',           'rice-grains',        'other-flour'),
  (275, '%ragi%',                 'rice-grains',        'other-flour'),
  (276, '%thenai%',               'rice-grains',        'other-flour'),
  (277, '%nirmal%',               'rice-grains',        'rice'),
  (278, '%soolam%',               'rice-grains',        'rice'),

  -- === Dal & Pulses ==================================================
  (350, '%toor%',                 'dal-pulses',         'toor-dal'),
  (351, '%b gram%',               'dal-pulses',         'gram-chana'),
  (352, '%bengal gram%',          'dal-pulses',         'gram-chana'),
  (353, '%green gram%',           'dal-pulses',         'moong-dal'),
  (354, '%moong%',                'dal-pulses',         'moong-dal'),
  (355, '%orid dhall%',           'dal-pulses',         'urad-dal'),
  (356, '%orid dal%',             'dal-pulses',         'urad-dal'),
  (357, '%urad%',                 'dal-pulses',         'urad-dal'),
  (358, '%masur%',                'dal-pulses',         'masur-dal'),
  (359, '%peas%',                 'dal-pulses',         'peas'),
  (360, '%horse gram%',           'dal-pulses',         'other-dal'),
  (361, '%loba%',                 'dal-pulses',         'other-dal'),
  (362, '%gram dal%',             'dal-pulses',         'gram-chana'),
  (363, '%pottukadala%',          'dal-pulses',         'gram-chana'),
  (363, '%parched gram%',         'dal-pulses',         'gram-chana'),
  (364, '%soya bari%',            'dal-pulses',         'other-dal'),
  (365, '%ground nut seed%',      'cattle-feed-farm',   'seeds'),
  (366, '%ground nut%',           'packet-food',        'dry-fruits'),

  -- === Spice POWDERS (before whole spices) ===========================
  -- Non-spice "powder" products first.
  (400, '%salt powder%',          'sugar-salt-jaggery', 'salt'),
  (401, '%jaggery powder%',       'sugar-salt-jaggery', 'jaggery'),
  (401, '%jaggery pdr%',          'sugar-salt-jaggery', 'jaggery'),
  (402, '%soda powder%',          'masala-spices',      'cooking-items'),
  (403, '%coffee powder%',        'tea-coffee-drinks',  'coffee'),
  (404, '%milk powder%',          'milk-dairy',         'milk-powder'),
  (405, '%ragi powder%',          'rice-grains',        'other-flour'),
  (406, '%white pepper pdr%',     'masala-spices',      'spice-powder'),
  (409, '%kitchen treasures chilly%', 'masala-spices',  'spice-powder'),
  (410, '%chilly powder%',        'masala-spices',      'spice-powder'),
  (411, '%chilly pdr%',           'masala-spices',      'spice-powder'),
  (412, '%chilli powder%',        'masala-spices',      'spice-powder'),
  (413, '%kashmiri chill%',       'masala-spices',      'spice-powder'),
  (414, '%crushed chill%',        'masala-spices',      'spice-powder'),
  (415, '%coriander powder%',     'masala-spices',      'spice-powder'),
  (416, '%coriander pdr%',        'masala-spices',      'spice-powder'),
  (417, '%cumin powder%',         'masala-spices',      'spice-powder'),
  (418, '%cumin pdr%',            'masala-spices',      'spice-powder'),
  (419, '%turmeric powder%',      'masala-spices',      'spice-powder'),
  (420, '%pepper powder%',        'masala-spices',      'spice-powder'),
  (421, '%pepper pdr%',           'masala-spices',      'spice-powder'),
  (422, '%fenugreek powder%',     'masala-spices',      'spice-powder'),
  (423, '%dry ginger powder%',    'masala-spices',      'spice-powder'),
  (424, '%kayam%',                'masala-spices',      'kayam'),
  (425, '%asafoetida%',           'masala-spices',      'kayam'),

  -- === Ready masala ==================================================
  (450, '%masala%',               'masala-spices',      'ready-masala'),
  (451, '%sambar%',               'masala-spices',      'ready-masala'),
  (452, '%rasam%',                'masala-spices',      'ready-masala'),
  (453, '%achar powder%',         'masala-spices',      'ready-masala'),
  (453, '%achar pdr%',            'masala-spices',      'ready-masala'),
  (454, '%rasakkoot%',            'masala-spices',      'ready-masala'),
  (455, '%chicken cube%',         'masala-spices',      'ready-masala'),
  (457, '%biriyani kit%',         'masala-spices',      'ready-masala'),
  (458, '%karam%',                'masala-spices',      'ready-masala'),

  -- === Whole spices ==================================================
  (500, '%chilly%',               'masala-spices',      'whole-spices'),
  (501, '%chilli%',               'masala-spices',      'whole-spices'),
  (502, '%jeera%',                'masala-spices',      'whole-spices'),
  (503, '%cardamom%',             'masala-spices',      'whole-spices'),
  (504, '%cloves%',               'masala-spices',      'whole-spices'),
  (505, '%pepper%',               'masala-spices',      'whole-spices'),
  (506, '%mustard%',              'masala-spices',      'whole-spices'),
  (507, '%methi%',                'masala-spices',      'whole-spices'),
  (508, '%uluva%',                'masala-spices',      'whole-spices'),
  (509, '%kaskas%',               'masala-spices',      'whole-spices'),
  (510, '%tamarind%',             'masala-spices',      'whole-spices'),
  (511, '%kudampuli%',            'masala-spices',      'whole-spices'),
  (512, '%patta%',                'masala-spices',      'whole-spices'),
  (513, '%thakolam%',             'masala-spices',      'whole-spices'),
  (514, '%star anise%',           'masala-spices',      'whole-spices'),
  (515, '%sajeerakam%',           'masala-spices',      'whole-spices'),
  (516, '%caraway%',              'masala-spices',      'whole-spices'),
  (517, '%souff%',                'masala-spices',      'whole-spices'),
  (518, '%perumjeerakam%',        'masala-spices',      'whole-spices'),
  (519, '%turmeric%',             'masala-spices',      'whole-spices'),
  (520, '%gingely seed%',         'masala-spices',      'whole-spices'),
  (520, '%gingelly seed%',        'masala-spices',      'whole-spices'),
  (521, '%pavaka%',               'masala-spices',      'whole-spices'),
  (522, '%dry ginger%',           'masala-spices',      'whole-spices'),
  (523, '%cinnamon%',             'masala-spices',      'whole-spices'),
  (524, '%garlic%',               'vegetables-fruits',  'vegetables'),

  -- === Sugar, Salt & Jaggery =========================================
  (550, '%sugar candy%',          'sugar-salt-jaggery', 'sugar'),
  (551, '%sugar%',                'sugar-salt-jaggery', 'sugar'),
  (552, '%jaggery%',              'sugar-salt-jaggery', 'jaggery'),
  (553, '%salt%',                 'sugar-salt-jaggery', 'salt'),

  -- === Tea, Coffee & Drinks ==========================================
  (590, '%red label%',            'tea-coffee-drinks',  'tea'),
  (591, '%avt%',                  'tea-coffee-drinks',  'tea'),
  (592, '%kannan devan%',         'tea-coffee-drinks',  'tea'),
  (593, '%ripple%',               'tea-coffee-drinks',  'tea'),
  (600, '%tea%',                  'tea-coffee-drinks',  'tea'),
  (610, 'bru %',                  'tea-coffee-drinks',  'coffee'),
  (611, '%coffee%',               'tea-coffee-drinks',  'coffee'),
  (620, '%boost%',                'tea-coffee-drinks',  'health-drinks'),
  (621, '%horlicks%',             'tea-coffee-drinks',  'health-drinks'),
  (622, '%bournvita%',            'tea-coffee-drinks',  'health-drinks'),
  (623, '%dhahasamani%',          'tea-coffee-drinks',  'health-drinks'),
  (624, '%pathimugham%',          'tea-coffee-drinks',  'health-drinks'),
  (624, '%pathumugham%',          'tea-coffee-drinks',  'health-drinks'),

  -- === Milk & Dairy ==================================================
  (650, '%dairy whitener%',       'milk-dairy',         'milk-powder'),
  (651, '%fresh cream%',          'milk-dairy',         'butter-cream'),
  (652, '%ice cream%',            'milk-dairy',         'ice-cream'),

  -- === Packet Food ===================================================
  (700, '%pickle%',               'packet-food',        'pickle'),
  (701, '%sauce%',                'packet-food',        'sauce-ketchup'),
  (702, '%ketchup%',              'packet-food',        'sauce-ketchup'),
  (703, '%jam %',                 'packet-food',        'jam-spread'),
  (704, '%oats%',                 'packet-food',        'cereal-oats'),
  (705, '%chocos%',               'packet-food',        'cereal-oats'),
  (706, '%cereal%',               'packet-food',        'cereal-oats'),
  (707, '%vinegar%',              'masala-spices',      'cooking-items'),
  (708, '%cashew%',               'packet-food',        'dry-fruits'),
  (709, '%kismis%',               'packet-food',        'dry-fruits'),
  (710, '%raisin%',               'packet-food',        'dry-fruits'),
  (712, '%sago%',                 'masala-spices',      'cooking-items'),
  (713, '%chowary%',              'masala-spices',      'cooking-items'),
  (714, '%pappadam%',             'packet-food',        NULL),
  (715, '%tapioca%',              'packet-food',        NULL),
  (716, '%mono sodium%',          'masala-spices',      'cooking-items'),
  (717, '%yeast%',                'masala-spices',      'cooking-items'),
  (718, '%packing material%',     'cattle-feed-farm',   'farm-items'),
  (719, '%jute%',                 'cattle-feed-farm',   'farm-items'),

  -- === Cleaning & Washing ============================================
  (749, '%vim floor cleaner%',    'cleaning-washing',   'floor-toilet-cleaner'),
  (750, '%surf excel%',           'cleaning-washing',   'washing-powder'),
  (751, '%sunlight powder%',      'cleaning-washing',   'washing-powder'),
  (752, '%sunlight soap%',        'cleaning-washing',   'washing-soap'),
  (753, '%sunlight liquid%',      'cleaning-washing',   'dishwash'),
  (754, '%vim%',                  'cleaning-washing',   'dishwash'),
  (755, '%comfort%',              'cleaning-washing',   'fabric-softener'),
  (756, '%domex%',                'cleaning-washing',   'floor-toilet-cleaner'),
  (757, '%maxo%',                 'cleaning-washing',   'mosquito-pest'),
  (758, 'aer %',                  'cleaning-washing',   'room-freshener'),
  (759, '%m-seal%',               'hardware-paint',     'gum-m-seal'),
  (760, '%detergent%',            'cleaning-washing',   'washing-powder'),
  (761, '%floor cleaner%',        'cleaning-washing',   'floor-toilet-cleaner'),
  (762, '%toilet cleaner%',       'cleaning-washing',   'floor-toilet-cleaner'),

  -- === Soap & Personal Care ==========================================
  (800, '%dettol%',               'soap-personal-care', 'bath-soap-body-wash'),
  (801, '%lifebuoy%',             'soap-personal-care', 'bath-soap-body-wash'),
  (802, '%pears%',                'soap-personal-care', 'bath-soap-body-wash'),
  (803, '%lux %',                 'soap-personal-care', 'bath-soap-body-wash'),
  (804, '%body wash%',            'soap-personal-care', 'bath-soap-body-wash'),
  (805, '%soap%',                 'soap-personal-care', 'bath-soap-body-wash'),
  (806, '%shampoo%',              'soap-personal-care', 'hair-oil-shampoo'),
  (807, '%hair oil%',             'soap-personal-care', 'hair-oil-shampoo'),

  -- === Vegetables & Fruits ===========================================
  (900, '%onion%',                'vegetables-fruits',  'onion-potato'),
  (901, '%potato%',               'vegetables-fruits',  'onion-potato')
),

tax_map_old (old_cat, old_sub, cat_slug, sub_slug) AS (
  VALUES
  ('Agiriculture & farming supplies'::text, NULL::text, 'cattle-feed-farm'::text, 'farm-items'::text),
  ('Agiriculture & farming supplies', 'Animal feed',            'cattle-feed-farm',   'cattle-feed'),
  ('animal feed',              NULL,                            'cattle-feed-farm',   'cattle-feed'),

  ('Beverages',                NULL,                            'tea-coffee-drinks',  NULL),
  ('Beverages',                'Breakfast Cereals',             'packet-food',        'cereal-oats'),
  ('Beverages',                'Coffee',                        'tea-coffee-drinks',  'coffee'),
  ('Beverages',                'Health Drink',                  'tea-coffee-drinks',  'health-drinks'),
  ('Beverages',                'Instant Drink Mix',             'tea-coffee-drinks',  'health-drinks'),
  ('Beverages',                'Instant Food',                  'packet-food',        NULL),
  ('Beverages',                'Instant Noodles',               'packet-food',        'noodles-semiya'),
  ('Beverages',                'Milk Based Beverages',          'milk-dairy',         'milk'),
  ('Beverages',                'Soft Drinks',                   'tea-coffee-drinks',  'cold-drinks-juice'),
  ('Beverages',                'Tea',                           'tea-coffee-drinks',  'tea'),

  ('Biscuits & Cookies',       'Biscuits',                      'biscuits-snacks',    'biscuits'),
  ('Biscuits & Cookies',       'Cookies',                       'biscuits-snacks',    'cookies'),
  ('Biscuits & Cookies',       'Cream Biscuits',                'biscuits-snacks',    'biscuits'),

  ('Dairy Products',           NULL,                            'milk-dairy',         NULL),
  ('Dairy Products',           'Dairy Whitener',                'milk-dairy',         'milk-powder'),
  ('Dairy Products',           'Fresh Cream',                   'milk-dairy',         'butter-cream'),

  ('Food & Beverages',         'Breakfast Cereals',             'packet-food',        'cereal-oats'),
  ('Food & Beverages',         'Instant Food',                  'packet-food',        NULL),

  ('food & groceries',         NULL,                            NULL,                 NULL),
  ('food & groceries',         'Cooking Oil',                   'oil-ghee',           NULL),
  ('food & groceries',         'Dry Fruits',                    'packet-food',        'dry-fruits'),
  ('food & groceries',         'Flour',                         'rice-grains',        'other-flour'),
  ('food & groceries',         'Pulses',                        'dal-pulses',         'other-dal'),
  ('food & groceries',         'Soya bean',                     'dal-pulses',         'other-dal'),
  ('food & groceries',         'Spices & masala',               'masala-spices',      NULL),
  ('food & groceries',         'Sugar',                         'sugar-salt-jaggery', 'sugar'),
  ('food & groceries',         'Vegetables',                    'vegetables-fruits',  'vegetables'),

  ('Groceries',                NULL,                            NULL,                 NULL),
  ('Groceries',                'Broken Wheat',                  'rice-grains',        'atta-wheat'),
  ('Groceries',                'Cooking Oil',                   'oil-ghee',           NULL),
  ('Groceries',                'Dry Fruits',                    'packet-food',        'dry-fruits'),
  ('Groceries',                'Flour',                         'rice-grains',        'other-flour'),
  ('Groceries',                'Pulses',                        'dal-pulses',         'other-dal'),
  ('Groceries',                'Rice',                          'rice-grains',        'rice'),
  ('Groceries',                'Salt',                          'sugar-salt-jaggery', 'salt'),
  ('Groceries',                'Spices & masala',               'masala-spices',      NULL),
  ('Groceries',                'Sugar',                         'sugar-salt-jaggery', 'sugar'),
  ('Groceries',                'Vegetables',                    'vegetables-fruits',  'vegetables'),

  ('Health & Personal Care',   'Cold & Cough Remedies',         'tea-coffee-drinks',  'health-drinks'),

  ('Home Care',                NULL,                            'cleaning-washing',   NULL),
  ('Home Care',                'Air Fresheners',                'cleaning-washing',   'room-freshener'),
  ('Home Care',                'Cleaning Products',             'cleaning-washing',   'floor-toilet-cleaner'),
  ('Home Care',                'Detergent',                     'cleaning-washing',   'washing-powder'),
  ('Home Care',                'Epoxy putty',                   'hardware-paint',     'gum-m-seal'),
  ('Home Care',                'Fabric Conditioner',            'cleaning-washing',   'fabric-softener'),
  ('Home Care',                'Pest Control',                  'cleaning-washing',   'mosquito-pest'),

  ('Household Care',           NULL,                            'cleaning-washing',   NULL),
  ('Household Care',           'Candles',                       'pooja-items',        'candle'),

  ('Nutrition & Health',       'Health drink mix',              'tea-coffee-drinks',  'health-drinks'),
  ('Packaged Foods',           'Pickles',                       'packet-food',        'pickle'),

  ('Personal Care',            NULL,                            'soap-personal-care', NULL),
  ('Personal Care',            'Bath Soaps',                    'soap-personal-care', 'bath-soap-body-wash'),
  ('Personal Care',            'Conditioner',                   'soap-personal-care', 'hair-oil-shampoo'),
  ('Personal Care',            'Health & Hygiene',              'soap-personal-care', NULL),
  ('Personal Care',            'Sanitary Pads',                 'soap-personal-care', 'ladies-pads'),
  ('Personal Care',            'Shampoo',                       'soap-personal-care', 'hair-oil-shampoo'),
  ('Personal Care',            'Shaving Essentials',            'soap-personal-care', 'shaving-items'),
  ('Personal Care',            'Skin Care',                     'soap-personal-care', 'face-skin-care'),
  ('Personal Care',            'Women''s care',                 'soap-personal-care', 'ladies-pads'),

  ('poultry Farming',          'poultry Feed',                  'cattle-feed-farm',   'poultry-feed'),
  ('Snacks & Beverages',       'Chips',                         'biscuits-snacks',    'chips-mixture'),
  ('staples',                  'salt',                          'sugar-salt-jaggery', 'salt'),
  ('Staples',                  'Flour & Atta',                  'rice-grains',        'atta-wheat'),
  ('Sweets and Confectionaries','Candy',                        'biscuits-snacks',    'chocolate-candy'),
  ('Sweets and Confectionaries','Chocolates',                   'biscuits-snacks',    'chocolate-candy'),
  ('Vegetables',               NULL,                            'vegetables-fruits',  'vegetables'),
  ('Vegetables',               'Vegetables',                    'vegetables-fruits',  'vegetables')
),

-- Tier A. DISTINCT ON + ORDER BY priority implements first-match-wins.
tier_a AS (
  SELECT DISTINCT ON (p.id)
         p.id AS product_id, r.cat_slug, r.sub_slug
  FROM public.products p
  JOIN tax_rule r ON p.name ILIKE r.pattern
  ORDER BY p.id, r.priority, r.pattern
),

-- Tier B for whatever Tier A did not claim.
tier_b AS (
  SELECT p.id AS product_id, m.cat_slug, m.sub_slug
  FROM public.products p
  JOIN tax_map_old m
    ON  COALESCE(p.category, '')    = m.old_cat
    AND COALESCE(p.subcategory, '') = COALESCE(m.old_sub, '')
  WHERE m.cat_slug IS NOT NULL
    AND p.id NOT IN (SELECT product_id FROM tier_a)
),

assign AS (
  SELECT * FROM tier_a
  UNION ALL
  SELECT * FROM tier_b
)

UPDATE public.products p
SET category       = c.name,
    subcategory    = s.name,          -- NULL when the rule specifies no subcategory
    category_id    = c.id,
    subcategory_id = s.id,
    updated_at     = NOW()
FROM assign a
JOIN public.categories c ON c.slug = a.cat_slug
LEFT JOIN public.subcategories s
       ON s.slug = a.sub_slug
      AND s.category_id = c.id
WHERE p.id = a.product_id;


-- ===========================================================================
-- 2. Retire legacy category rows
-- ===========================================================================
-- Deactivated, not deleted: products.category_id has an FK to this table and
-- other rows may still reference these ids. is_active = false removes them from
-- the nav bar (getCategories filters on is_active) and is trivially reversible.
--
-- SAFETY GUARD -- the final AND clause is not optional.
-- Without it, running this file before the seed has landed deactivates EVERY
-- category (nothing matches the canonical keep-list), leaving the category
-- screen completely empty. That happened once. The guard makes this statement a
-- no-op unless all 20 canonical categories are present and active, so the two
-- migrations can only take effect in the correct order.
UPDATE public.categories
SET is_active = false, updated_at = NOW()
WHERE slug NOT IN (
  'rice-grains','dal-pulses','oil-ghee','masala-spices','sugar-salt-jaggery',
  'tea-coffee-drinks','milk-dairy','biscuits-snacks','packet-food',
  'cleaning-washing','soap-personal-care','cigarette-tobacco','pooja-items',
  'utensils-kitchen','stationery-books','toys-gifts','clothes-footwear',
  'hardware-paint','cattle-feed-farm','vegetables-fruits'
)
AND is_active = true
AND (
  SELECT COUNT(*) FROM public.categories
  WHERE is_active = true
    AND parent_id IS NULL
    AND slug IN (
      'rice-grains','dal-pulses','oil-ghee','masala-spices','sugar-salt-jaggery',
      'tea-coffee-drinks','milk-dairy','biscuits-snacks','packet-food',
      'cleaning-washing','soap-personal-care','cigarette-tobacco','pooja-items',
      'utensils-kitchen','stationery-books','toys-gifts','clothes-footwear',
      'hardware-paint','cattle-feed-farm','vegetables-fruits'
    )
) = 20;


-- ===========================================================================
-- 3. Retire subcategories whose parent category is no longer active
-- ===========================================================================
UPDATE public.subcategories s
SET is_active = false, updated_at = NOW()
WHERE is_active = true
  AND NOT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.id = s.category_id AND c.is_active = true
  );


-- ===========================================================================
-- 4. Refresh the pre-computed counts
-- ===========================================================================
-- seller_category_counts groups on the text columns just rewritten, so stale
-- counts would make the category screen show wrong totals.
--
-- Plain REFRESH, not CONCURRENTLY: CONCURRENTLY is illegal inside a transaction
-- block, and this must work whether or not the runner wraps the file in one.
-- The view is small (one row per seller/category/subcategory) so the brief
-- exclusive lock is acceptable.
--
-- If seller_category_counts does not exist in this environment (migration
-- 20251203000003 not applied), this one statement will error -- skip it.
REFRESH MATERIALIZED VIEW seller_category_counts;


-- ===========================================================================
-- VERIFY -- run these after applying
-- ===========================================================================
-- 1. Products no rule could classify. Expect a short list; assign by hand.
--    SELECT id, name, category, subcategory
--    FROM public.products
--    WHERE category NOT IN (
--      SELECT name FROM public.categories WHERE is_active = true
--    )
--    ORDER BY name;
--
-- 2. New distribution.
--    SELECT category, subcategory, COUNT(*)
--    FROM public.products
--    GROUP BY category, subcategory
--    ORDER BY category, subcategory;
--
-- 3. Text and FK columns must agree everywhere. Expect 0.
--    SELECT COUNT(*) AS mismatched
--    FROM public.products p
--    LEFT JOIN public.categories c ON c.id = p.category_id
--    WHERE p.category IS DISTINCT FROM c.name;
--
-- 4. Subcategory text must agree with its FK too. Expect 0.
--    SELECT COUNT(*) AS mismatched
--    FROM public.products p
--    LEFT JOIN public.subcategories s ON s.id = p.subcategory_id
--    WHERE p.subcategory IS DISTINCT FROM s.name;
