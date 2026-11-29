-- 2026-11-27 Trending products by local demand.
--
-- Adds public.get_trending_products(lat, lng, radius_km, limit). It ranks
-- products by how much retailers near the caller have ordered them recently:
--   * Source is orders.items (not purchase_history), so cancelled orders and
--     items removed with "Edit order" stop counting straight away.
--   * Counted orders: not cancelled/rejected/failed, and either cash/COD/credit
--     or paid online. Unpaid online orders do not count.
--   * Window 180 days. Each order counts exp(-age_days / 21), so this week's
--     orders weigh most and old ones fade out.
--   * "Near" = the buyer's profile location is within radius_km of the caller.
--     Area demand ranks first; products ordered elsewhere fill the remaining
--     places so the row is never empty while local data is thin.
--   * Each buyer counts at most once per product per order, and a single
--     buyer's weight per product is capped at 2, so one big shop cannot set
--     the whole list on its own.
-- Returns product ids and an in_area flag only, no counts or buyer data.
-- The app then keeps only available products from sellers in range.
-- SECURITY DEFINER because orders RLS only shows a retailer their own orders.
-- Execute is granted to authenticated only.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_trending_products(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision DEFAULT 10,
  p_limit integer DEFAULT 10
)
RETURNS TABLE (product_id uuid, in_area boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH params AS (
    SELECT
      least(greatest(coalesce(p_radius_km, 10), 1), 100)::double precision AS radius,
      least(greatest(coalesce(p_limit, 10), 1), 50) AS lim
  ),
  recent AS (
    SELECT
      o.id AS order_id,
      coalesce(o.user_id, o.retailer_id) AS buyer_id,
      exp(-greatest(extract(epoch FROM (now() - o.created_at)) / 86400.0, 0) / 21.0) AS w,
      o.items
    FROM orders o
    WHERE o.created_at > now() - interval '180 days'
      AND coalesce(o.status, '') NOT IN ('cancelled', 'canceled', 'rejected', 'failed', 'payment_failed')
      AND (
        coalesce(o.payment_method, 'cod') IN ('cod', 'cash', 'credit')
        OR o.payment_status = 'paid'
      )
      AND jsonb_typeof(o.items) = 'array'
  ),
  lines AS (
    SELECT DISTINCT r.order_id, r.buyer_id, r.w, (it ->> 'product_id')::uuid AS pid
    FROM recent r
    CROSS JOIN LATERAL jsonb_array_elements(r.items) it
    WHERE r.buyer_id IS NOT NULL
      AND (it ->> 'product_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  buyers AS (
    SELECT
      l.pid,
      l.buyer_id,
      least(sum(l.w), 2) AS w,
      (
        p_lat IS NOT NULL AND p_lng IS NOT NULL
        AND pr.latitude IS NOT NULL AND pr.longitude IS NOT NULL
        AND 2 * 6371 * asin(sqrt(
              power(sin(radians(pr.latitude::double precision - p_lat) / 2), 2)
              + cos(radians(p_lat)) * cos(radians(pr.latitude::double precision))
                * power(sin(radians(pr.longitude::double precision - p_lng) / 2), 2)
            )) <= (SELECT radius FROM params)
      ) AS near
    FROM lines l
    LEFT JOIN profiles pr ON pr.id = l.buyer_id
    GROUP BY l.pid, l.buyer_id, pr.latitude, pr.longitude
  ),
  scored AS (
    SELECT
      b.pid,
      coalesce(sum(b.w) FILTER (WHERE b.near), 0) AS area_score,
      count(*) FILTER (WHERE b.near) AS area_buyers,
      sum(b.w) AS all_score
    FROM buyers b
    GROUP BY b.pid
  )
  SELECT s.pid AS product_id, s.area_score > 0 AS in_area
  FROM scored s
  JOIN products p ON p.id = s.pid AND p.status = 'available'
  ORDER BY s.area_score DESC, s.area_buyers DESC, s.all_score DESC, s.pid
  -- Headroom: the app drops products from sellers out of range.
  LIMIT (SELECT lim * 4 FROM params);
$$;

ALTER FUNCTION public.get_trending_products(double precision, double precision, double precision, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_trending_products(double precision, double precision, double precision, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trending_products(double precision, double precision, double precision, integer) TO authenticated;

COMMIT;
