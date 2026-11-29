-- Rollback for step 04: give anon back table-level SELECT on profiles and
-- SELECT on the user_profiles view, as in the 2026-11-27 snapshot.
BEGIN;
REVOKE SELECT (id, role, status, business_details, latitude, longitude, location_address,
               language, created_at, updated_at)
  ON public.profiles FROM anon;
GRANT SELECT ON public.profiles TO anon;
GRANT SELECT ON public.user_profiles TO anon;
DO $post$
BEGIN
  IF (SELECT relacl::text FROM pg_class WHERE oid = 'public.profiles'::regclass)
     IS DISTINCT FROM '{postgres=arwdDxt/postgres,anon=arwdDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}' THEN
    RAISE EXCEPTION 'rollback 04 postcheck: profiles ACL differs from the snapshot';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.profiles'::regclass
             AND attnum > 0 AND cardinality(coalesce(attacl, '{}'::aclitem[])) > 0) THEN
    RAISE EXCEPTION 'rollback 04 postcheck: column ACLs remain on profiles';
  END IF;
  IF (SELECT relacl::text FROM pg_class WHERE oid = 'public.user_profiles'::regclass)
     IS DISTINCT FROM '{postgres=arwdDxt/postgres,anon=rDxt/postgres,authenticated=arwdDxt/postgres,service_role=arwdDxt/postgres}' THEN
    RAISE EXCEPTION 'rollback 04 postcheck: user_profiles ACL differs from the snapshot';
  END IF;
END
$post$;
COMMIT;
