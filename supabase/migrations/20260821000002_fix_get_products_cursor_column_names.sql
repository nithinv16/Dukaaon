-- Fix get_products_cursor to match the actual products schema
--
-- WHY
-- ---
-- 20251203000002 defined get_products_cursor against columns that do not exist
-- on this database, and 20260821000000 faithfully reproduced the same mistake.
-- PL/pgSQL bodies are only syntax-checked at CREATE FUNCTION time, never
-- resolved, so the function was created successfully and then failed on its
-- first call with:
--
--   ERROR: 42703: column p.unit_of_measure does not exist
--
-- The real column list for public.products is:
--
--   id, seller_id, name, description, category, price, min_order_quantity,
--   min_quantity, unit, status, image_url, created_at, updated_at, brand,
--   stock_available, subcategory, stock_quantity, category_id, subcategory_id,
--   has_variants, variant_display_type, parent_product_id, search_vector,
--   variant_group_id, mrp
--
-- Corrections applied below:
--   unit_of_measure  -> unit
--   is_active = true -> status-based filter (see note on status values)
--   stock_available  -> coalesce(stock_available, stock_quantity), cast to
--                       integer because both are numeric in this schema while
--                       the function's RETURNS TABLE declares integer
--
-- NOTE ON status VALUES
-- ---------------------
-- There is no is_active column; `status` is the activity marker. The codebase
-- writes two different conventions to it:
--
--   'active' / 'inactive'      -- app/(main)/wholesaler/products/add.tsx
--   'available'                -- app/(main)/screens/product/[id].tsx,
--                                 services/personalization/recommendationService.ts
--
-- So an inclusion list ("status = 'available'") would silently hide every
-- product created through the wholesaler add flow, and vice versa. This uses an
-- exclusion list instead, which is correct under both conventions and degrades
-- safely for NULL or any future value. Reconciling the two conventions in the
-- data is a separate cleanup.

DROP FUNCTION IF EXISTS get_products_cursor(uuid, text, text, text, uuid, integer);

CREATE OR REPLACE FUNCTION get_products_cursor(
  p_seller_id uuid,
  p_category text DEFAULT NULL,
  p_subcategory text DEFAULT NULL,
  p_search_term text DEFAULT NULL,
  p_cursor uuid DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  id uuid,
  name text,
  category text,
  subcategory text,
  brand text,
  image_url text,
  price numeric,
  mrp numeric,
  min_quantity integer,
  unit text,
  stock_available integer,
  has_more boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH page AS (
    SELECT
      p.id                                                     AS id,
      p.name::text                                             AS name,
      p.category::text                                         AS category,
      p.subcategory::text                                      AS subcategory,
      p.brand::text                                            AS brand,
      p.image_url::text                                        AS image_url,
      p.price                                                  AS price,
      p.mrp                                                    AS mrp,
      p.min_quantity                                           AS min_quantity,
      p.unit::text                                             AS unit,
      COALESCE(p.stock_available, p.stock_quantity)::integer    AS stock_available
    FROM public.products p
    WHERE p.seller_id = p_seller_id
      AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
      AND (p_category IS NULL OR p.category = p_category)
      AND (p_subcategory IS NULL OR p.subcategory = p_subcategory)
      AND (p_cursor IS NULL OR p.id > p_cursor)
      AND (
        p_search_term IS NULL
        OR p.search_vector @@ plainto_tsquery('english', p_search_term)
        OR p.name ILIKE '%' || p_search_term || '%'
      )
    ORDER BY p.id
    LIMIT p_limit + 1
  ),
  counted AS (
    SELECT count(*) AS n FROM page
  )
  SELECT
    pg.id,
    pg.name,
    pg.category,
    pg.subcategory,
    pg.brand,
    pg.image_url,
    pg.price,
    pg.mrp,
    pg.min_quantity,
    pg.unit,
    pg.stock_available,
    (c.n > p_limit)
  FROM page pg
  CROSS JOIN counted c
  ORDER BY pg.id
  LIMIT p_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION get_products_cursor TO authenticated;
GRANT EXECUTE ON FUNCTION get_products_cursor TO anon;

COMMENT ON FUNCTION get_products_cursor IS 'Cursor-based product pagination with full-text search, matched to the live products schema (unit, status, stock_available). Keyset pagination on id, so cost does not grow with page depth.';

-- NOT DROPPING products.mrp
-- -------------------------
-- 20260821000000 added `mrp` via ADD COLUMN IF NOT EXISTS and it is empty
-- (0 of 790 rows populated), so it was almost certainly created by that
-- migration rather than pre-existing. It is deliberately kept: application
-- select lists in app/(main)/retailer/wholesaler/[id].tsx and
-- services/products/ProductQueryService.ts reference `mrp`, and selecting a
-- non-existent column is an error. The column being present is what lets those
-- queries run. It will simply read as NULL until MRP data is populated.
--
-- By contrast `subcategory` (585/790 populated) and `min_quantity` (790/790)
-- pre-existed, so those ADD COLUMN statements were no-ops, and search_vector
-- was therefore built over real subcategory data. No rebuild is needed.
