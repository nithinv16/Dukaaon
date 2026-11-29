-- Rollback for 20261128_order_lifecycle/01_apply.sql.
-- Drops the two triggers and their functions and restores
-- update_delivery_batch_status and accept_delivery_batch exactly as they were
-- live on 2026-11-28 (pg_get_functiondef snapshot, \r removed). CREATE OR
-- REPLACE keeps the existing grants, and without a SET clause it also removes
-- the search_path the hotfix pinned, as in the original.
--
-- Not undone: rows the triggers changed while they were live (cancelled
-- masters/batches, moved delivery fees, recomputed batch totals). Those are
-- correct data; see PLAN.md if one must be reverted. 02_repair_existing.sql is
-- a separate data change with its own undo note in PLAN.md.
BEGIN;

DROP TRIGGER IF EXISTS trg_orders_cancel_cascade ON public.orders;
DROP TRIGGER IF EXISTS trg_orders_sync_batch_total ON public.orders;
DROP FUNCTION IF EXISTS public.orders_after_child_cancelled();
DROP FUNCTION IF EXISTS public.orders_sync_delivery_batch_total();

-- ---------------------------------------------- snapshot 2026-11-28 (live)
CREATE OR REPLACE FUNCTION public.update_delivery_batch_status(p_batch_id uuid, p_status text, p_notes text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_master_order_id UUID;
    v_order_status TEXT;
BEGIN
    RAISE NOTICE 'update_delivery_batch_status called with batch_id: %, status: %', p_batch_id, p_status;
    
    -- Map delivery batch status to master order status (all valid values)
    v_order_status := CASE p_status
        WHEN 'accepted' THEN 'accepted'
        WHEN 'picked_up' THEN 'picked_up'
        WHEN 'in_transit' THEN 'in_transit'
        WHEN 'delivered' THEN 'delivered'
        WHEN 'cancelled' THEN 'cancelled'
        WHEN 'failed' THEN 'failed'
        ELSE 'pending'
    END;
    
    RAISE NOTICE 'Mapped status % to order status %', p_status, v_order_status;
    
    -- Update delivery batch
    UPDATE delivery_batches 
    SET 
        status = p_status,
        notes = COALESCE(p_notes, notes),
        actual_pickup_time = CASE WHEN p_status = 'picked_up' THEN NOW() ELSE actual_pickup_time END,
        actual_delivery_time = CASE WHEN p_status = 'delivered' THEN NOW() ELSE actual_delivery_time END,
        updated_at = NOW()
    WHERE id = p_batch_id
    RETURNING master_order_id INTO v_master_order_id;
    
    -- Check if update was successful
    IF v_master_order_id IS NULL THEN
        RAISE NOTICE 'Failed to update delivery batch: %', p_batch_id;
        RETURN FALSE;
    END IF;
    
    -- Update master order status
    UPDATE master_orders 
    SET 
        status = v_order_status,
        actual_delivery_time = CASE WHEN p_status = 'delivered' THEN NOW() ELSE actual_delivery_time END,
        updated_at = NOW()
    WHERE id = v_master_order_id;
    
    -- Update all related individual orders
    UPDATE orders 
    SET 
        status = v_order_status,
        updated_at = NOW()
    WHERE master_order_id = v_master_order_id;
    
    RAISE NOTICE 'Updated master order % and related orders to status %', v_master_order_id, v_order_status;
    
    RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.accept_delivery_batch(p_batch_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
    v_master_order_id UUID;
BEGIN
    RAISE NOTICE 'accept_delivery_batch called with batch_id: %, user_id: %', p_batch_id, p_user_id;
    
    -- Validate inputs
    IF p_batch_id IS NULL OR p_user_id IS NULL THEN
        RAISE NOTICE 'Invalid input parameters';
        RETURN FALSE;
    END IF;
    
    -- Update delivery batch with delivery_partner_id (NOT user_id) and set status to accepted
    UPDATE delivery_batches 
    SET 
        status = 'accepted',
        delivery_partner_id = p_user_id,  -- FIXED: Use delivery_partner_id instead of user_id
        accepted_at = NOW(),
        updated_at = NOW()
    WHERE id = p_batch_id AND status = 'pending'
    RETURNING master_order_id INTO v_master_order_id;
    
    -- Check if update was successful
    IF v_master_order_id IS NULL THEN
        RAISE NOTICE 'Failed to update delivery batch: %', p_batch_id;
        RETURN FALSE;
    END IF;
    
    RAISE NOTICE 'Updated delivery batch % to accepted with delivery_partner_id %', p_batch_id, p_user_id;
    
    -- Update master order status to 'accepted'
    UPDATE master_orders 
    SET 
        status = 'accepted',
        updated_at = NOW()
    WHERE id = v_master_order_id;
    
    RAISE NOTICE 'Updated master order % to accepted', v_master_order_id;
    
    -- Update all individual orders in this master order to 'accepted'
    UPDATE orders 
    SET 
        status = 'accepted',
        updated_at = NOW()
    WHERE master_order_id = v_master_order_id;
    
    RAISE NOTICE 'Updated individual orders for master order % to accepted', v_master_order_id;
    
    RETURN TRUE;
END;
$function$;

-- ------------------------------------------------------------------ postcheck
DO $post$
BEGIN
  IF md5(replace(pg_get_functiondef('public.update_delivery_batch_status(uuid,text,text)'::regprocedure), chr(13), '')) <> 'e6274373c34611cb53d1835243fdb153' THEN
    RAISE EXCEPTION 'rollback postcheck: update_delivery_batch_status does not match the snapshot';
  END IF;
  IF md5(replace(pg_get_functiondef('public.accept_delivery_batch(uuid,uuid)'::regprocedure), chr(13), '')) <> 'a7adfb35510f186e0c4f055ac08b7bfc' THEN
    RAISE EXCEPTION 'rollback postcheck: accept_delivery_batch does not match the snapshot';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.orders'::regclass
              AND tgname IN ('trg_orders_cancel_cascade', 'trg_orders_sync_batch_total'))
     OR to_regprocedure('public.orders_after_child_cancelled()') IS NOT NULL
     OR to_regprocedure('public.orders_sync_delivery_batch_total()') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback postcheck: hotfix triggers/functions still present';
  END IF;
END
$post$;

COMMIT;
