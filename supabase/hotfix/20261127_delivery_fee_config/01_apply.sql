-- 2026-11-27 Delivery fee rules live in the database.
-- Before: the app computed the fee itself (store/cart.ts) and the database
-- stored whatever it was sent; a cart_nudges row promised "free delivery" that
-- never existed. After: one app_config row holds the rules, quote_delivery_fee()
-- applies them, and the app (cart + AI ordering) shows what it returns.
--
-- To change fees or switch on free delivery later, edit app_config
-- key 'delivery_fee'. Example, free delivery from Rs 1000:
--   update app_config set value = jsonb_set(value, '{free_delivery_min_subtotal}', '1000')
--   where key = 'delivery_fee';
-- Set it back to null to turn free delivery off.
BEGIN;

-- Preflight: abort if the objects already exist (drift).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.app_config WHERE key = 'delivery_fee') THEN
    RAISE EXCEPTION 'preflight: app_config delivery_fee already exists';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = 'quote_delivery_fee') THEN
    RAISE EXCEPTION 'preflight: quote_delivery_fee already exists';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cart_nudges WHERE nudge_id = 'min-order-value' AND is_active) THEN
    RAISE EXCEPTION 'preflight: active min-order-value nudge not found';
  END IF;
END $$;

-- Same tiers the app uses today (store/cart.ts calculateDeliveryFee), so no
-- retailer sees a different fee when this goes live.
--   2 wheeler: subtotal < two_wheeler.below_subtotal OR units < two_wheeler.below_units
--   3 wheeler: subtotal <= three_wheeler.max_subtotal OR units <= three_wheeler.max_units
--   4 wheeler: everything else
--   fee = base_fee, plus per_km for every km beyond base_km; rounded to whole rupees.
-- Distance: straight line from the shop to the farthest seller in the cart.
INSERT INTO public.app_config (key, value, description, is_active)
VALUES (
  'delivery_fee',
  '{
     "free_delivery_min_subtotal": null,
     "two_wheeler":   {"below_subtotal": 5000, "below_units": 10, "base_fee": 20, "base_km": 2,   "per_km": 8},
     "three_wheeler": {"max_subtotal": 15000,  "max_units": 30,   "base_fee": 30, "base_km": 1.5, "per_km": 15},
     "four_wheeler":  {"base_fee": 40, "base_km": 1.5, "per_km": 25}
   }'::jsonb,
  'Delivery fee rules used by quote_delivery_fee(). free_delivery_min_subtotal: null = no free delivery; a number = free delivery when the cart subtotal is at least that many rupees.',
  true
);

CREATE OR REPLACE FUNCTION public.quote_delivery_fee(
  p_seller_ids uuid[],
  p_subtotal numeric,
  p_units integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_cfg jsonb;
  v_lat double precision;
  v_lng double precision;
  v_distance double precision;
  v_missing integer;
  v_tier jsonb;
  v_vehicle text;
  v_fee numeric;
  v_free_min numeric;
  v_farthest uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  IF p_seller_ids IS NULL OR cardinality(p_seller_ids) = 0 THEN
    RETURN jsonb_build_object('status', 'no_sellers');
  END IF;

  SELECT value INTO v_cfg FROM app_config WHERE key = 'delivery_fee' AND is_active;
  IF v_cfg IS NULL THEN
    RETURN jsonb_build_object('status', 'not_configured');
  END IF;

  -- The caller's saved shop location (the address orders are delivered to).
  SELECT latitude::double precision, longitude::double precision INTO v_lat, v_lng
  FROM profiles WHERE id = auth.uid();
  IF v_lat IS NULL OR v_lng IS NULL OR (v_lat = 0 AND v_lng = 0) THEN
    RETURN jsonb_build_object('status', 'no_location');
  END IF;

  SELECT count(*) INTO v_missing
  FROM unnest(p_seller_ids) AS s(id)
  LEFT JOIN seller_details sd ON sd.user_id = s.id
  WHERE sd.latitude IS NULL OR sd.longitude IS NULL;
  IF v_missing > 0 THEN
    RETURN jsonb_build_object('status', 'seller_location_missing');
  END IF;

  -- Haversine, km, farthest seller (that seller's order carries the fee).
  SELECT d.user_id, 6371 * 2 * atan2(sqrt(d.a), sqrt(1 - d.a))
  INTO v_farthest, v_distance
  FROM (
    SELECT sd.user_id,
           power(sin(radians(sd.latitude::double precision - v_lat) / 2), 2)
         + cos(radians(v_lat)) * cos(radians(sd.latitude::double precision))
         * power(sin(radians(sd.longitude::double precision - v_lng) / 2), 2) AS a
    FROM seller_details sd
    WHERE sd.user_id = ANY (p_seller_ids)
  ) d
  ORDER BY d.a DESC
  LIMIT 1;

  IF p_subtotal < (v_cfg #>> '{two_wheeler,below_subtotal}')::numeric
     OR p_units < (v_cfg #>> '{two_wheeler,below_units}')::numeric THEN
    v_vehicle := '2 wheeler'; v_tier := v_cfg -> 'two_wheeler';
  ELSIF p_subtotal <= (v_cfg #>> '{three_wheeler,max_subtotal}')::numeric
     OR p_units <= (v_cfg #>> '{three_wheeler,max_units}')::numeric THEN
    v_vehicle := '3 wheeler'; v_tier := v_cfg -> 'three_wheeler';
  ELSE
    v_vehicle := '4 wheeler'; v_tier := v_cfg -> 'four_wheeler';
  END IF;

  v_fee := (v_tier ->> 'base_fee')::numeric
         + greatest(0, v_distance - (v_tier ->> 'base_km')::numeric) * (v_tier ->> 'per_km')::numeric;
  v_fee := round(v_fee);

  v_free_min := nullif(v_cfg ->> 'free_delivery_min_subtotal', '')::numeric;
  IF v_free_min IS NOT NULL AND p_subtotal >= v_free_min THEN
    v_fee := 0;
  END IF;

  RETURN jsonb_build_object(
    'status', 'ok',
    'fee', v_fee,
    'vehicle_type', v_vehicle,
    'distance_km', round(v_distance::numeric, 2),
    'farthest_seller_id', v_farthest,
    'free_delivery_min_subtotal', v_free_min
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.quote_delivery_fee(uuid[], numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_delivery_fee(uuid[], numeric, integer) TO authenticated, service_role;

-- The "Add Rs 500 more to qualify for free delivery" nudge was never true.
-- The app now builds its own free-delivery hint from app_config, so turn it off.
UPDATE public.cart_nudges SET is_active = false, updated_at = now()
WHERE nudge_id = 'min-order-value';

-- Postcheck
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.app_config WHERE key = 'delivery_fee' AND is_active) THEN
    RAISE EXCEPTION 'postcheck: config row missing';
  END IF;
  IF has_function_privilege('anon', 'public.quote_delivery_fee(uuid[], numeric, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postcheck: anon can execute quote_delivery_fee';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cart_nudges WHERE nudge_id = 'min-order-value' AND is_active) THEN
    RAISE EXCEPTION 'postcheck: nudge still active';
  END IF;
END $$;

COMMIT;
