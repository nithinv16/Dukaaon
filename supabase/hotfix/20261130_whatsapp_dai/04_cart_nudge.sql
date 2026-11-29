-- 2026-11-29 Cart banner for unconfirmed prices, switchable from the database.
-- Shown in the app cart (app/(main)/cart/index.tsx, condition 'custom' rule
-- 'price_pending') while the cart holds a product with price_review_required.
-- No close button (condition_value.dismissible = false). App builds without
-- the rule simply don't show it. Cash-on-delivery-only is enforced by the app
-- whether this banner is on or off.
--   Off: update public.cart_nudges set is_active = false where nudge_id = 'price-pending-cod';
--   On:  update public.cart_nudges set is_active = true  where nudge_id = 'price-pending-cod';
-- Title and message can be edited the same way; the English text below is
-- bundled in 8 languages (constants/translations/purchase.ts), edited text is
-- machine-translated at runtime.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.cart_nudges WHERE nudge_id = 'price-pending-cod') THEN
    RAISE EXCEPTION 'preflight: nudge price-pending-cod already exists';
  END IF;
END $$;
INSERT INTO public.cart_nudges
  (nudge_id, type, title, message, icon, priority, is_active, condition_type, condition_value,
   condition_description, storage_key, display_order)
VALUES
  ('price-pending-cod', 'warning',
   'Some prices are not confirmed yet',
   'Some items in your cart have no confirmed price yet. You pay their price on delivery, in cash. This order can only be paid by cash on delivery.',
   'alert-circle', 10, true, 'custom', '{"rule": "price_pending", "dismissible": false}'::jsonb,
   'Cart has a product with price_review_required (placeholder price). Such carts are cash on delivery only.',
   'cart_nudge_price_pending_cod', 0);
COMMIT;
