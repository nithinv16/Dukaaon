-- Undo 01_apply.sql: restore quote_delivery_fee exactly as it was on
-- 2026-11-30 (live snapshot) and drop the three WhatsApp functions.
-- Orders already placed on WhatsApp stay; they are ordinary COD orders.
BEGIN;
CREATE OR REPLACE FUNCTION public.quote_delivery_fee(p_seller_ids uuid[], p_subtotal numeric, p_units integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
$function$
;
DROP FUNCTION IF EXISTS public.whatsapp_place_cod_order(uuid, text);
DROP FUNCTION IF EXISTS public.whatsapp_checkout_preview(uuid);
DROP FUNCTION IF EXISTS public.quote_delivery_fee_for_user(uuid, uuid[], numeric, integer);
DO $$
BEGIN
  IF md5(replace(pg_get_functiondef('public.quote_delivery_fee(uuid[], numeric, integer)'::regprocedure), E'\r', ''))
     <> '07c7cefe7de1d2de93f2f486ee6207d3' THEN
    RAISE EXCEPTION 'rollback: quote_delivery_fee was not restored byte for byte';
  END IF;
END $$;
COMMIT;
