-- Repair Product Search Infrastructure
--
-- WHY THIS MIGRATION EXISTS
-- -------------------------
-- The 20251203000000-20251203000003 batch delimited every PL/pgSQL body with a
-- single `$` instead of `$$`, which is not valid dollar quoting. A syntax error
-- aborts the whole file at parse time, so nothing in those migrations ran. The
-- files have now been corrected in place so a fresh database (or `db reset`)
-- builds correctly, but a database that already recorded those versions as
-- applied will never re-run them.
--
-- The fallback script supabase/APPLY_SCALABLE_PRODUCT_LOADING.sql could not
-- have covered the gap either: it used bare top-level `RAISE NOTICE`, which is
-- a PL/pgSQL-only statement and a syntax error in plain SQL, so it aborted
-- before its full-text section.
--
-- Net effect: products.search_vector, its trigger, and get_products_cursor are
-- very likely absent. This migration re-creates them idempotently so the
-- outcome is identical whether or not any of the earlier batch landed.
--
-- Trigram indexes live in the companion migration
-- 20260821000001_add_product_trigram_indexes.sql. They are kept separate on
-- purpose: creating the pg_trgm extension is the one step here that can fail
-- for environment reasons (extension availability, schema placement), and a
-- failure inside a single migration rolls back everything in it. Splitting them
-- means an extension problem cannot cost you the search_vector work below.

-- ============================================
-- PART 1: COLUMNS THE SEARCH OBJECTS DEPEND ON
-- ============================================
-- get_products_cursor selects p.subcategory, p.mrp and p.min_quantity.
-- `subcategory` is created by 20251203000000, but `mrp` and `min_quantity` are
-- not created by any migration in this repo even though application code
-- selects them (app/(main)/retailer/wholesaler/[id].tsx), meaning they were
-- added to the deployed database out of band. Adding them defensively keeps
-- this migration self-contained: on the deployed database these are no-ops, on
-- a fresh one they let the function below compile.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS subcategory VARCHAR(100);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS mrp NUMERIC(10,2);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS min_quantity INTEGER DEFAULT 1;

-- ============================================
-- PART 2: FULL-TEXT SEARCH COLUMN, INDEX, TRIGGER
-- ============================================
-- Worth applying even on a small table: the trigger starts maintaining
-- search_vector from now on, so you never have to backfill a tsvector across a
-- large products table later. Backfilling is a full table rewrite.

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS search_vector tsvector;

CREATE INDEX IF NOT EXISTS idx_products_search_vector
ON public.products USING gin(search_vector);

CREATE OR REPLACE FUNCTION products_search_vector_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.search_vector := to_tsvector('english',
    coalesce(NEW.name, '') || ' ' ||
    coalesce(NEW.brand, '') || ' ' ||
    coalesce(NEW.category, '') || ' ' ||
    coalesce(NEW.subcategory, '') || ' ' ||
    coalesce(NEW.description, '')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_search_vector_trigger ON public.products;

CREATE TRIGGER products_search_vector_trigger
BEFORE INSERT OR UPDATE OF name, brand, category, subcategory, description
ON public.products
FOR EACH ROW
EXECUTE FUNCTION products_search_vector_update();

-- Backfill. Guarded on NULL so re-running is cheap.
UPDATE public.products
   SET search_vector = to_tsvector('english',
         coalesce(name, '') || ' ' ||
         coalesce(brand, '') || ' ' ||
         coalesce(category, '') || ' ' ||
         coalesce(subcategory, '') || ' ' ||
         coalesce(description, '')
       )
 WHERE search_vector IS NULL;

COMMENT ON COLUMN public.products.search_vector IS 'Full-text search vector maintained by products_search_vector_trigger; queried via the GIN index idx_products_search_vector. Covers name, brand, category, subcategory and description.';

-- ============================================
-- PART 3: CURSOR PAGINATION RPC
-- ============================================
-- Re-created here rather than relying on 20251203000002, which could not have
-- applied. Two changes from the original definition, both behaviour-preserving:
--
--   1. The per-call `CREATE TEMP TABLE temp_products ON COMMIT DROP` is
--      replaced with a CTE. The temp table added catalog churn on every
--      request and would raise "relation temp_products already exists" if the
--      function were ever called twice inside one transaction.
--   2. search_path is pinned. This function is SECURITY DEFINER, and a
--      SECURITY DEFINER function without a fixed search_path is a privilege
--      escalation vector.
--
-- The signature and return type are unchanged, so
-- services/products/ProductQueryService.ts needs no edits.
--
-- On the search predicate: the tsquery branch uses idx_products_search_vector.
-- The trailing ILIKE branch only becomes indexable once the companion trigram
-- migration has run; until then its presence in the OR forces a sequential
-- scan. That is acceptable on a small table and is why the trigram migration
-- matters as the catalog grows.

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
      p.id                        AS id,
      p.name::text                AS name,
      p.category::text            AS category,
      p.subcategory::text         AS subcategory,
      p.brand::text               AS brand,
      p.image_url::text           AS image_url,
      p.price                     AS price,
      p.mrp                       AS mrp,
      p.min_quantity              AS min_quantity,
      p.unit_of_measure::text     AS unit,
      p.stock_quantity            AS stock_available
    FROM public.products p
    WHERE p.seller_id = p_seller_id
      AND p.is_active = true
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

COMMENT ON FUNCTION get_products_cursor IS 'Cursor-based product pagination with full-text search. Keyset pagination on id, so cost does not grow with page depth.';

ANALYZE public.products;

-- ============================================
-- FOLLOW-UPS DELIBERATELY NOT DONE HERE
-- ============================================
-- 1. get_products_cursor keeps its EXECUTE grant to `anon` and filters only on
--    is_active, while the RLS policy on products additionally requires
--    status = 'available'. Being SECURITY DEFINER, the function bypasses that
--    policy, so it is broader than direct table access. Narrowing it is an
--    access-control change and is left as an explicit decision.
-- 2. seller_details.business_name search still uses .textSearch() from
--    app/(main)/screens/search.tsx against a column with no tsvector.
-- 3. The seller_category_counts materialized view from 20251203000003 is NOT
--    re-created here. Its auto-refresh trigger is intentionally disabled, so
--    reviving it would serve counts that go stale on the first product change
--    -- worse than the live-count fallback currently used by
--    hooks/useCategorySidebar.ts. It needs a refresh strategy (pg_cron) first.
-- 4. ProductSearchService builds a 20-40 predicate ILIKE OR chain that includes
--    `description`. Because one unindexable branch of an OR forces a sequential
--    scan of the whole group, trigram indexes on name/brand/category/
--    subcategory will not speed that query up. The fix is to replace the chain
--    with a single `search_vector @@ plainto_tsquery(...)`, which already
--    covers description via the column created above.
