-- Rollback for 20261120_order_changes_whatsapp. Removes everything 01_apply.sql
-- added. Note: dropping whatsapp_enabled discards everyone's WhatsApp choice.
BEGIN;
DROP TRIGGER IF EXISTS trg_enforce_retailer_order_changes ON public.orders;
DROP FUNCTION IF EXISTS public.enforce_retailer_order_changes();
DROP FUNCTION IF EXISTS public.retailer_edit_order(uuid, jsonb);
DROP FUNCTION IF EXISTS public.retailer_order_changeable(uuid);
ALTER TABLE public.user_notification_settings DROP COLUMN IF EXISTS whatsapp_enabled;
COMMIT;
