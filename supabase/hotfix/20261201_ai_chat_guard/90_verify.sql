set transaction read only;
select json_agg(json_build_object(
  'fn', p.oid::regprocedure::text,
  'owner_check', position('hotfix 20261201' in pg_get_functiondef(p.oid)) > 0,
  'anon', has_function_privilege('anon', p.oid, 'execute'),
  'authenticated', has_function_privilege('authenticated', p.oid, 'execute'),
  'service_role', has_function_privilege('service_role', p.oid, 'execute')) order by p.proname) r
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('get_or_create_ai_conversation','save_ai_message','get_ai_conversation_history','get_user_ai_conversations');
