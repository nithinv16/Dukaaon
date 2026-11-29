-- Template names as approved in MSG91 (screenshot from the owner, 2026-11-28).
-- Variables must keep the same order as today:
--   NEW_ORDER_RECEIVED                     {{1}} order no, {{2}} buyer, {{3}} total, {{4}} items
--   ORDER_CANCELLED_BY_RETAILER_to_seller  {{1}} seller, {{2}} order no, {{3}} buyer, {{4}} payment status, {{5}} date
BEGIN;
UPDATE public.whatsapp_template_config SET msg91_template_name = 'new_order_received1', msg91_template_language = 'en'
 WHERE template_key = 'NEW_ORDER_RECEIVED';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'order_cancelled_by_retailer_to_seller1', msg91_template_language = 'en'
 WHERE template_key = 'ORDER_CANCELLED_BY_RETAILER_to_seller';
-- The other approved templates, for when their senders exist:
UPDATE public.whatsapp_template_config SET msg91_template_name = 'order_cancelled_by_seller1'  WHERE template_key = 'ORDER_CANCELLED_BY_SELLER';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'admin_new_order_alert'      WHERE template_key = 'ADMIN_NEW_ORDER_ALERT';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'admin_order_place1'         WHERE template_key = 'ADMIN_ORDER_PLACED';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'general_response1'          WHERE template_key = 'GENERAL_RESPONSE';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'reorder_reminder1'          WHERE template_key = 'REORDER_REMINDER';
UPDATE public.whatsapp_template_config SET msg91_template_name = 'delivery_assigned'          WHERE template_key = 'DELIVERY_ASSIGNED';
COMMIT;
