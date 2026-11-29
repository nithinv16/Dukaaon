-- Read-only checks after apply.
set transaction read only;
select
  to_regprocedure('public.retailer_order_changeable(uuid)') is not null as changeable_fn,
  to_regprocedure('public.retailer_edit_order(uuid,jsonb)') is not null as edit_fn,
  exists (select 1 from pg_trigger where tgname = 'trg_enforce_retailer_order_changes') as guard_trigger,
  not has_function_privilege('anon', 'public.retailer_edit_order(uuid,jsonb)', 'EXECUTE') as anon_blocked,
  (select count(*) from public.user_notification_settings where whatsapp_enabled) as whatsapp_on,
  (select count(*) from public.user_notification_settings) as settings_rows;
