-- Hotfix 20261127_kyc_private, step 04: limit what anon (the public API key,
-- no login) can read from profiles. Apply only after an app release whose
-- app/(main)/_layout.tsx no longer runs `profiles.select('*')` without a
-- session (PLAN.md, "App changes"); anon `select=*` fails with 42501 after this.
--
-- Snapshot 2026-11-27: anon has a TABLE-level grant arwdDxt on profiles (no
-- column ACLs, no PUBLIC grant), and RLS policy "Anon can read profiles for
-- auth" USING (true). The policy stays; the table-level SELECT is replaced by a
-- column list. anon keeps its other table privileges (RLS has no anon
-- INSERT/UPDATE/DELETE policy, so they already do nothing).
--
-- Columns kept for anon are the ones seen in real anon queries since
-- 2026-06-17, minus personal data. Removed for anon: phone_number, fcm_token,
-- kyc_document_urls, id_proof, address_proof, business_proof, shop_image,
-- shop_image_url, profile_image_url, kyc_status, location_verified,
-- location_updated_at, referred_by, referral_code, referral_source,
-- total_referrals, total_referral_earnings, wallet_balance.
--
-- public.user_profiles is a view owned by postgres (not security_invoker) that
-- exposes phone_number, fcm_token and kyc_document_urls for every profile; anon
-- loses SELECT on it (only 2 anon calls since 2026-06-17, both `select=*` with
-- a row count, i.e. enumeration).
-- Rollback: 99_rollback_04.sql.
BEGIN;
DO $pre$
BEGIN
  IF (SELECT relacl::text FROM pg_class WHERE oid = 'public.profiles'::regclass)
     IS DISTINCT FROM '{postgres=arwdDxt/postgres,anon=arwdDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}' THEN
    RAISE EXCEPTION 'preflight: profiles table ACL differs from the snapshot';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.profiles'::regclass
             AND attnum > 0 AND cardinality(coalesce(attacl, '{}'::aclitem[])) > 0) THEN
    RAISE EXCEPTION 'preflight: profiles already has column ACLs';
  END IF;
  IF (SELECT relacl::text FROM pg_class WHERE oid = 'public.user_profiles'::regclass)
     IS DISTINCT FROM '{postgres=arwdDxt/postgres,anon=rDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}' THEN
    RAISE EXCEPTION 'preflight: user_profiles ACL differs from the snapshot';
  END IF;
END
$pre$;
REVOKE SELECT ON public.profiles FROM anon;
GRANT SELECT (id, role, status, business_details, latitude, longitude, location_address,
              language, created_at, updated_at)
  ON public.profiles TO anon;
REVOKE SELECT ON public.user_profiles FROM anon;
DO $post$
BEGIN
  IF has_table_privilege('anon', 'public.profiles', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: anon still has table-level SELECT on profiles';
  END IF;
  IF has_column_privilege('anon', 'public.profiles', 'id_proof', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'address_proof', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'business_proof', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'kyc_document_urls', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'phone_number', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'fcm_token', 'SELECT')
     OR has_column_privilege('anon', 'public.profiles', 'wallet_balance', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: anon can still read a sensitive profiles column';
  END IF;
  IF NOT has_column_privilege('anon', 'public.profiles', 'id', 'SELECT')
     OR NOT has_column_privilege('anon', 'public.profiles', 'business_details', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: anon lost a column it should keep';
  END IF;
  IF has_table_privilege('anon', 'public.user_profiles', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: anon can still read user_profiles';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.profiles', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.profiles', 'SELECT') THEN
    RAISE EXCEPTION 'postcheck: authenticated/service_role lost SELECT on profiles';
  END IF;
END
$post$;
COMMIT;
