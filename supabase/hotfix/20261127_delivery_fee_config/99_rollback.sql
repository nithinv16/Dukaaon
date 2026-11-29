-- Undo 01_apply.sql. The app falls back to its built-in formula when
-- quote_delivery_fee does not exist, so carts keep working.
BEGIN;
DROP FUNCTION IF EXISTS public.quote_delivery_fee(uuid[], numeric, integer);
DELETE FROM public.app_config WHERE key = 'delivery_fee';
UPDATE public.cart_nudges SET is_active = true, updated_at = now() WHERE nudge_id = 'min-order-value';
COMMIT;
