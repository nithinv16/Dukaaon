-- Hotfix 20261127_kyc_private, step 02: turn row level security back on for
-- storage.objects. This is the step that actually closes the hole: while RLS is
-- off, anon can list every bucket and download objects from PRIVATE buckets
-- (verified 2026-11-27 against seller-kyc), and can overwrite or delete any
-- object in any bucket.
--
-- storage.objects is owned by supabase_storage_admin and postgres is not a
-- member of that role, so this ALTER is expected to fail with
-- "42501 must be owner of table objects" when run as postgres. `./run.sh
-- dry-run 02` tells you which case you are in. If it fails, send this file to
-- Supabase support (project xcpznnkpjgyrpbvpnvit) and ask them to run it.
--
-- Run only after 01_apply.sql is committed: without its policies every
-- non-service_role upload fails once RLS is on.
-- Rollback: 99_rollback_02.sql (re-opens everything; emergency only).
BEGIN;
DO $pre$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname LIKE 'kyc20261127%') <> 8 THEN
    RAISE EXCEPTION 'preflight: 01_apply.sql policies are missing; apply step 01 first';
  END IF;
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'preflight: RLS is already enabled on storage.objects';
  END IF;
END
$pre$;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
DO $post$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'postcheck: RLS still disabled on storage.objects';
  END IF;
END
$post$;
COMMIT;
