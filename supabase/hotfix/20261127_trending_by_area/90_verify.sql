-- Read-only checks after apply.
set transaction read only;
select
  to_regprocedure('public.get_trending_products(double precision,double precision,double precision,integer)') is not null as fn_exists,
  not has_function_privilege('anon', 'public.get_trending_products(double precision,double precision,double precision,integer)', 'EXECUTE') as anon_blocked,
  has_function_privilege('authenticated', 'public.get_trending_products(double precision,double precision,double precision,integer)', 'EXECUTE') as authenticated_ok,
  (select count(*) from public.get_trending_products(null, null, 10, 10)) as rows_without_location;
