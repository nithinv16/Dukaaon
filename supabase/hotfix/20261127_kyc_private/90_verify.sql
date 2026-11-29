-- Read-only state report for every step of 20261127_kyc_private. One row,
-- counts and booleans only (no user data). Expected values per step are in
-- PLAN.md, "Verification".
set transaction read only;
select
  -- step 01
  (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
     and policyname like 'kyc20261127%') as s01_new_storage_policies,          -- 8
  has_function_privilege('anon', 'public.update_kyc_document(uuid,text,text)', 'EXECUTE')
    as s01_anon_can_call_kyc_rpc,                                              -- false
  coalesce((select prosrc like '%KYC_APP_UPDATE_REQUIRED%' from pg_proc
     where oid = 'public.update_kyc_document(uuid,text,text)'::regprocedure), false)
    as s01_kyc_rpc_hardened,                                                   -- true
  (select public from storage.buckets where id = 'seller-kyc') as s01_seller_kyc_public,  -- false
  (select file_size_limit from storage.buckets where id = 'seller-kyc') as s01_seller_kyc_limit,
  -- step 02
  (select relrowsecurity from pg_class where oid = 'storage.objects'::regclass)
    as s02_storage_rls_enabled,                                                -- true
  -- file move + step 03
  (select count(*) from storage.objects where bucket_id = 'profiles' and name ilike 'KYC_doc/%')
    as move_kyc_objects_left_in_public_bucket,                                 -- 0 after deletion
  (select count(*) from storage.objects where bucket_id = 'seller-kyc' and name like 'KYC_doc/%')
    as move_kyc_objects_in_seller_kyc,
  (select count(*) from public.profiles p
     cross join lateral (values (p.id_proof), (p.address_proof), (p.business_proof)) v(u)
     where v.u ~ '/object/public/') as s03_public_doc_links,                   -- 0
  (select count(*) from public.profiles p
     cross join lateral (values (p.id_proof), (p.address_proof), (p.business_proof)) v(u)
     where v.u like 'KYC_doc/%') as s03_private_doc_paths,
  (select count(*) from public.profiles p
     cross join lateral (values (p.id_proof), (p.address_proof), (p.business_proof)) v(u)
     where v.u like 'KYC_doc/%'
       and not exists (select 1 from storage.objects o where o.bucket_id = 'seller-kyc' and o.name = v.u))
    as s03_paths_without_file,                                                 -- 0
  -- step 04
  has_table_privilege('anon', 'public.profiles', 'SELECT') as s04_anon_table_select,      -- false
  has_column_privilege('anon', 'public.profiles', 'id_proof', 'SELECT') as s04_anon_id_proof,  -- false
  has_column_privilege('anon', 'public.profiles', 'phone_number', 'SELECT') as s04_anon_phone, -- false
  has_column_privilege('anon', 'public.profiles', 'business_details', 'SELECT') as s04_anon_business_details, -- true
  has_table_privilege('anon', 'public.user_profiles', 'SELECT') as s04_anon_user_profiles;    -- false
