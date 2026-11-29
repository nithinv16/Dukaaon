-- Ranked product search across sellers
--
-- PROBLEM THIS SOLVES
-- -------------------
-- Home screen search could not find most products. components/home/CategoryGrid.tsx
-- prefetched products with `.select(...).limit(100)` and NO order by, then
-- filtered that array in memory. With 790 products, home search only ever saw an
-- arbitrary 100 of them (12.6%), so searching "rice" found no rice products and
-- the user saw only matching category/subcategory names instead.
--
-- The in-memory filter also checked only name, brand and category_id/
-- subcategory_id - never description - and brand is populated on just 11 of 790
-- rows while category_id/subcategory_id are sparsely filled, so most match paths
-- were dead.
--
-- WHY AN RPC
-- ----------
-- ProductSearchService currently builds a 20-40 predicate ILIKE OR chain across
-- name, category, subcategory, brand and description. Because one unindexable
-- branch of an OR forces a sequential scan of the whole group, and `description`
-- is unbounded TEXT that is deliberately not trigram-indexed, that query can
-- never use an index no matter how many indexes we add.
--
-- products.search_vector already covers name + brand + category + subcategory +
-- description in a single GIN-indexed tsvector. One `@@` predicate replaces the
-- entire chain and is indexable. Description search comes along for free.
--
-- Passing seller ids as a uuid[] argument also fixes a second problem: the
-- client currently sends them via `.in('seller_id', [...])`, which serialises
-- every id into the request URL. RPC arguments travel in the POST body instead,
-- so this no longer grows the URL or risks length limits as seller count rises.

CREATE OR REPLACE FUNCTION search_products_ranked(
  p_query text,
  p_seller_ids uuid[] DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  id uuid,
  seller_id uuid,
  name text,
  brand text,
  category text,
  subcategory text,
  description text,
  price numeric,
  mrp numeric,
  min_quantity integer,
  unit text,
  stock_available integer,
  image_url text,
  category_id uuid,
  subcategory_id uuid,
  rank real
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH q AS (
    SELECT
      plainto_tsquery('english', btrim(coalesce(p_query, ''))) AS tsq,
      '%' || btrim(coalesce(p_query, '')) || '%'               AS contains_pat,
      btrim(coalesce(p_query, '')) || '%'                      AS prefix_pat,
      btrim(coalesce(p_query, ''))                             AS term
  )
  SELECT
    p.id,
    p.seller_id,
    p.name::text,
    p.brand::text,
    p.category::text,
    p.subcategory::text,
    p.description,
    p.price,
    p.mrp,
    p.min_quantity,
    p.unit::text,
    COALESCE(p.stock_available, p.stock_quantity)::integer,
    p.image_url,
    p.category_id,
    p.subcategory_id,
    -- Relevance. ts_rank handles term frequency and field coverage; the two
    -- bonuses put literal name matches above description-only matches, which
    -- matters because a search for "rice" should surface products called rice
    -- before products that merely mention rice in their description.
    (
      ts_rank(p.search_vector, q.tsq)
      + CASE WHEN p.name ILIKE q.prefix_pat   THEN 1.0 ELSE 0 END
      + CASE WHEN p.name ILIKE q.contains_pat THEN 0.5 ELSE 0 END
    )::real AS rank
  FROM public.products p
  CROSS JOIN q
  WHERE
    -- An empty query must return nothing. Without this guard the ILIKE
    -- branches degrade to '%%' and match every product in the table.
    q.term <> ''
    -- Same status semantics as get_products_cursor and the client queries:
    -- `status` carries both 'active'/'inactive' and 'available' conventions, so
    -- exclude the inactive values rather than including one spelling, and keep
    -- NULL rather than dropping it.
    AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
    -- NULL means "no distance filter known, do not filter". An EMPTY array
    -- means "location known and nobody is in range", which correctly matches
    -- nothing via `= ANY('{}')`. Conflating those two is what previously showed
    -- products from sellers 100+ km away.
    AND (p_seller_ids IS NULL OR p.seller_id = ANY (p_seller_ids))
    AND (
      -- Indexed by idx_products_search_vector. Covers description.
      p.search_vector @@ q.tsq
      -- Indexed by idx_products_name_trgm / idx_products_brand_trgm. Needed
      -- because full-text matches whole stemmed words only, so a partial
      -- as-you-type query like "ric" would otherwise find nothing.
      OR p.name ILIKE q.contains_pat
      OR p.brand ILIKE q.contains_pat
    )
  ORDER BY rank DESC, p.name
  LIMIT GREATEST(coalesce(p_limit, 50), 1);
$$;

-- Granted to authenticated only. get_products_cursor also grants anon for
-- historical reasons; new surface area does not need to widen that.
GRANT EXECUTE ON FUNCTION search_products_ranked TO authenticated;

COMMENT ON FUNCTION search_products_ranked IS 'Ranked cross-seller product search over products.search_vector (name, brand, category, subcategory, description) with trigram ILIKE fallback for partial terms. Seller scope is passed as uuid[]: NULL = unfiltered, empty array = nothing in range.';
