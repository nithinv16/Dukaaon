-- Fix relevance ranking in search_products_ranked
--
-- THE BUG
-- -------
-- Searching "rice" returned ten "Rice Bran Oil" products - cooking oil - and
-- excluded every actual rice product. All ten scored an identical 1.5760:
--
--   Rice Bran Oil 1l Btl V.   -> 1.5760
--   Rice Bran Oil 500ml Gopi  -> 1.5760
--   ...
--
-- The original formula was:
--
--   ts_rank(search_vector, tsq)
--   + 1.0  WHEN name ILIKE 'rice%'   -- prefix bonus
--   + 0.5  WHEN name ILIKE '%rice%'  -- contains bonus
--
-- "Rice Bran Oil ..." begins with the query, so it collected the full 1.5 of
-- bonuses (1.5 + ts_rank 0.076 = 1.576). "Brown Rice 26 kg Avani" only contains
-- the term, so it scored 0.576 - and fell below every oil. The prefix bonus was
-- dominating actual relevance: a product whose NAME STARTS WITH the query beat a
-- product that genuinely IS the thing being searched for.
--
-- The identical scores also meant ordering collapsed to the alphabetical
-- tie-breaker, which clustered all the oils together at the top.
--
-- THE FIX
-- -------
-- Rank on what the product IS, not on where the characters happen to fall.
-- products.subcategory is the authoritative answer to "what kind of thing is
-- this": rice products carry subcategory 'Rice', while Rice Bran Oil sits under
-- an oils subcategory. So a subcategory match now outweighs any name match.
--
-- The column bonuses are tested with to_tsvector/@@ rather than ILIKE so the
-- English stemmer handles plurals and inflections: subcategory 'Oils' matches a
-- query of "oil", which a literal 'oil' = 'Oils' comparison would miss. ILIKE is
-- kept only as a low-weight signal for partial, mid-word terms that full-text
-- cannot match at all (e.g. "ric").
--
-- Expected effect for "rice":
--   Brown Rice 26 kg Avani   subcat Rice  -> 2.0 + 1.0 + 0.3        ~= 3.38
--   Rice Bran Oil 1l Btl V.  subcat Oils  ->       1.0 + 0.3 + 0.2  ~= 1.58
-- Rice ranks above rice-derived oil, and the oil is still findable below it.
--
-- COST NOTE: the three to_tsvector calls are evaluated in the SELECT list, so
-- they run only for rows that already passed the WHERE clause, not across the
-- whole table.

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
    (
      -- Base full-text relevance across all indexed fields. Small in magnitude,
      -- so it acts as a tie-breaker rather than the primary signal.
      ts_rank(p.search_vector, q.tsq)

      -- The query names the product TYPE. Strongest possible signal: searching
      -- "rice" should surface things whose subcategory is Rice.
      + CASE WHEN to_tsvector('english', coalesce(p.subcategory, '')) @@ q.tsq
             THEN 2.0 ELSE 0 END

      -- The query names the category. Broader, so weaker than subcategory.
      + CASE WHEN to_tsvector('english', coalesce(p.category, '')) @@ q.tsq
             THEN 1.2 ELSE 0 END

      -- The query appears as a whole word in the product name.
      + CASE WHEN to_tsvector('english', coalesce(p.name, '')) @@ q.tsq
             THEN 1.0 ELSE 0 END

      -- Brand match. Low weight for now because brand is populated on a small
      -- minority of rows; raise this once brand data is backfilled.
      + CASE WHEN p.brand ILIKE q.contains_pat THEN 0.4 ELSE 0 END

      -- Substring signals, for partial terms that full-text cannot match.
      -- Deliberately small: these are what previously distorted the ranking.
      + CASE WHEN p.name ILIKE q.contains_pat THEN 0.3 ELSE 0 END
      + CASE WHEN p.name ILIKE q.prefix_pat   THEN 0.2 ELSE 0 END
    )::real AS rank
  FROM public.products p
  CROSS JOIN q
  WHERE
    -- An empty query must return nothing. Without this the ILIKE branches
    -- degrade to '%%' and match every product in the table.
    q.term <> ''
    -- `status` carries both 'active'/'inactive' and 'available' conventions, so
    -- exclude the inactive values rather than including one spelling.
    AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
    -- NULL = no distance filter. An EMPTY array = location known and nobody in
    -- range, which correctly matches nothing via `= ANY('{}')`.
    AND (p_seller_ids IS NULL OR p.seller_id = ANY (p_seller_ids))
    AND (
      p.search_vector @@ q.tsq
      OR p.name ILIKE q.contains_pat
      OR p.brand ILIKE q.contains_pat
    )
  ORDER BY rank DESC, p.name
  LIMIT GREATEST(coalesce(p_limit, 50), 1);
$$;

GRANT EXECUTE ON FUNCTION search_products_ranked TO authenticated;

COMMENT ON FUNCTION search_products_ranked IS 'Ranked cross-seller product search over products.search_vector. Relevance is driven by what the product IS (subcategory, then category, then whole-word name match), with low-weight substring signals for partial terms. Seller scope: NULL = unfiltered, empty array = nothing in range.';
