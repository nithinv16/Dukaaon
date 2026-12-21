-- 2026-12-21 rollback: restores the live enforce_order_service_radius() as
-- snapshotted before hotfix 20261221 (md5 0d48c3c94ff3d659421f5c15eb7c77bc).
-- Note: that version never checks app orders (see 01_apply.sql).
-- Also restores cleanup_pending_orders() without step 3 (md5 32c8c97f8d1f171207d344c7035bc746).
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_order_service_radius()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.cleanup_pending_orders()
 RETURNS TABLE(deleted_count integer, deleted_order_ids uuid[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
-- hotfix 20261118_ux_payments: never delete an order that has a Razorpay order
-- bound to it (it may be captured). See supabase/hotfix/20261118_ux_payments.
DECLARE
    v_deleted_count INTEGER;
    v_deleted_ids UUID[];
    v_cancelled_orders INTEGER;
    v_cancelled_masters INTEGER;
BEGIN
    -- 1. Abandoned online orders that never had a Razorpay order bound: nothing
    --    can have been captured, so delete after 15 minutes (as before). The
    --    window counts from the latest attempt on the order or its master order.
    WITH candidates AS (
        SELECT o.id
        FROM orders o
        LEFT JOIN master_orders m ON m.id = o.master_order_id
        WHERE o.payment_status = 'pending'
          AND o.payment_method NOT IN ('cod', 'cash')
          AND o.payment_initiated_at IS NOT NULL
          AND GREATEST(o.payment_initiated_at, m.payment_initiated_at) < NOW() - INTERVAL '15 minutes'
          AND NOT EXISTS (
              SELECT 1 FROM payment_intents pi
              WHERE pi.razorpay_order_id IS NOT NULL
                AND (pi.order_id = o.id
                     OR (o.master_order_id IS NOT NULL AND pi.master_order_id = o.master_order_id))
          )
          -- seller_notifications.order_id has no ON DELETE action; deleting a
          -- referenced row would abort the whole statement.
          AND NOT EXISTS (SELECT 1 FROM seller_notifications sn WHERE sn.order_id = o.id)
        FOR UPDATE OF o SKIP LOCKED
    ),
    deleted_orders AS (
        DELETE FROM orders d
        USING candidates c
        WHERE d.id = c.id
        RETURNING d.id
    )
    SELECT
        COUNT(*)::INTEGER,
        ARRAY_AGG(id)
    INTO v_deleted_count, v_deleted_ids
    FROM deleted_orders;

    -- 2. Orders with a bound Razorpay order whose intent is still open 24 hours
    --    after the latest attempt: cancel, keep the row and the intent so a late
    --    capture can still settle and be refunded.
    WITH stale AS (
        SELECT o.id
        FROM orders o
        LEFT JOIN master_orders m ON m.id = o.master_order_id
        WHERE o.payment_status = 'pending'
          AND o.payment_method NOT IN ('cod', 'cash')
          AND o.payment_initiated_at IS NOT NULL
          AND o.status NOT IN ('cancelled', 'rejected', 'delivered', 'completed')
          AND GREATEST(o.payment_initiated_at, m.payment_initiated_at) < NOW() - INTERVAL '24 hours'
          AND EXISTS (
              SELECT 1 FROM payment_intents pi
              WHERE pi.razorpay_order_id IS NOT NULL
                AND pi.status = 'created'
                AND (pi.order_id = o.id
                     OR (o.master_order_id IS NOT NULL AND pi.master_order_id = o.master_order_id))
          )
        FOR UPDATE OF o SKIP LOCKED
    ),
    cancelled AS (
        UPDATE orders u
        SET status = 'cancelled',
            cancellation_reason = COALESCE(u.cancellation_reason,
                'Online payment was not completed within 24 hours (auto-cancelled)'),
            updated_at = NOW()
        FROM stale s
        WHERE u.id = s.id
        RETURNING u.id, u.master_order_id
    ),
    cancelled_masters AS (
        UPDATE master_orders mm
        SET status = 'cancelled',
            payment_status = 'failed',
            updated_at = NOW()
        WHERE mm.id IN (SELECT c.master_order_id FROM cancelled c WHERE c.master_order_id IS NOT NULL)
          AND mm.payment_status = 'pending'
          -- Only when no child stays active (CTE updates are not visible to this
          -- subquery, so exclude the rows cancelled above explicitly).
          AND NOT EXISTS (
              SELECT 1 FROM orders oo
              WHERE oo.master_order_id = mm.id
                AND oo.status <> 'cancelled'
                AND oo.id NOT IN (SELECT c2.id FROM cancelled c2)
          )
        RETURNING mm.id
    )
    SELECT
        (SELECT COUNT(*)::INTEGER FROM cancelled),
        (SELECT COUNT(*)::INTEGER FROM cancelled_masters)
    INTO v_cancelled_orders, v_cancelled_masters;

    IF v_cancelled_orders > 0 OR v_cancelled_masters > 0 THEN
        RAISE LOG 'cleanup_pending_orders: cancelled % unpaid bound order(s), % master order(s)',
            v_cancelled_orders, v_cancelled_masters;
    END IF;

    RETURN QUERY SELECT v_deleted_count, v_deleted_ids;
END;
$function$
;

COMMIT;
