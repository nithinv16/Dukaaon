-- =====================================================================
-- Fix find_nearby_wholesalers / find_nearby_manufacturers
-- =====================================================================
--
-- SYMPTOM
-- A retailer 100+ km away could see wholesalers/manufacturers, browse
-- their products and order them. Distance filtering was not applied.
--
-- ROOT CAUSE
-- The current definition (20260123000001_restore_nearby_wholesalers_function.sql)
-- queries the WRONG TABLE with columns that do not exist:
--
--   FROM profiles p
--   WHERE p.role = 'wholesaler'        -- (1) real sellers have role = 'seller'
--     AND p.latitude IS NOT NULL       -- (2) seller coords live in seller_details
--     AND p.is_active = true           -- (3) profiles has NO is_active column
--   ... p.image_url                    -- (4) profiles has NO image_url column
--   ... p.business_details->>'shopName'-- (5) seller KYC is not in business_details
--
-- On (3) and (4) PostgreSQL raises "column p.is_active does not exist" the
-- first time the statement is planned, so the RPC fails on EVERY call.
-- Even without that, (1) alone would match almost nothing: role selection
-- only ever writes 'retailer' or 'seller' (components/forms/RoleSelector.tsx),
-- and the wholesaler/manufacturer split lives in seller_details.seller_type.
--
-- Every client that consumes these RPCs treats an error or an empty result
-- as "no distance filter -> show everything":
--   services/productSearchService.ts   ("will search all products without seller filter")
--   components/home/CategoryGrid.tsx   ("Showing all products")
--   app/(main)/screens/category/[id].tsx
--   app/(main)/retailer/categories/[category].tsx
-- So a permanently failing RPC silently disabled the distance gate app-wide.
--
-- THE FIX
-- Read the seller's real data: seller_details for seller_type / KYC /
-- coordinates, joined to profiles for identity. Coordinates fall back to
-- profiles.latitude/longitude because app/(main)/wholesaler/index.tsx
-- confirmLocation() writes both, and older rows may only have one.
--
-- Also excludes profiles whose role is 'retailer'. Retailers should never
-- be in seller_details at all, but rows created by the historical retailer
-- KYC bug default to seller_type='wholesaler' and are being kept (no data
-- cleanup). This join condition keeps them out of nearby results without
-- deleting anything.
--
-- Distance stays in KILOMETRES and stays in a real WHERE clause. A bounding
-- box pre-filter is applied first so the (latitude, longitude) index can be
-- used, then the exact haversine distance is enforced.
--
-- Invalid input (null location, non-positive radius) now returns ZERO ROWS
-- instead of RAISE EXCEPTION. Raising was actively harmful: it pushed every
-- caller into its "RPC failed -> show everything" branch. Returning no rows
-- fails closed, which is the correct default for a distance-gated market.
--
-- Parameter names are unchanged (radius_km, user_lat, user_lng) and every
-- caller invokes these by name, so no client change is needed. The returned
-- jsonb keys are a superset of the previous ones.
-- =====================================================================

-- The old body has the same argument types (float, float, float) but an
-- older sibling used a different parameter ORDER, and CREATE OR REPLACE
-- cannot rename parameters. Drop first so the result is deterministic
-- regardless of which variant is currently installed.
DROP FUNCTION IF EXISTS public.find_nearby_wholesalers(FLOAT, FLOAT, FLOAT);
DROP FUNCTION IF EXISTS public.find_nearby_manufacturers(FLOAT, FLOAT, FLOAT);

-- ---------------------------------------------------------------------
-- find_nearby_wholesalers
-- ---------------------------------------------------------------------
CREATE FUNCTION public.find_nearby_wholesalers(
  radius_km FLOAT,
  user_lat FLOAT,
  user_lng FLOAT
)
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  earth_radius FLOAT := 6371;   -- kilometres
  lat_delta    FLOAT;
  lng_delta    FLOAT;
BEGIN
  -- Fail closed: no location or no usable radius means no nearby sellers.
  IF user_lat IS NULL OR user_lng IS NULL OR radius_km IS NULL OR radius_km <= 0 THEN
    RETURN;
  END IF;

  -- Bounding box, so the (latitude, longitude) index can pre-filter.
  -- GREATEST guards against division by zero near the poles.
  lat_delta := radius_km / 111.0;
  lng_delta := radius_km / (111.0 * GREATEST(cos(radians(user_lat)), 0.01));

  RETURN QUERY
  WITH sellers AS (
    SELECT
      sd.user_id,
      sd.business_name,
      sd.owner_name,
      sd.address,
      sd.image_url,
      sd.description,
      sd.seller_type,
      COALESCE(sd.latitude,  p.latitude)  AS lat,
      COALESCE(sd.longitude, p.longitude) AS lng
    FROM seller_details sd
    JOIN profiles p ON p.id = sd.user_id
    WHERE sd.seller_type = 'wholesaler'
      -- retailers must never appear as sellers (legacy leaked rows)
      AND lower(trim(coalesce(p.role, ''))) <> 'retailer'
      AND COALESCE(sd.is_active, true) = true
      AND sd.business_name IS NOT NULL
      AND sd.business_name <> ''
      AND COALESCE(sd.latitude,  p.latitude)  IS NOT NULL
      AND COALESCE(sd.longitude, p.longitude) IS NOT NULL
      -- bounding box pre-filter (degrees)
      AND COALESCE(sd.latitude,  p.latitude)  BETWEEN user_lat - lat_delta AND user_lat + lat_delta
      AND COALESCE(sd.longitude, p.longitude) BETWEEN user_lng - lng_delta AND user_lng + lng_delta
  ),
  measured AS (
    SELECT
      s.*,
      (2 * earth_radius * asin(LEAST(1.0, sqrt(
        pow(sin(radians(s.lat - user_lat) / 2), 2) +
        cos(radians(user_lat)) * cos(radians(s.lat)) *
        pow(sin(radians(s.lng - user_lng) / 2), 2)
      )))) AS distance
    FROM sellers s
  )
  SELECT jsonb_build_object(
    'user_id',       m.user_id,
    'business_name', m.business_name,
    'owner_name',    m.owner_name,
    'address',       m.address,
    'image_url',     m.image_url,
    'description',   m.description,
    'seller_type',   m.seller_type,
    'latitude',      m.lat,
    'longitude',     m.lng,
    'distance',      m.distance
  )
  FROM measured m
  WHERE m.distance <= radius_km   -- the actual distance gate
  ORDER BY m.distance ASC;
END;
$$;

-- ---------------------------------------------------------------------
-- find_nearby_manufacturers (identical, seller_type = 'manufacturer')
-- ---------------------------------------------------------------------
CREATE FUNCTION public.find_nearby_manufacturers(
  radius_km FLOAT,
  user_lat FLOAT,
  user_lng FLOAT
)
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  earth_radius FLOAT := 6371;   -- kilometres
  lat_delta    FLOAT;
  lng_delta    FLOAT;
BEGIN
  IF user_lat IS NULL OR user_lng IS NULL OR radius_km IS NULL OR radius_km <= 0 THEN
    RETURN;
  END IF;

  lat_delta := radius_km / 111.0;
  lng_delta := radius_km / (111.0 * GREATEST(cos(radians(user_lat)), 0.01));

  RETURN QUERY
  WITH sellers AS (
    SELECT
      sd.user_id,
      sd.business_name,
      sd.owner_name,
      sd.address,
      sd.image_url,
      sd.description,
      sd.seller_type,
      COALESCE(sd.latitude,  p.latitude)  AS lat,
      COALESCE(sd.longitude, p.longitude) AS lng
    FROM seller_details sd
    JOIN profiles p ON p.id = sd.user_id
    WHERE sd.seller_type = 'manufacturer'
      AND lower(trim(coalesce(p.role, ''))) <> 'retailer'
      AND COALESCE(sd.is_active, true) = true
      AND sd.business_name IS NOT NULL
      AND sd.business_name <> ''
      AND COALESCE(sd.latitude,  p.latitude)  IS NOT NULL
      AND COALESCE(sd.longitude, p.longitude) IS NOT NULL
      AND COALESCE(sd.latitude,  p.latitude)  BETWEEN user_lat - lat_delta AND user_lat + lat_delta
      AND COALESCE(sd.longitude, p.longitude) BETWEEN user_lng - lng_delta AND user_lng + lng_delta
  ),
  measured AS (
    SELECT
      s.*,
      (2 * earth_radius * asin(LEAST(1.0, sqrt(
        pow(sin(radians(s.lat - user_lat) / 2), 2) +
        cos(radians(user_lat)) * cos(radians(s.lat)) *
        pow(sin(radians(s.lng - user_lng) / 2), 2)
      )))) AS distance
    FROM sellers s
  )
  SELECT jsonb_build_object(
    'user_id',       m.user_id,
    'business_name', m.business_name,
    'owner_name',    m.owner_name,
    'address',       m.address,
    'image_url',     m.image_url,
    'description',   m.description,
    'seller_type',   m.seller_type,
    'latitude',      m.lat,
    'longitude',     m.lng,
    'distance',      m.distance
  )
  FROM measured m
  WHERE m.distance <= radius_km
  ORDER BY m.distance ASC;
END;
$$;

COMMENT ON FUNCTION public.find_nearby_wholesalers(FLOAT, FLOAT, FLOAT) IS
  'Wholesalers within radius_km of (user_lat, user_lng). Reads seller_details joined to profiles; excludes retailer profiles. Distance in km, enforced in WHERE. Returns zero rows on missing location or non-positive radius (fails closed).';

COMMENT ON FUNCTION public.find_nearby_manufacturers(FLOAT, FLOAT, FLOAT) IS
  'Manufacturers within radius_km of (user_lat, user_lng). Reads seller_details joined to profiles; excludes retailer profiles. Distance in km, enforced in WHERE. Returns zero rows on missing location or non-positive radius (fails closed).';

-- ---------------------------------------------------------------------
-- Force PostgREST to refresh its schema cache.
-- Without this the API can keep answering PGRST202 ("Could not find the
-- function public.find_nearby_wholesalers in the schema cache") for a while
-- after the functions exist.
-- ---------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

DO $$
BEGIN
  RAISE NOTICE 'find_nearby_wholesalers/find_nearby_manufacturers now read seller_details and enforce the km radius.';
END $$;

-- =====================================================================
-- SELF CHECK - run these after applying, they are not part of the migration
-- =====================================================================
--
-- 1. Both functions exist with the expected argument list:
--
-- SELECT p.proname, pg_get_function_arguments(p.oid) AS args
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public'
--   AND p.proname IN ('find_nearby_wholesalers', 'find_nearby_manufacturers')
-- ORDER BY p.proname;
--
-- Expected: radius_km double precision, user_lat double precision,
--           user_lng double precision
--
-- 2. The radius is actually enforced. Replace the coordinates with a real
--    retailer's profiles.latitude/longitude. The 5 km call must return a
--    subset of the 100 km call, and every distance must be <= the radius:
--
-- SELECT (r->>'business_name') AS seller, round((r->>'distance')::numeric, 2) AS km
-- FROM public.find_nearby_wholesalers(100, 12.9716, 77.5946) AS r
-- ORDER BY km;
--
-- SELECT count(*) AS within_5km
-- FROM public.find_nearby_wholesalers(5, 12.9716, 77.5946);
--
-- 3. No retailer profile leaks in as a seller (the legacy seller_details rows
--    are intentionally still present, just excluded):
--
-- SELECT count(*) AS retailers_leaking
-- FROM public.find_nearby_wholesalers(100, 12.9716, 77.5946) AS r
-- JOIN public.profiles p ON p.id = (r->>'user_id')::uuid
-- WHERE lower(trim(p.role)) = 'retailer';
--
-- Expected: 0
-- =====================================================================
