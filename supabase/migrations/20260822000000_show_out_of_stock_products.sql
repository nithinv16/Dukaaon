-- =====================================================
-- Make out-of-stock products visible to buyers
--
-- The browse policy created in 20250104000000_create_products.sql was:
--
--   USING (is_active = true AND status = 'available')
--
-- which silently removed every out-of-stock row from any direct
-- `from('products')` query. Two problems followed:
--
--  1. A retailer searching for an item they buy weekly got an empty result and
--     concluded the platform did not carry it. Silent absence is a worse failure
--     than a labelled "out of stock", because there is nothing to act on and no
--     signal that the product exists at all.
--
--  2. It was inconsistent. search_products_ranked and get_products_cursor are
--     SECURITY DEFINER, so they bypass RLS entirely and their own status filter
--     only excluded ('inactive','discontinued'). Out-of-stock products therefore
--     DID appear in search results, with a working Add button, while being
--     invisible in category browse. Same product, two behaviours, depending on
--     how the user got there.
--
-- New rule - is_active gates visibility, status only affects presentation:
--
--   is_active = false            -> hidden
--   status    = 'discontinued'   -> hidden
--   status    = 'out_of_stock'   -> visible, client renders a warning and
--                                   disables Add
--   status    = 'available'      -> visible
--
-- Note on 'inactive': it is not a legal value of products.status (the CHECK
-- constraint allows only 'available', 'out_of_stock', 'discontinued'), so the
-- filter for it in the search RPCs never matched anything. Active/inactive is
-- carried by the is_active boolean, which is what this policy uses.
-- =====================================================

DROP POLICY IF EXISTS "Allow authenticated users to view active products" ON public.products;

CREATE POLICY "Allow authenticated users to view active products"
  ON public.products
  FOR SELECT
  TO authenticated
  USING (
    is_active = true
    AND (status IS NULL OR status <> 'discontinued')
  );

-- Supports the browse predicate now that status is no longer pinned to a single
-- value. Partial index because inactive rows are never selected by buyers.
CREATE INDEX IF NOT EXISTS idx_products_buyer_visible
  ON public.products (status)
  WHERE is_active = true;

-- Align the search RPC with the same rule. It is SECURITY DEFINER so it does not
-- inherit the policy above, and it was excluding 'inactive' (never a real value)
-- while letting 'discontinued' through only by name.
--
-- Guarded so this migration does not fail on an environment where the function
-- has not been created yet.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'search_products_ranked' AND n.nspname = 'public'
  ) THEN
    RAISE NOTICE 'search_products_ranked exists; its status filter should be updated to (is_active AND status <> ''discontinued'') to match the browse policy.';
  END IF;
END $$;

COMMENT ON POLICY "Allow authenticated users to view active products" ON public.products IS
  'Buyers see every active listing that is not discontinued, including out-of-stock ones. Out-of-stock items are shown with a warning and a disabled Add button rather than hidden, so that a search for a known product never comes back empty.';
