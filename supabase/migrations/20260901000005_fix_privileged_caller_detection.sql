-- =============================================================================
-- Migration: fix_privileged_caller_detection
-- Date: 2026-09-01
-- Purpose: Repair two guards that never actually ran, then harden two queries.
--
-- THE BUG
-- -------
-- `enforce_order_service_radius` (20260818000002) is declared SECURITY DEFINER
-- and opens with:
--
--   IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
--     RETURN NEW;
--   END IF;
--
-- Inside a SECURITY DEFINER function `current_user` is the function's OWNER, not
-- the session role. The function is owned by postgres, so that condition is TRUE
-- for every caller — including an ordinary retailer. The trigger has therefore
-- been returning NEW immediately since the day it was written: the serviceability
-- rule it exists to enforce has never been applied to a single order.
--
-- The same mistake was in `enforce_order_pricing_integrity`
-- (20260901000004), so the order-pricing guard added there was dead on arrival
-- too. Both are fixed here.
--
-- Note the contrast with `enforce_payment_status_authority` (20250712000000),
-- which uses the identical `current_user` test and is CORRECT — because it is a
-- plain trigger function, not SECURITY DEFINER, so `current_user` really is the
-- session role. That is also how the authorized path works: mark_order_paid is
-- SECURITY DEFINER owned by postgres, so `current_user` becomes postgres and the
-- write is allowed. That migration is deliberately left untouched: switching it
-- to the helper below would BLOCK its own authorized writer.
--
-- HOW PRIVILEGE IS DETECTED NOW
-- -----------------------------
-- `session_user` for the two connection styles that matter:
--   * psql / migrations / admin tooling  -> postgres or supabase_admin
--   * PostgREST (the app)                -> authenticator, whatever the JWT says
-- so session_user separates operators from app traffic even inside a definer.
-- service_role is then recognised from the request's JWT claim, which is a
-- request setting and survives SECURITY DEFINER unchanged.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The helper.
--
--    Deliberately NOT SECURITY DEFINER: it reads only session state and request
--    settings, and making it definer would add nothing but risk.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_privileged_caller()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_jwt_role TEXT;
BEGIN
  -- Direct database connections: migrations, psql, support tooling.
  IF session_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
    RETURN TRUE;
  END IF;

  -- service_role, as asserted by the request's JWT. A request setting rather
  -- than a role identity, so SECURITY DEFINER does not mask it the way it masks
  -- current_user.
  BEGIN
    v_jwt_role := NULLIF(current_setting('request.jwt.claim.role', true), '');

    IF v_jwt_role IS NULL THEN
      v_jwt_role := NULLIF(current_setting('request.jwt.claims', true), '')::JSONB ->> 'role';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Malformed or absent claims are simply "not privileged".
    v_jwt_role := NULL;
  END;

  IF COALESCE(v_jwt_role, '') = 'service_role' THEN
    RETURN TRUE;
  END IF;

  -- Covers a plain (non-definer) caller running as service_role. In a definer
  -- context current_user is the owner, which is exactly why it is not trusted on
  -- its own here.
  IF current_user = 'service_role' THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_privileged_caller() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_privileged_caller() TO authenticated, anon, service_role;

COMMENT ON FUNCTION public.is_privileged_caller() IS
  'TRUE for operator connections (session_user postgres/supabase_admin) and for '
  'service_role requests. Safe to call from inside a SECURITY DEFINER function, '
  'where current_user is the function owner and therefore useless as a privilege '
  'test. Do NOT use it in enforce_payment_status_authority: that trigger relies '
  'on current_user becoming postgres inside mark_order_paid.';

-- -----------------------------------------------------------------------------
-- 2. Make the serviceability radius gate actually run.
--
--    Body is unchanged apart from the privilege test, so the documented
--    behaviour of 20260818000002 finally becomes the real behaviour: orders more
--    than 100 km from the seller are refused, orders with incomplete
--    coordinates still fail open with a warning, and seller-recorded orders
--    where buyer = seller are still skipped.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_order_service_radius()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  max_distance_km CONSTANT FLOAT := 100;
  earth_radius    CONSTANT FLOAT := 6371;

  buyer_id    UUID;
  buyer_lat   FLOAT;
  buyer_lng   FLOAT;
  seller_lat  FLOAT;
  seller_lng  FLOAT;
  distance_km FLOAT;
BEGIN
  -- Was `current_user IN (...)`, which inside this SECURITY DEFINER function was
  -- always true and bypassed the entire check.
  IF public.is_privileged_caller() THEN
    RETURN NEW;
  END IF;

  buyer_id := COALESCE(
    NULLIF(to_jsonb(NEW) ->> 'retailer_id', ''),
    NULLIF(to_jsonb(NEW) ->> 'user_id', '')
  )::UUID;

  IF buyer_id IS NULL OR NEW.seller_id IS NULL OR buyer_id = NEW.seller_id THEN
    RETURN NEW;
  END IF;

  -- Buyer coordinates. The columns are the current source of truth; the JSON in
  -- business_details is only consulted for rows written before the columns
  -- existed.
  SELECT
    COALESCE(p.latitude,  NULLIF(p.business_details ->> 'latitude',  '')::FLOAT),
    COALESCE(p.longitude, NULLIF(p.business_details ->> 'longitude', '')::FLOAT)
  INTO buyer_lat, buyer_lng
  FROM public.profiles p
  WHERE p.id = buyer_id;

  SELECT
    COALESCE(sd.latitude,  p.latitude,  NULLIF(p.business_details ->> 'latitude',  '')::FLOAT),
    COALESCE(sd.longitude, p.longitude, NULLIF(p.business_details ->> 'longitude', '')::FLOAT)
  INTO seller_lat, seller_lng
  FROM public.profiles p
  LEFT JOIN public.seller_details sd ON sd.user_id = p.id
  WHERE p.id = NEW.seller_id;

  -- Fail open on incomplete coordinates: missing location is a data-completeness
  -- problem, and refusing would stop legitimate buyers who never captured one.
  IF buyer_lat IS NULL OR buyer_lng IS NULL OR seller_lat IS NULL OR seller_lng IS NULL THEN
    RAISE WARNING 'Order % : serviceability not verified (buyer % has coords: %, seller % has coords: %)',
      COALESCE(to_jsonb(NEW) ->> 'order_number', '<new>'),
      buyer_id,
      (buyer_lat IS NOT NULL AND buyer_lng IS NOT NULL),
      NEW.seller_id,
      (seller_lat IS NOT NULL AND seller_lng IS NOT NULL);
    RETURN NEW;
  END IF;

  distance_km := 2 * earth_radius * asin(LEAST(1.0, sqrt(
    pow(sin(radians(seller_lat - buyer_lat) / 2), 2) +
    cos(radians(buyer_lat)) * cos(radians(seller_lat)) *
    pow(sin(radians(seller_lng - buyer_lng) / 2), 2)
  )));

  IF distance_km > max_distance_km THEN
    RAISE EXCEPTION
      'This seller is % km away and does not deliver to your location (limit % km).',
      round(distance_km::numeric, 1), max_distance_km
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- Attach the trigger here as well as in 20260818000002.
--
-- That migration is the only place the trigger is created, and it has never been
-- applied to any database. Replacing the function alone would therefore leave the
-- fix inert: a corrected function body that nothing calls. Creating it here makes
-- this migration self-sufficient, and the DROP makes it idempotent if the earlier
-- migration did run.
DROP TRIGGER IF EXISTS trg_enforce_order_service_radius ON public.orders;

CREATE TRIGGER trg_enforce_order_service_radius
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_service_radius();

-- -----------------------------------------------------------------------------
-- 3. Make the order pricing guard actually run.
--
--    Identical body to 20260901000004 except for the privilege test. Without
--    this the item-price floor and the total-matches-items check were both
--    skipped for every caller.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_order_pricing_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_items JSONB;
  v_item JSONB;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_product_id UUID;
  v_floor NUMERIC;
  v_items_sum NUMERIC := 0;
  v_all_computable BOOLEAN := TRUE;
  v_declared NUMERIC;
  v_delivery NUMERIC;
  v_has_variants BOOLEAN;
BEGIN
  IF public.is_privileged_caller() THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_items := NEW.items::JSONB;
  EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
  END;

  IF v_items IS NULL OR jsonb_typeof(v_items) <> 'array' OR jsonb_array_length(v_items) = 0 THEN
    RETURN NEW;
  END IF;

  v_has_variants := to_regclass('public.product_variants') IS NOT NULL;

  FOR v_item IN SELECT jsonb_array_elements(v_items) LOOP
    BEGIN
      v_qty := NULLIF(v_item->>'quantity', '')::NUMERIC;
      v_price := NULLIF(v_item->>'price', '')::NUMERIC;
    EXCEPTION WHEN OTHERS THEN
      v_qty := NULL;
      v_price := NULL;
    END;

    IF v_qty IS NULL OR v_price IS NULL THEN
      v_all_computable := FALSE;
      CONTINUE;
    END IF;

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Order item quantity must be positive (got %)', v_qty
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_price <= 0 THEN
      RAISE EXCEPTION 'Order item price must be positive (got %)', v_price
        USING ERRCODE = 'check_violation';
    END IF;

    v_items_sum := v_items_sum + (v_price * v_qty);

    BEGIN
      v_product_id := NULLIF(v_item->>'product_id', '')::UUID;
    EXCEPTION WHEN OTHERS THEN
      v_product_id := NULL;
    END;

    IF v_product_id IS NOT NULL THEN
      IF v_has_variants THEN
        SELECT LEAST(
                 COALESCE(p.price, 'Infinity'::NUMERIC),
                 COALESCE((
                   SELECT MIN(pv.price) FROM public.product_variants pv
                   WHERE pv.product_id = p.id AND pv.price > 0
                 ), 'Infinity'::NUMERIC)
               )
        INTO v_floor
        FROM public.products p
        WHERE p.id = v_product_id;
      ELSE
        SELECT COALESCE(p.price, 'Infinity'::NUMERIC)
        INTO v_floor
        FROM public.products p
        WHERE p.id = v_product_id;
      END IF;

      IF v_floor IS NOT NULL AND v_floor <> 'Infinity'::NUMERIC AND v_floor > 0 THEN
        IF v_price < v_floor - 0.01 THEN
          RAISE EXCEPTION
            'Order item price % is below the catalogue price % for product %',
            v_price, v_floor, v_product_id
            USING ERRCODE = 'check_violation',
                  HINT = 'Prices are set by the seller. Refresh your cart and try again.';
        END IF;
      END IF;
    END IF;
  END LOOP;

  IF v_all_computable THEN
    v_declared := COALESCE(NEW.total_amount, 0);
    v_delivery := COALESCE(NEW.delivery_fee, 0);

    IF ABS(v_declared - v_items_sum) > 0.05
       AND ABS(v_declared - (v_items_sum + v_delivery)) > 0.05 THEN
      RAISE EXCEPTION
        'Order total % does not match the sum of its items (%)', v_declared, v_items_sum
        USING ERRCODE = 'check_violation',
              HINT = 'Refresh your cart and try again.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Cap and scope the ranked search RPC.
--
--    Two problems, same function:
--      * `LIMIT GREATEST(coalesce(p_limit, 50), 1)` had no upper bound, so a
--        caller could ask for millions of rows and turn one request into a
--        full-table sort. An unauthenticated-sized bill on a shared database.
--      * It is SECURITY DEFINER, and only `GRANT ... TO authenticated` was
--        stated. EXECUTE defaults to PUBLIC, so the grant added nothing and anon
--        could call it. Made explicit here.
--
--    Signature, return shape and ranking are unchanged, so components/home/
--    CategoryGrid.tsx keeps working exactly as before.
-- -----------------------------------------------------------------------------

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
      ts_rank(p.search_vector, q.tsq)
      + CASE WHEN to_tsvector('english', coalesce(p.subcategory, '')) @@ q.tsq
             THEN 2.0 ELSE 0 END
      + CASE WHEN to_tsvector('english', coalesce(p.category, '')) @@ q.tsq
             THEN 1.2 ELSE 0 END
      + CASE WHEN to_tsvector('english', coalesce(p.name, '')) @@ q.tsq
             THEN 1.0 ELSE 0 END
      + CASE WHEN p.brand ILIKE q.contains_pat THEN 0.4 ELSE 0 END
      + CASE WHEN p.name ILIKE q.contains_pat THEN 0.3 ELSE 0 END
      + CASE WHEN p.name ILIKE q.prefix_pat   THEN 0.2 ELSE 0 END
    )::real AS rank
  FROM public.products p
  CROSS JOIN q
  WHERE
    q.term <> ''
    AND (p.status IS NULL OR lower(p.status) NOT IN ('inactive', 'discontinued'))
    AND (p_seller_ids IS NULL OR p.seller_id = ANY (p_seller_ids))
    AND (
      p.search_vector @@ q.tsq
      OR p.name ILIKE q.contains_pat
      OR p.brand ILIKE q.contains_pat
    )
  ORDER BY rank DESC, p.name
  -- Hard ceiling. The client asks for 50; nothing legitimate needs more than 100,
  -- and without a cap this is a cheap way to make the database do expensive work.
  LIMIT LEAST(GREATEST(coalesce(p_limit, 50), 1), 100);
$$;

REVOKE ALL ON FUNCTION search_products_ranked(text, uuid[], integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION search_products_ranked(text, uuid[], integer) FROM anon;
GRANT EXECUTE ON FUNCTION search_products_ranked(text, uuid[], integer)
  TO authenticated, service_role;

COMMENT ON FUNCTION search_products_ranked IS 'Ranked cross-seller product search over products.search_vector. Relevance is driven by what the product IS (subcategory, then category, then whole-word name match), with low-weight substring signals for partial terms. Seller scope: NULL = unfiltered, empty array = nothing in range. Results are capped at 100 rows regardless of p_limit.';

-- -----------------------------------------------------------------------------
-- 5. get_nearby_retailers: read the coordinates the app actually writes.
--
--    It resolved every coordinate from `profiles.business_details->>'latitude'`,
--    but the app writes latitude/longitude as COLUMNS on profiles — see
--    app/(main)/home/index.tsx, wholesaler/index.tsx and retailer-kyc.tsx, which
--    all update the columns and never that JSON key. So for any retailer
--    onboarded through the current app this function saw NULL and filtered them
--    out: the wholesaler "nearby customers" screen has been looking at an
--    almost-empty list for reasons that had nothing to do with distance.
--
--    Also: the haversine distance was computed twice per row (once to select,
--    once to filter) using the acos form, which loses precision at small
--    distances. Now computed once in a lateral join, with the asin form.
--
--    Signature and column list are unchanged, so
--    app/(main)/wholesaler/customers/index.tsx is unaffected.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION get_nearby_retailers(
    seller_lat DECIMAL,
    seller_lng DECIMAL,
    radius_km INTEGER DEFAULT 50
)
RETURNS TABLE (
    id UUID,
    business_name TEXT,
    owner_name TEXT,
    phone_number TEXT,
    address JSONB,
    location_address TEXT,
    latitude DECIMAL,
    longitude DECIMAL,
    distance_km DECIMAL
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
      p.id,
      COALESCE(p.business_details->>'shopName', 'Unknown Business')::TEXT AS business_name,
      COALESCE(p.business_details->>'ownerName', 'Unknown Owner')::TEXT   AS owner_name,
      p.phone_number::TEXT,
      COALESCE(p.business_details->'address', '{}'::jsonb)                AS address,
      COALESCE(p.business_details->>'address', '')::TEXT                  AS location_address,
      c.lat::DECIMAL                                                      AS latitude,
      c.lng::DECIMAL                                                      AS longitude,
      ROUND(d.km::numeric, 2)::DECIMAL                                    AS distance_km
  FROM public.profiles p
  -- Columns first, JSON only as a legacy fallback.
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(p.latitude,  NULLIF(p.business_details->>'latitude',  '')::DECIMAL) AS lat,
      COALESCE(p.longitude, NULLIF(p.business_details->>'longitude', '')::DECIMAL) AS lng
  ) c
  CROSS JOIN LATERAL (
    SELECT 2 * 6371 * asin(LEAST(1.0, sqrt(
      pow(sin(radians(c.lat - seller_lat) / 2), 2) +
      cos(radians(seller_lat)) * cos(radians(c.lat)) *
      pow(sin(radians(c.lng - seller_lng) / 2), 2)
    ))) AS km
  ) d
  WHERE p.role = 'retailer'
    AND c.lat IS NOT NULL
    AND c.lng IS NOT NULL
    AND d.km <= radius_km
  ORDER BY d.km ASC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION get_nearby_retailers(DECIMAL, DECIMAL, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION get_nearby_retailers(DECIMAL, DECIMAL, INTEGER) FROM anon;
GRANT EXECUTE ON FUNCTION get_nearby_retailers(DECIMAL, DECIMAL, INTEGER)
  TO authenticated, service_role;

COMMENT ON FUNCTION get_nearby_retailers IS
  'Retailers within radius_km of a seller. Reads profiles.latitude/longitude '
  '(the columns the app writes), falling back to business_details JSON for '
  'legacy rows. Distance computed once per row using the asin haversine form.';

-- -----------------------------------------------------------------------------
-- 6. Stop new taxonomy drift.
--
--    20260827000001 aligned products.category/.subcategory (text, used for
--    filtering) with .category_id/.subcategory_id (FKs, used for nav routing)
--    ONCE. Nothing kept them aligned afterwards, so any write that set one side
--    and not the other reintroduced the split the remap existed to remove.
--
--    Fill-in-the-blank only: a missing side is derived from the side that was
--    provided, and a value the caller supplied is never overwritten. Deliberately
--    conservative — silently rewriting a seller's category text because an FK
--    disagreed would be a surprising thing for a trigger to do. This prevents new
--    partial writes from drifting; it does not adjudicate existing conflicts.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.sync_product_taxonomy_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- text missing, FK present -> derive the text
  IF NULLIF(BTRIM(COALESCE(NEW.category, '')), '') IS NULL AND NEW.category_id IS NOT NULL THEN
    SELECT c.name INTO NEW.category
    FROM public.categories c
    WHERE c.id = NEW.category_id;
  END IF;

  -- FK missing, text present -> derive the FK
  IF NEW.category_id IS NULL AND NULLIF(BTRIM(COALESCE(NEW.category, '')), '') IS NOT NULL THEN
    SELECT c.id INTO NEW.category_id
    FROM public.categories c
    WHERE lower(c.name) = lower(BTRIM(NEW.category))
      AND COALESCE(c.is_active, true)
    ORDER BY c.display_order NULLS LAST
    LIMIT 1;
  END IF;

  IF NULLIF(BTRIM(COALESCE(NEW.subcategory, '')), '') IS NULL AND NEW.subcategory_id IS NOT NULL THEN
    SELECT s.name INTO NEW.subcategory
    FROM public.subcategories s
    WHERE s.id = NEW.subcategory_id;
  END IF;

  IF NEW.subcategory_id IS NULL AND NULLIF(BTRIM(COALESCE(NEW.subcategory, '')), '') IS NOT NULL THEN
    -- Scoped to the product's category when known, so a subcategory name that
    -- appears under two categories resolves to the right one.
    SELECT s.id INTO NEW.subcategory_id
    FROM public.subcategories s
    WHERE lower(s.name) = lower(BTRIM(NEW.subcategory))
      AND COALESCE(s.is_active, true)
      AND (NEW.category_id IS NULL OR s.category_id = NEW.category_id)
    ORDER BY s.display_order NULLS LAST
    LIMIT 1;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  -- Only attach when the taxonomy tables and FK columns are all present.
  IF to_regclass('public.categories') IS NOT NULL
     AND to_regclass('public.subcategories') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'category_id'
     ) THEN
    DROP TRIGGER IF EXISTS trg_sync_product_taxonomy_columns ON public.products;
    CREATE TRIGGER trg_sync_product_taxonomy_columns
      BEFORE INSERT OR UPDATE OF category, subcategory, category_id, subcategory_id
      ON public.products
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_product_taxonomy_columns();
  ELSE
    RAISE NOTICE 'Skipping product taxonomy sync trigger: taxonomy tables or FK columns not present';
  END IF;
END $$;

COMMENT ON FUNCTION public.sync_product_taxonomy_columns IS
  'Keeps products.category/.subcategory (text) and .category_id/.subcategory_id '
  '(FK) from drifting apart by deriving whichever side was left blank. Never '
  'overwrites a value the caller supplied.';
