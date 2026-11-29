-- Removes what 01_apply.sql added. The app falls back to newest products.
BEGIN;
DROP FUNCTION IF EXISTS public.get_trending_products(double precision, double precision, double precision, integer);
COMMIT;
