-- =============================================================================
-- Exact rollback of 01_cleanup_keep_bound_orders.sql.
-- The function body below is the LIVE definition of public.cleanup_pending_orders()
-- read from production (xcpznnkpjgyrpbvpnvit) on 2026-11-18 with
-- pg_get_functiondef (md5(prosrc) = 4b071474fa4d97cfa4de3b697ff097e6).
-- CREATE OR REPLACE keeps the current grants, so this does not undo wave 1.
--
-- WARNING: restoring this brings back the deletion of orders that have a bound
-- Razorpay order. Any such order older than 15 minutes (and its payment intent,
-- by cascade) is deleted on the next cron run, at most 5 minutes later. Run the
-- "bound orders that would be deleted" query in 90_verify.sql first.
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE OR REPLACE FUNCTION public.cleanup_pending_orders()
 RETURNS TABLE(deleted_count integer, deleted_order_ids uuid[])
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_deleted_count INTEGER;
    v_deleted_ids UUID[];
BEGIN
    -- Delete online-payment orders that have been in-flight for longer than
    -- the grace window. The predicate is:
    --   - payment_status still pending (not yet verified)
    --   - not COD/cash (those never enter the online payment flow)
    --   - payment_initiated_at is set (the Razorpay sheet was opened)
    --   - payment_initiated_at is older than 15 minutes (grace window expired)
    --
    -- This predicate cannot match a paid order (mark_order_paid clears
    -- payment_initiated_at in the same statement that sets status to paid)
    -- and cannot match an in-flight order within the grace window.
    WITH deleted_orders AS (
        DELETE FROM orders
        WHERE payment_status = 'pending'
          AND payment_method NOT IN ('cod', 'cash')
          AND payment_initiated_at IS NOT NULL
          AND payment_initiated_at < NOW() - INTERVAL '15 minutes'
        RETURNING id
    )
    SELECT
        COUNT(*)::INTEGER,
        ARRAY_AGG(id)
    INTO v_deleted_count, v_deleted_ids
    FROM deleted_orders;

    RETURN QUERY SELECT v_deleted_count, v_deleted_ids;
END;
$function$;

DO $post$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.cleanup_pending_orders()'::regprocedure)
     <> '4b071474fa4d97cfa4de3b697ff097e6' THEN
    RAISE EXCEPTION 'Postcheck: rollback did not restore the 2026-11-18 body exactly.';
  END IF;
END
$post$;

COMMIT;
