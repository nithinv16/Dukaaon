-- Optional one-time data repair for 20261128_order_lifecycle. Independent of
-- 01_apply.sql, but run it AFTER 01 so no new stale rows appear afterwards.
--
-- Cancels master orders and delivery batches that are still open although
-- every child order is cancelled/rejected (2026-11-28: 19 masters, 19 batches; the review counted 5,
-- all 'pending', all cash on delivery, none picked up). Their batch totals are
-- left as ordered. Nothing else needs repair today: no live order has a
-- stranded delivery fee (C) and no open batch with live orders has a stale
-- total (D); the preflight aborts if that changed.
--
-- Use `./run.sh repair`: it saves 02_repair_preview.sql output (ids + statuses)
-- first, as the undo record. If the counts changed, re-run the preview, review,
-- and update the expected numbers below.
BEGIN;

DO $pre$
DECLARE
  v_masters bigint;
  v_batches bigint;
  v_picked bigint;
  v_fee bigint;
  v_stale bigint;
BEGIN
  SELECT count(*) INTO v_masters FROM public.master_orders m
   WHERE coalesce(m.status, 'pending') IN ('pending', 'assigned', 'accepted')
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id)
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));
  SELECT count(*) INTO v_batches FROM public.delivery_batches b
   WHERE coalesce(b.status, 'pending') IN ('pending', 'assigned', 'accepted')
     AND b.actual_pickup_time IS NULL
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id)
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));
  SELECT count(*) INTO v_picked FROM public.delivery_batches b
   WHERE (b.status IN ('picked_up', 'in_transit', 'delivered') OR b.actual_pickup_time IS NOT NULL)
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id)
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));
  -- C: masters with live children whose only fee sits on a cancelled, unpaid child.
  SELECT count(*) INTO v_fee FROM public.master_orders m
   WHERE EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                  AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'))
     AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                      AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected') AND coalesce(o.delivery_fee, 0) > 0)
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                  AND o.status IN ('cancelled', 'rejected') AND coalesce(o.delivery_fee, 0) > 0
                  AND o.payment_status IS DISTINCT FROM 'paid');
  -- D: open batches with live orders whose total differs from the live goods.
  SELECT count(*) INTO v_stale FROM public.delivery_batches b
   WHERE coalesce(b.status, 'pending') NOT IN ('delivered', 'cancelled', 'failed')
     AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id
                  AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'))
     AND b.total_amount IS DISTINCT FROM (
       SELECT coalesce(sum(o.total_amount), 0) FROM public.orders o
        WHERE o.master_order_id = b.master_order_id
          AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));

  IF v_masters <> 19 OR v_batches <> 19 THEN
    RAISE EXCEPTION 'preflight: expected 19 masters / 19 batches to cancel, found % / %. Re-run the preview and update this check.', v_masters, v_batches;
  END IF;
  IF v_picked <> 0 THEN
    RAISE EXCEPTION 'preflight: % picked-up batch(es) with no live orders; handle with support, not this script', v_picked;
  END IF;
  IF v_fee <> 0 OR v_stale <> 0 THEN
    RAISE EXCEPTION 'preflight: % stranded fee(s) / % stale open batch total(s) appeared; extend this repair before running', v_fee, v_stale;
  END IF;
END
$pre$;

UPDATE public.delivery_batches b
   SET status = 'cancelled', updated_at = now()
 WHERE coalesce(b.status, 'pending') IN ('pending', 'assigned', 'accepted')
   AND b.actual_pickup_time IS NULL
   AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id)
   AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id
                    AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));

-- payment_status is not touched (all five are unpaid cash on delivery).
UPDATE public.master_orders m
   SET status = 'cancelled', updated_at = now()
 WHERE coalesce(m.status, 'pending') IN ('pending', 'assigned', 'accepted')
   AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id)
   AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                    AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'));

DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM public.master_orders m
              WHERE coalesce(m.status, 'pending') IN ('pending', 'assigned', 'accepted')
                AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id)
                AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = m.id
                                 AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected')))
     OR EXISTS (SELECT 1 FROM public.delivery_batches b
              WHERE coalesce(b.status, 'pending') IN ('pending', 'assigned', 'accepted')
                AND b.actual_pickup_time IS NULL
                AND EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id)
                AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.master_order_id = b.master_order_id
                                 AND coalesce(o.status, '') NOT IN ('cancelled', 'rejected'))) THEN
    RAISE EXCEPTION 'postcheck: stale masters/batches remain';
  END IF;
END
$post$;

COMMIT;
