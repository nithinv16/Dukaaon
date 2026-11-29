-- Undo 04_cart_nudge.sql. (To just hide it, set is_active = false instead.)
BEGIN;
DELETE FROM public.cart_nudges WHERE nudge_id = 'price-pending-cod';
COMMIT;
