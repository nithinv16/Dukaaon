-- =====================================================================
-- Server-side serviceability gate on order placement
-- =====================================================================
--
-- WHY
-- Until now the retailer <-> seller distance rule existed only in client
-- code. `store/cart.ts` validates seller<->seller distance (max 3 km) but
-- never retailer<->seller, and `app/(main)/checkout/index.tsx` has no
-- distance logic at all. So a stale cart, a deep link, a replayed request,
-- or any direct PostgREST call could still create an order for a seller
-- 100+ km away. This trigger makes the rule enforceable server-side.
--
-- WHERE IN THE FLOW
-- Orders are inserted BEFORE payment is collected. checkout/index.tsx
-- creates the PENDING order first and only then opens the Razorpay sheet;
-- payment_status is moved to 'paid' afterwards, server-side, by
-- verify-razorpay-payment -> mark_order_paid. Rejecting at INSERT therefore
-- fails the order before any money moves - it cannot strand a paid order.
--
-- WHAT IS CHECKED
--   buyer  = COALESCE(retailer_id, user_id), read via to_jsonb(NEW) so a
--            column that does not exist on this deployment yields NULL
--            instead of raising (retail orders carry user_id)
--   seller = NEW.seller_id
--   buyer coords  <- profiles.latitude/longitude
--   seller coords <- COALESCE(seller_details, profiles) lat/long, because
--                    wholesaler/index.tsx confirmLocation() writes both
--   distance      <- haversine, kilometres
--   rejected when distance > MAX_ORDER_DISTANCE_KM
--
-- WHAT IS DELIBERATELY NOT BLOCKED
--   * Privileged callers (postgres, supabase_admin, service_role) bypass
--     everything, matching 20250712000000_enforce_payment_status_authority.
--     Support tooling and edge functions keep working.
--   * Seller-created orders. When a seller records an order for a walk-in
--     customer the buyer id is the seller's own id, so buyer = seller and
--     the check is skipped.
--   * Orders where either side has NO coordinates. These FAIL OPEN with a
--     warning rather than an exception. Missing coordinates are a data
--     completeness problem, not an abuse signal, and blocking would stop
--     legitimate customers who never captured a location from ordering at
--     all. Tighten this to fail closed once coordinate coverage is known
--     to be complete - see the marked branch below.
-- =====================================================================

CREATE OR REPLACE FUNCTION public.enforce_order_service_radius()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Maximum retailer -> seller distance for a valid order, in kilometres.
  -- Kept in step with the app: the distance slider tops out at 100 km and
  -- the "Explore Sellers" screen hard caps at 100 km.
  max_distance_km CONSTANT FLOAT := 100;
  earth_radius    CONSTANT FLOAT := 6371;

  buyer_id    UUID;
  buyer_lat   FLOAT;
  buyer_lng   FLOAT;
  seller_lat  FLOAT;
  seller_lng  FLOAT;
  distance_km FLOAT;
BEGIN
  -- Privileged callers bypass all checks
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  -- Resolve the buyer via to_jsonb rather than NEW.retailer_id / NEW.user_id
  -- directly. `->> 'missing_column'` yields NULL instead of raising, so this
  -- works whether or not both columns exist on this deployment. Referencing a
  -- column that is absent would make the trigger raise on EVERY insert the
  -- first time the statement is planned, which would block all ordering.
  buyer_id := COALESCE(
    NULLIF(to_jsonb(NEW) ->> 'retailer_id', ''),
    NULLIF(to_jsonb(NEW) ->> 'user_id', '')
  )::UUID;

  -- No identifiable buyer, or a seller recording their own order: nothing to
  -- compare, so there is no distance rule to apply.
  IF buyer_id IS NULL OR NEW.seller_id IS NULL OR buyer_id = NEW.seller_id THEN
    RETURN NEW;
  END IF;

  -- Buyer (retailer) coordinates live in profiles
  SELECT p.latitude, p.longitude
    INTO buyer_lat, buyer_lng
  FROM public.profiles p
  WHERE p.id = buyer_id;

  -- Seller coordinates: seller_details first, profiles as fallback
  SELECT COALESCE(sd.latitude,  p.latitude),
         COALESCE(sd.longitude, p.longitude)
    INTO seller_lat, seller_lng
  FROM public.profiles p
  LEFT JOIN public.seller_details sd ON sd.user_id = p.id
  WHERE p.id = NEW.seller_id;

  -- FAIL OPEN on missing coordinates (see header note). Change this block to
  -- a RAISE EXCEPTION to make the rule strict.
  IF buyer_lat IS NULL OR buyer_lng IS NULL OR seller_lat IS NULL OR seller_lng IS NULL THEN
    RAISE WARNING 'Order % : serviceability not verified (buyer % coords: %, seller % coords: %)',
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

-- DROP first so the migration is re-runnable
DROP TRIGGER IF EXISTS trg_enforce_order_service_radius ON public.orders;

CREATE TRIGGER trg_enforce_order_service_radius
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_service_radius();

COMMENT ON FUNCTION public.enforce_order_service_radius() IS
  'BEFORE INSERT trigger on orders. Rejects an order when the retailer '
  '(retailer_id or user_id) is further than 100 km from the seller. '
  'Skipped for privileged callers, for seller-recorded orders where buyer = '
  'seller, and when either side has no coordinates (fails open with a '
  'warning). Runs before payment is collected, so it cannot strand a paid order.';

DO $$
BEGIN
  RAISE NOTICE 'Order serviceability radius enforced on public.orders (limit 100 km).';
END $$;

-- =====================================================================
-- SELF CHECK - run after applying, not part of the migration
-- =====================================================================
--
-- The trigger is attached:
--
-- SELECT tgname, tgenabled FROM pg_trigger
-- WHERE tgrelid = 'public.orders'::regclass AND NOT tgisinternal;
--
-- Existing orders that would now be rejected (informational only - this
-- migration does not touch existing rows):
--
-- SELECT o.id, o.order_number,
--        round((2 * 6371 * asin(LEAST(1.0, sqrt(
--          pow(sin(radians(COALESCE(sd.latitude, sp.latitude) - bp.latitude) / 2), 2) +
--          cos(radians(bp.latitude)) * cos(radians(COALESCE(sd.latitude, sp.latitude))) *
--          pow(sin(radians(COALESCE(sd.longitude, sp.longitude) - bp.longitude) / 2), 2)
--        ))))::numeric, 1) AS km
-- FROM public.orders o
-- JOIN public.profiles bp ON bp.id = o.user_id
-- JOIN public.profiles sp ON sp.id = o.seller_id
-- LEFT JOIN public.seller_details sd ON sd.user_id = o.seller_id
-- WHERE bp.latitude IS NOT NULL AND COALESCE(sd.latitude, sp.latitude) IS NOT NULL
-- ORDER BY km DESC NULLS LAST
-- LIMIT 20;
-- =====================================================================
