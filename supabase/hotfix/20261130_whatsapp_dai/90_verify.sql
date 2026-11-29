set transaction read only;
select json_build_object(
  'functions', (select json_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' order by p.proname)
                from pg_proc p where p.pronamespace = 'public'::regnamespace
                  and p.proname in ('quote_delivery_fee', 'quote_delivery_fee_for_user', 'whatsapp_checkout_preview', 'whatsapp_place_cod_order')),
  'app_keeps_quote', has_function_privilege('authenticated', 'public.quote_delivery_fee(uuid[], numeric, integer)', 'EXECUTE'),
  'app_cannot_place', not has_function_privilege('authenticated', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE')
                      and not has_function_privilege('anon', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE'),
  'app_cannot_preview', not has_function_privilege('authenticated', 'public.whatsapp_checkout_preview(uuid)', 'EXECUTE')
                      and not has_function_privilege('anon', 'public.whatsapp_checkout_preview(uuid)', 'EXECUTE'),
  'service_role_can_place', has_function_privilege('service_role', 'public.whatsapp_place_cod_order(uuid, text)', 'EXECUTE'),
  'whatsapp_orders', (select count(*) from public.orders where notes like 'Placed on WhatsApp%')
);
