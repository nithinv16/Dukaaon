-- Read-only post-apply checks. Every row should say ok = true.
set transaction read only;
select check_name, ok from (values
 ('no anon policy on profiles/seller_details',
   not exists (select 1 from pg_policies where schemaname='public' and tablename in ('profiles','seller_details') and 'anon' = any(roles))),
 ('no USING(true) UPDATE on core tables',
   not exists (select 1 from pg_policies where schemaname='public' and cmd='UPDATE' and tablename in ('orders','master_orders','profiles','products','seller_details') and qual='true' and 'authenticated' = any(roles))),
 ('no WITH CHECK(true) INSERT on core tables',
   not exists (select 1 from pg_policies where schemaname='public' and cmd='INSERT' and tablename in ('orders','master_orders','profiles','products','seller_details') and with_check='true' and 'authenticated' = any(roles))),
 ('views are security_invoker',
   (select bool_and(coalesce(array_to_string(reloptions,','),'') like '%security_invoker=true%') from pg_class where relnamespace='public'::regnamespace and relname in ('user_profiles','customer_order_tracking','delivery_partner_batches','cart_summary','ai_orders_view','manual_orders_view','ai_feedback_analytics'))),
 ('RLS on previously open tables',
   (select bool_and(relrowsecurity) from pg_class where relnamespace='public'::regnamespace and relname in ('seller_notifications','user_behavior_logs','user_preferences','enquiry_messages','delivery_partners_backup'))),
 ('update_payment_config service_role only',
   not has_function_privilege('anon','public.update_payment_config(text,jsonb)','EXECUTE') and not has_function_privilege('authenticated','public.update_payment_config(text,jsonb)','EXECUTE')),
 ('delete_pending_online_orders service_role only',
   not has_function_privilege('authenticated','public.delete_pending_online_orders()','EXECUTE')),
 ('profile RPCs not anon',
   not has_function_privilege('anon','public.update_profile_business_details(uuid,text,text,text,text,text)','EXECUTE') and not has_function_privilege('anon','public.update_kyc_document(uuid,text,text)','EXECUTE')),
 ('profile RPCs still authenticated',
   has_function_privilege('authenticated','public.update_kyc_document(uuid,text,text)','EXECUTE') and has_function_privilege('authenticated','public.update_profile_image_url(uuid,text)','EXECUTE')),
 ('17 functions carry the ownership guard',
   (select count(*) = 17 from pg_proc where pronamespace='public'::regnamespace and prosrc like '%hotfix 20261031%')),
 ('cleanup cron still scheduled',
   exists (select 1 from cron.job where command ilike '%cleanup_pending_orders%' and active)),
 ('otp quota installed',
   to_regprocedure('public.consume_otp_send_quota(text,text,interval,integer,interval,integer)') is not null)
) v(check_name, ok);
