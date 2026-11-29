set transaction read only;
select json_build_object(
  'policies', (select json_agg(policyname || ':' || cmd) from pg_policies where tablename = 'cart_nudges'),
  'auth_write', has_table_privilege('authenticated', 'public.cart_nudges', 'INSERT,UPDATE,DELETE'),
  'anon_write', has_table_privilege('anon', 'public.cart_nudges', 'INSERT,UPDATE,DELETE'),
  'auth_read', has_table_privilege('authenticated', 'public.cart_nudges', 'SELECT'),
  'service_write', has_table_privilege('service_role', 'public.cart_nudges', 'UPDATE'),
  'active_banners', (select count(*) from public.cart_nudges where is_active));
