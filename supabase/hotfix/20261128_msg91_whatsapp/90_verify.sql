set transaction read only;
select template_key, is_enabled, authkey_template_id, msg91_template_name, msg91_template_language
from public.whatsapp_template_config
where template_key in ('NEW_ORDER_RECEIVED', 'ORDER_CANCELLED_BY_RETAILER_to_seller')
order by template_key;
