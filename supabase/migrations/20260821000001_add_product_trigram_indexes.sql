-- Trigram Indexes for ILIKE Product Search
--
-- Every text search in the application uses `ILIKE '%term%'`. A leading
-- wildcard cannot use a B-tree index, so idx_products_name (a plain B-tree from
-- 20250104000000) has never served a single search. Trigram GIN indexes are
-- what make those patterns indexable.
--
-- Kept separate from 20260821000000 because creating an extension is the one
-- step that can fail for environment reasons, and a failure inside a migration
-- rolls back everything in that migration. Nothing here is required by the
-- search_vector work in the companion file.
--
-- SCHEMA: pg_trgm is installed in `public` on this database (verified via
-- pg_extension/pg_namespace), so the operator class is referenced as
-- `public.gin_trgm_ops`. Two earlier attempts failed here, so for the record:
--
--   * A dynamic `SELECT ... INTO v_schema` inside a DO block failed with
--     `relation "v_schema" does not exist`. All DO blocks, variables and
--     dynamic SQL have been removed -- everything below is a plain statement.
--   * Assuming the Supabase `extensions` schema convention failed with
--     `operator class "extensions.gin_trgm_ops" does not exist`, because this
--     database has pg_trgm in `public`.
--
-- Supabase's database advisor may flag pg_trgm as an "extension in public".
-- That is a tidiness warning, not a functional problem. Relocating it with
-- `alter extension pg_trgm set schema extensions` is safe (existing indexes
-- reference the operator class by OID, not by name) but would require changing
-- every qualification below, so it is left alone deliberately.

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- name and brand carry the overwhelming majority of search traffic.
-- category and subcategory are also matched with ILIKE by ProductSearchService.
--
-- `description` is deliberately NOT indexed: it is unbounded TEXT and would
-- dominate index size. Note the consequence -- ProductSearchService puts
-- description in the same OR group as these columns, and one unindexable branch
-- forces a sequential scan of the entire OR. So these indexes do NOT accelerate
-- that particular query. They do accelerate the single-column searches:
-- the wholesaler product list (`ilike('name', ...)`) and the ILIKE branch of
-- get_products_cursor.

CREATE INDEX IF NOT EXISTS idx_products_name_trgm
  ON public.products USING gin (name public.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_brand_trgm
  ON public.products USING gin (brand public.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_category_trgm
  ON public.products USING gin (category public.gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_products_subcategory_trgm
  ON public.products USING gin (subcategory public.gin_trgm_ops);

-- Wholesaler and manufacturer name search in app/(main)/screens/search.tsx
-- calls .textSearch('business_name', ...) against a column with no tsvector and
-- no index, so Postgres computes to_tsvector for every row on every search. This
-- index makes the equivalent ILIKE lookup indexable; the call site still needs
-- to change from .textSearch() to .ilike() to benefit.
CREATE INDEX IF NOT EXISTS idx_seller_details_business_name_trgm
  ON public.seller_details USING gin (business_name public.gin_trgm_ops);

-- Refresh planner statistics so the new indexes are costed correctly.
ANALYZE public.products;
ANALYZE public.seller_details;
