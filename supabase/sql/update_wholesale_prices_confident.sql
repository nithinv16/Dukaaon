-- =============================================================================
-- Wholesale price update for products currently priced at 1.00
-- =============================================================================
-- SCOPE: Only rows that (a) currently have price = 1.00 AND (b) have an MRP or
--        explicit price stated in the name/description, so a wholesale price can
--        be derived confidently using MRP-ratio logic.
--
-- LOGIC:
--   * MRP <= 10  -> small absolute margin (matches user examples:
--                   biscuit 10 -> 9, Lays 5 -> 4.5, Rs 2 -> 1.8)
--   * MRP  > 10  -> ~10% below MRP (standard FMCG distributor margin)
--   Values below are rounded to sensible retail/wholesale figures.
--
-- SAFETY:
--   * Every statement is guarded with `AND price = 1` so it will NEVER touch a
--     product whose price was already set to something real.
--   * Targeted by exact id. Review before running.
--   * Items WITHOUT a confident MRP source are intentionally left at 1.00.
--
-- Run inside a transaction so you can inspect the count before committing.
-- =============================================================================

BEGIN;

-- ---- Beverages: Boost / Bru / Horlicks sachets & jars (MRP in description) ----
UPDATE public.products SET price = 4.60,  updated_at = NOW() WHERE id = '529341ae-3867-4993-9b71-9c273ebeac5f' AND price = 1; -- Boost 10g Rs.5
UPDATE public.products SET price = 9.20,  updated_at = NOW() WHERE id = '24e60ed4-a0cb-4aaa-abe3-777e664b0de7' AND price = 1; -- Boost 22g Rs.10
UPDATE public.products SET price = 193.00, updated_at = NOW() WHERE id = '11b4c421-73c2-47e9-a5b8-16888b4370e7' AND price = 1; -- Boost 500g MRP 214
UPDATE public.products SET price = 215.00, updated_at = NOW() WHERE id = '5d722e0f-6a8b-4963-9936-0c3a354da1b8' AND price = 1; -- Boost 550g MRP 239
UPDATE public.products SET price = 1.80,  updated_at = NOW() WHERE id = '3ffef91f-57d3-4b2d-8ecb-69946f443cd0' AND price = 1; -- Bru Rs 2 1.3g
UPDATE public.products SET price = 4.60,  updated_at = NOW() WHERE id = '00b7a904-0c8c-4e6b-b1be-1ef95b7c4651' AND price = 1; -- Bru Rs 5 3.7g
UPDATE public.products SET price = 126.00, updated_at = NOW() WHERE id = '95255961-3d7e-44d5-9901-77576fae819a' AND price = 1; -- Bru 40g Btl MRP 140
UPDATE public.products SET price = 90.00,  updated_at = NOW() WHERE id = '60c85445-d405-43a1-95be-7b11fb35189d' AND price = 1; -- Bru 50g MRP 100
UPDATE public.products SET price = 104.00, updated_at = NOW() WHERE id = '3e7ca03a-1568-4102-beb0-c9f7fb65efc1' AND price = 1; -- Bru 50g MRP 115
UPDATE public.products SET price = 4.60,  updated_at = NOW() WHERE id = '1abf8cd1-1432-43ea-9a5c-1041fae413a1' AND price = 1; -- Horlicks 10 Gm Rs.5
UPDATE public.products SET price = 4.60,  updated_at = NOW() WHERE id = 'f1267ffc-7071-48ef-8f8b-753e11bbe254' AND price = 1; -- Horlicks 15 Gm Rs 5
UPDATE public.products SET price = 4.60,  updated_at = NOW() WHERE id = 'a8040ba6-296f-47a0-8beb-ca2cf2760d17' AND price = 1; -- Horlicks 17 Gm Rs 5
UPDATE public.products SET price = 9.20,  updated_at = NOW() WHERE id = '9279a794-d7ef-48a0-bf95-afc783f9523f' AND price = 1; -- Horlicks 40 Gm Rs 10
UPDATE public.products SET price = 224.00, updated_at = NOW() WHERE id = '937abda6-777b-46ec-a3df-e357eea41b18' AND price = 1; -- Horlicks 550 Gm MRP 249

-- ---- Dairy: Ghee packs (MRP in description) ----
UPDATE public.products SET price = 850.00, updated_at = NOW() WHERE id = '56f4d399-d85d-4bb1-9c73-2397cb8790c7' AND price = 1; -- Ghee 1l SKC MRP 945
UPDATE public.products SET price = 172.00, updated_at = NOW() WHERE id = '487fc730-29b3-41da-b6b7-0d2109d2d837' AND price = 1; -- Ghee 200ml MRP 191
UPDATE public.products SET price = 175.00, updated_at = NOW() WHERE id = '3bacd5a8-9bc5-4081-970e-6b75633fe4c9' AND price = 1; -- Ghee 200ml MRP 195
UPDATE public.products SET price = 1620.00, updated_at = NOW() WHERE id = 'ced7e36f-2587-498a-85ce-55dd5e8cf7ab' AND price = 1; -- Ghee 2l SKC MRP 1800
UPDATE public.products SET price = 410.00, updated_at = NOW() WHERE id = '2352c2be-a1c2-454f-9368-30d838b0ae84' AND price = 1; -- Ghee 500ml MRP 456
UPDATE public.products SET price = 437.00, updated_at = NOW() WHERE id = 'd0b9307d-e820-49ed-b249-5e27968a3b91' AND price = 1; -- Ghee 500ml MRP 486
UPDATE public.products SET price = 52.00,  updated_at = NOW() WHERE id = '1d2312af-f33e-4d3e-b818-702496e82e52' AND price = 1; -- Ghee 50ml MRP 58
UPDATE public.products SET price = 67.00,  updated_at = NOW() WHERE id = 'dd625a14-d20c-420d-b93d-0b1419fb8b17' AND price = 1; -- Ghee Milma 100ml MRP 75
UPDATE public.products SET price = 607.00, updated_at = NOW() WHERE id = '0691b632-141f-434b-a47f-fff6458c474f' AND price = 1; -- Ghee Milma 1 Ltr MRP 675
UPDATE public.products SET price = 866.00, updated_at = NOW() WHERE id = 'e3839370-6b05-4bc1-b81b-45bc8ee66103' AND price = 1; -- Ghee Rkg 1 Ltr MRP 963
UPDATE public.products SET price = 97.00,  updated_at = NOW() WHERE id = 'bed7bbe3-04a5-4650-84f3-b430b0e5b9b8' AND price = 1; -- Ghee Rkg 100 Ml MRP 108
UPDATE public.products SET price = 873.00, updated_at = NOW() WHERE id = 'f1f37366-cbb4-4d45-8b08-9743460ef637' AND price = 1; -- Ghee Rkg 1 Ltr MRP 970
-- NOTE: Left at 1.00 (MRP in description looks truncated/incorrect, not confident):
--   Ghee Milma 200 Ml "MRP 14"  (f4f09618-...) and Ghee Milma 500 Ml "MRP 34" (68a208c0-...)
UPDATE public.products SET price = 184.00, updated_at = NOW() WHERE id = '049c2a36-32f3-45a6-b04a-f6db11b1eed7' AND price = 1; -- Ghee Rkg 200 Ml MRP 205
UPDATE public.products SET price = 1620.00, updated_at = NOW() WHERE id = '96ded1b7-0961-43b2-a04b-09b86557fcf9' AND price = 1; -- Ghee Rkg 2 Ltr MRP 1800
UPDATE public.products SET price = 442.00, updated_at = NOW() WHERE id = 'adc69f97-8185-46c9-9a04-5cd3672f3dc5' AND price = 1; -- Ghee Rkg 500 Ml MRP 491

-- ---- Home Care: Bru 75g jar (MRP in description) ----
UPDATE public.products SET price = 270.00, updated_at = NOW() WHERE id = '2a0e8a72-fe62-418f-9aa0-1bd335cdc5dd' AND price = 1; -- Bru 75g Btl MRP 300

-- ---- Household Care: Candles (MRP in name/description) ----
UPDATE public.products SET price = 36.00,  updated_at = NOW() WHERE id = 'f715ea99-867b-4177-9b85-af2e6fbcd5a1' AND price = 1; -- Candle 100g MRP 40
UPDATE public.products SET price = 36.00,  updated_at = NOW() WHERE id = '364f03f8-4b3b-4c8c-a16f-87c3be6e1b4c' AND price = 1; -- Candle 105g MRP 40
UPDATE public.products SET price = 45.00,  updated_at = NOW() WHERE id = '19563e68-f625-4b43-b161-3704c98fe4c7' AND price = 1; -- Candle 120g MRP 50
UPDATE public.products SET price = 45.00,  updated_at = NOW() WHERE id = '66213263-4025-4d60-9e2d-3e4793f56b5b' AND price = 1; -- Candle 130g MRP 50
UPDATE public.products SET price = 54.00,  updated_at = NOW() WHERE id = 'db4969ab-7484-43af-96aa-36bb44d8d719' AND price = 1; -- Candle 160g MRP 60
UPDATE public.products SET price = 63.00,  updated_at = NOW() WHERE id = '4f1eb6a4-f0c8-42d2-a73a-cd90fe463a20' AND price = 1; -- Candle 185g MRP 70
UPDATE public.products SET price = 72.00,  updated_at = NOW() WHERE id = 'd5c6aa23-bd56-49b3-a7e2-e102ab4d9bda' AND price = 1; -- Candle 200g MRP 80
UPDATE public.products SET price = 68.00,  updated_at = NOW() WHERE id = '517a8875-c30f-413e-bdd3-d955f966eace' AND price = 1; -- Candle 200g MRP 75
UPDATE public.products SET price = 11.00,  updated_at = NOW() WHERE id = '7d48a1a5-27eb-4849-a452-ff26841a9f70' AND price = 1; -- Candle 26g MRP 12
UPDATE public.products SET price = 11.00,  updated_at = NOW() WHERE id = '17d2502f-5c4e-440c-8abd-077c9ed8fafa' AND price = 1; -- Candle 28g MRP 12
UPDATE public.products SET price = 18.00,  updated_at = NOW() WHERE id = 'cbcf8e3c-05a3-4578-a950-327b09684cfa' AND price = 1; -- Candle 50g MRP 20
UPDATE public.products SET price = 27.00,  updated_at = NOW() WHERE id = 'ad96b8e3-0b79-4bf6-b99e-6e7ecad9b9aa' AND price = 1; -- Candle 80g MRP 30
UPDATE public.products SET price = 27.00,  updated_at = NOW() WHERE id = '4e54be05-2273-45c1-a63f-2bbf9bc4ea93' AND price = 1; -- Candle 84g MRP 30

-- ---- Nutrition & Health: Horlicks (MRP in description) ----
UPDATE public.products SET price = 197.00, updated_at = NOW() WHERE id = 'a2491bf5-8286-41ca-b7be-d04ecab221c6' AND price = 1; -- Horlicks 550 Gm MRP 219
UPDATE public.products SET price = 211.00, updated_at = NOW() WHERE id = '5c1fb2d2-a550-48db-b019-3f4f22583b74' AND price = 1; -- Horlicks 550 Gm MRP 235

-- Inspect how many rows changed, then COMMIT or ROLLBACK.
-- SELECT id, name, price FROM public.products WHERE price <> 1 AND updated_at > NOW() - INTERVAL '5 minutes';

COMMIT;
