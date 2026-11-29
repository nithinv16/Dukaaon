-- =============================================================================
-- Migration: live_category_counts
-- Date: 2026-09-01
-- Purpose: Make category counts correct and cheap, and stop clients from being
--          able to trigger a full materialized-view rebuild.
--
-- THREE PROBLEMS
-- --------------
-- 1. N+1 on the client. services/dynamic/dynamicCategoryService.ts
--    getCategoriesWithProductCount() maps over every category and issues one
--    `count: 'exact', head: true` request each. Twenty categories is twenty
--    round trips to render one screen, every one of them a separate COUNT over
--    products. Replaced by the single grouped RPC below.
--
-- 2. The materialized view is permanently stale. 20251203000003 created
--    `seller_category_counts` and a `refresh_category_counts()` function, then
--    defined `trigger_category_counts_refresh()` whose entire body is `NULL`
--    with the refresh commented out — and never attached it to a table anyway.
--    Nothing has refreshed that view since the moment it was created, so
--    get_seller_category_counts has been returning counts frozen at migration
--    time. A count that is confidently wrong is worse than one that costs a
--    little to compute, so the RPC now aggregates live.
--
--    The catalogue is small enough that this is not a trade: with an index on
--    (seller_id, category, subcategory) a grouped count over a few thousand
--    rows is sub-millisecond work. If the catalogue grows by orders of
--    magnitude, reintroduce a view WITH a scheduled refresh — the failure here
--    was an unmaintained cache, not the idea of caching.
--
-- 3. `refresh_category_counts()` was granted to `authenticated`. REFRESH
--    MATERIALIZED VIEW CONCURRENTLY is expensive, and any signed-in user could
--    call it in a loop. Now service_role only.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Supporting indexes. Both are no-ops where they already exist.
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_products_category_id
  ON public.products (category_id)
  WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_products_seller_category_subcategory
  ON public.products (seller_id, category, subcategory);

-- -----------------------------------------------------------------------------
-- 2. One call for every category's count.
--
--    Returns a row per category that has at least one visible product. The
--    client fills in zero for the rest, which keeps the payload proportional to
--    what actually has stock rather than to the size of the taxonomy.
--
--    `p_seller_ids` scopes the count to sellers in range, so the number a
--    retailer sees matches what tapping the category will actually show them.
--    NULL means unscoped.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_category_product_counts(
  p_seller_ids UUID[] DEFAULT NULL
)
RETURNS TABLE (
  category_id UUID,
  product_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.category_id,
    COUNT(*)::BIGINT AS product_count
  FROM public.products p
  WHERE p.category_id IS NOT NULL
    -- Same visibility rule as search_products_ranked, so a count never promises
    -- products the search will not return.
    AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
    AND (p_seller_ids IS NULL OR p.seller_id = ANY (p_seller_ids))
  GROUP BY p.category_id;
$$;

REVOKE ALL ON FUNCTION public.get_category_product_counts(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_category_product_counts(UUID[])
  TO authenticated, anon, service_role;

COMMENT ON FUNCTION public.get_category_product_counts IS
  'Product count per category in one grouped query, replacing one COUNT request '
  'per category from the client. Applies the same visibility filter as '
  'search_products_ranked. Optionally scoped to a set of sellers.';

-- -----------------------------------------------------------------------------
-- 3. Seller category counts: live instead of frozen.
--
--    Same name, arguments and column list as 20251203000003, so
--    hooks/useCategorySidebar.ts and anything else calling it is unaffected —
--    the numbers simply become true.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_seller_category_counts(
  p_seller_id UUID
)
RETURNS TABLE (
  category TEXT,
  subcategory TEXT,
  product_count BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p.category::TEXT,
    p.subcategory::TEXT,
    COUNT(*)::BIGINT AS product_count
  FROM public.products p
  WHERE p.seller_id = p_seller_id
    AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
  GROUP BY p.category, p.subcategory
  ORDER BY p.category, p.subcategory;
$$;

REVOKE ALL ON FUNCTION public.get_seller_category_counts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_seller_category_counts(UUID)
  TO authenticated, anon, service_role;

COMMENT ON FUNCTION public.get_seller_category_counts IS
  'Live category/subcategory counts for one seller. Previously read the '
  'seller_category_counts materialized view, which no attached trigger or '
  'schedule ever refreshed, so it returned counts frozen at migration time.';

-- -----------------------------------------------------------------------------
-- 4. Take the refresh lever away from clients, and label the dead machinery.
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  v_fn RECORD;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('refresh_category_counts', 'trigger_category_counts_refresh')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_fn.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', v_fn.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', v_fn.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn.sig);
    RAISE NOTICE 'Restricted % to service_role', v_fn.sig;
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_matviews
    WHERE schemaname = 'public' AND matviewname = 'seller_category_counts'
  ) THEN
    -- Left in place rather than dropped: it is harmless once nothing reads it,
    -- and dropping a view this migration cannot prove is unused is a worse
    -- trade than leaving a labelled one behind.
    COMMENT ON MATERIALIZED VIEW public.seller_category_counts IS
      'LEGACY AND STALE. No trigger or schedule ever refreshed this view, so its '
      'contents date from whenever it was last built by hand. Nothing reads it: '
      'get_seller_category_counts aggregates live as of '
      '20260901000006_live_category_counts.sql. Do not reintroduce a read of this '
      'view without also introducing a refresh.';
  END IF;
END $$;
