-- Hotfix 20261127_kyc_private, step 01 (run as postgres via run.sh).
--
-- 1. Storage policies on storage.objects for every bucket that clients really
--    write to (pg_stat_statements + object owners since 2026-06-17). RLS on
--    storage.objects is DISABLED in production, so these policies do nothing
--    until step 02 enables RLS. They are created first so that step 02 does
--    not break uploads.
--      - seller-kyc (private): a signed-in user may upload, read back and
--        overwrite only KYC_doc/{own uid}/{id_proof|address_proof|business_proof}/<file>.
--        No delete, no anon. service_role (admin portal, edge functions)
--        bypasses RLS.
--      - public buckets product-images, shop-images, building_image,
--        shared-stock-images, profiles, delivery_partners: signed-in users may
--        upload anywhere in the bucket (old builds use several path layouts),
--        but read back / overwrite only their own objects (owner_id). New
--        uploads to profiles/KYC_doc/ are refused, so old builds can no longer
--        put KYC documents in a public bucket.
--      - delivery_partners: anon (delivery app, before login) may upload into
--        id_image/, partner_image/, vehicle_image/. The anon SELECT policy only
--        matches objects created in the last minute: storage's upload query is
--        INSERT ... RETURNING *, which needs a SELECT policy on the new row, but
--        anon must not be able to list the bucket.
-- 2. public.update_kyc_document(uuid,text,text): caller must be the user (or
--    service_role); the value must be a path in the private seller-kyc bucket
--    (KYC_doc/{user}/{type}/<file>) that exists. Public URLs are refused with
--    code KYC_APP_UPDATE_REQUIRED. EXECUTE removed from PUBLIC and anon.
-- 3. seller-kyc bucket: 10 MB limit, images only.
--
-- Single transaction. Preflight aborts on drift from the 2026-11-27 snapshot;
-- postcheck aborts if anything did not take effect. Rollback: 99_rollback.sql.
BEGIN;
-- ---------------------------------------------------------------- preflight
DO $pre$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
             AND policyname LIKE 'kyc20261127%') THEN
    RAISE EXCEPTION 'preflight: kyc20261127 storage policies already exist';
  END IF;
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects') <> 8 THEN
    RAISE EXCEPTION 'preflight: storage.objects policies differ from the snapshot (expected 8)';
  END IF;
  IF (SELECT count(*) FROM storage.buckets
      WHERE (id = 'seller-kyc' AND NOT public AND file_size_limit IS NULL AND allowed_mime_types IS NULL)
         OR (id IN ('profiles', 'product-images', 'shop-images', 'building_image',
                    'shared-stock-images', 'delivery_partners') AND public)) <> 7 THEN
    RAISE EXCEPTION 'preflight: bucket settings differ from the snapshot';
  END IF;
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
      WHERE oid = to_regprocedure('public.update_kyc_document(uuid,text,text)'))
     IS DISTINCT FROM '45e431b09c6cf65fbe1e7e7c81e182f1' THEN
    RAISE EXCEPTION 'preflight: update_kyc_document body differs from the snapshot';
  END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'seller-kyc' AND name LIKE 'KYC_doc/%') THEN
    RAISE EXCEPTION 'preflight: seller-kyc already holds KYC_doc objects';
  END IF;
END
$pre$;
-- ------------------------------------------------ 1a. seller-kyc: KYC documents
CREATE POLICY "kyc20261127 seller-kyc owner insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'seller-kyc'
    AND (storage.foldername(name))[1] = 'KYC_doc'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (storage.foldername(name))[3] IN ('id_proof', 'address_proof', 'business_proof')
    AND coalesce(array_length(storage.foldername(name), 1), 0) = 3
  );
CREATE POLICY "kyc20261127 seller-kyc owner select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'seller-kyc'
    AND (storage.foldername(name))[1] = 'KYC_doc'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  );
CREATE POLICY "kyc20261127 seller-kyc owner update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'seller-kyc'
    AND (storage.foldername(name))[1] = 'KYC_doc'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'seller-kyc'
    AND (storage.foldername(name))[1] = 'KYC_doc'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND (storage.foldername(name))[3] IN ('id_proof', 'address_proof', 'business_proof')
    AND coalesce(array_length(storage.foldername(name), 1), 0) = 3
  );
-- ------------------------------------------- 1b. public buckets, signed-in users
CREATE POLICY "kyc20261127 public buckets authenticated insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('product-images', 'shop-images', 'building_image',
                  'shared-stock-images', 'profiles', 'delivery_partners')
    AND NOT (bucket_id = 'profiles' AND lower(coalesce((storage.foldername(name))[1], '')) = 'kyc_doc')
  );
CREATE POLICY "kyc20261127 public buckets owner select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('product-images', 'shop-images', 'building_image',
                  'shared-stock-images', 'profiles', 'delivery_partners')
    AND owner_id = (SELECT auth.uid())::text
  );
CREATE POLICY "kyc20261127 public buckets owner update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('product-images', 'shop-images', 'building_image',
                  'shared-stock-images', 'profiles', 'delivery_partners')
    AND owner_id = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id IN ('product-images', 'shop-images', 'building_image',
                  'shared-stock-images', 'profiles', 'delivery_partners')
    AND owner_id = (SELECT auth.uid())::text
    AND NOT (bucket_id = 'profiles' AND lower(coalesce((storage.foldername(name))[1], '')) = 'kyc_doc')
  );
-- ------------------------------------- 1c. delivery app uploads before login
CREATE POLICY "kyc20261127 delivery_partners anon insert" ON storage.objects
  FOR INSERT TO anon
  WITH CHECK (
    bucket_id = 'delivery_partners'
    AND (storage.foldername(name))[1] IN ('id_image', 'partner_image', 'vehicle_image')
  );
CREATE POLICY "kyc20261127 delivery_partners anon read-back" ON storage.objects
  FOR SELECT TO anon
  USING (
    bucket_id = 'delivery_partners'
    AND owner_id IS NULL
    AND created_at >= now() - interval '1 minute'
  );
-- ------------------------------------------------ 2. update_kyc_document
CREATE OR REPLACE FUNCTION public.update_kyc_document(p_user_id uuid, p_document_type text, p_document_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.role(), '');
BEGIN
  IF p_document_type IS NULL OR p_document_type NOT IN ('id_proof', 'address_proof', 'business_proof') THEN
    RETURN jsonb_build_object('success', false, 'code', 'KYC_INVALID_TYPE',
      'error', 'Invalid document type. Must be id_proof, address_proof, or business_proof');
  END IF;
  IF p_user_id IS NULL OR (v_role <> 'service_role' AND (v_uid IS NULL OR v_uid <> p_user_id)) THEN
    RETURN jsonb_build_object('success', false, 'code', 'KYC_NOT_OWNER',
      'error', 'You can only upload your own documents.');
  END IF;
  -- Only a path inside the private seller-kyc bucket is accepted. Public URLs
  -- (older app builds) are refused so no new document link points at a
  -- public bucket.
  IF p_document_url IS NULL
     OR p_document_url !~ ('^KYC_doc/' || p_user_id::text || '/' || p_document_type
                           || '/[A-Za-z0-9._-]+\.(jpe?g|png|webp)$') THEN
    RETURN jsonb_build_object('success', false, 'code', 'KYC_APP_UPDATE_REQUIRED',
      'error', 'Please update the Dukaaon app to upload KYC documents.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects o
                 WHERE o.bucket_id = 'seller-kyc' AND o.name = p_document_url) THEN
    RETURN jsonb_build_object('success', false, 'code', 'KYC_FILE_NOT_FOUND',
      'error', 'The uploaded file was not found. Please upload it again.');
  END IF;
  IF p_document_type = 'id_proof' THEN
    UPDATE public.profiles SET id_proof = p_document_url, updated_at = now() WHERE id = p_user_id;
  ELSIF p_document_type = 'address_proof' THEN
    UPDATE public.profiles SET address_proof = p_document_url, updated_at = now() WHERE id = p_user_id;
  ELSE
    UPDATE public.profiles SET business_proof = p_document_url, updated_at = now() WHERE id = p_user_id;
  END IF;
  IF FOUND THEN
    RETURN jsonb_build_object('success', true, 'message', 'Document URL updated successfully');
  END IF;
  RETURN jsonb_build_object('success', false, 'code', 'KYC_PROFILE_NOT_FOUND',
    'error', 'User not found or update failed');
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'KYC_ERROR', 'error', SQLERRM);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.update_kyc_document(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_kyc_document(uuid, text, text) TO authenticated, service_role;
-- ------------------------------------------------ 3. seller-kyc bucket limits
UPDATE storage.buckets
   SET file_size_limit = 10485760,
       allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
 WHERE id = 'seller-kyc';
-- ---------------------------------------------------------------- postcheck
DO $post$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname LIKE 'kyc20261127%') <> 8 THEN
    RAISE EXCEPTION 'postcheck: expected 8 kyc20261127 storage policies';
  END IF;
  IF has_function_privilege('anon', 'public.update_kyc_document(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postcheck: anon can still execute update_kyc_document';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.update_kyc_document(uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postcheck: authenticated lost EXECUTE on update_kyc_document';
  END IF;
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.update_kyc_document(uuid,text,text)'::regprocedure)
     NOT LIKE '%KYC_APP_UPDATE_REQUIRED%' THEN
    RAISE EXCEPTION 'postcheck: update_kyc_document was not replaced';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'seller-kyc' AND NOT public
                 AND file_size_limit = 10485760) THEN
    RAISE EXCEPTION 'postcheck: seller-kyc bucket settings not applied';
  END IF;
END
$post$;
COMMIT;
