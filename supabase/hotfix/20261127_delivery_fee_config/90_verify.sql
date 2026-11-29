set transaction read only;
select
  (select value from public.app_config where key = 'delivery_fee' and is_active) as config,
  has_function_privilege('authenticated', 'public.quote_delivery_fee(uuid[], numeric, integer)', 'EXECUTE') as auth_can_execute,
  has_function_privilege('anon', 'public.quote_delivery_fee(uuid[], numeric, integer)', 'EXECUTE') as anon_can_execute,
  (select is_active from public.cart_nudges where nudge_id = 'min-order-value') as old_nudge_active;
