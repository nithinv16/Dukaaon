-- Rollback for step 01 (01_apply.sql). Restores the 2026-11-27 live snapshot:
--   - drops the 8 "kyc20261127 ..." storage.objects policies
--   - update_kyc_document: original body (from pg_get_functiondef, \r removed),
--     original ACL {=X,postgres=X,anon=X,authenticated=X,service_role=X}
--   - seller-kyc bucket: file_size_limit NULL, allowed_mime_types NULL
-- Refuses to run while RLS is enabled on storage.objects: dropping the
-- policies then would break every upload. Roll back step 02 first, or keep 01.
-- The other 7 storage policies that existed before (profiles bucket and
-- company-assets) are not touched by 01 or by this rollback.
BEGIN;
DO $pre$
BEGIN
  IF (SELECT relrowsecurity FROM pg_class WHERE oid = 'storage.objects'::regclass) THEN
    RAISE EXCEPTION 'rollback 01: RLS is enabled on storage.objects; roll back step 02 first';
  END IF;
END
$pre$;
DROP POLICY IF EXISTS "kyc20261127 seller-kyc owner insert" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 seller-kyc owner select" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 seller-kyc owner update" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 public buckets authenticated insert" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 public buckets owner select" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 public buckets owner update" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 delivery_partners anon insert" ON storage.objects;
DROP POLICY IF EXISTS "kyc20261127 delivery_partners anon read-back" ON storage.objects;
CREATE OR REPLACE FUNCTION public.update_kyc_document(p_user_id uuid, p_document_type text, p_document_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    -- Validate document type
    IF p_document_type NOT IN ('id_proof', 'address_proof', 'business_proof') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'Invalid document type. Must be id_proof, address_proof, or business_proof'
        );
    END IF;

    -- Update the specific document URL column
    IF p_document_type = 'id_proof' THEN
        UPDATE public.profiles 
        SET id_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    ELSIF p_document_type = 'address_proof' THEN
        UPDATE public.profiles 
        SET address_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    ELSIF p_document_type = 'business_proof' THEN
        UPDATE public.profiles 
        SET business_proof = p_document_url,
            updated_at = NOW()
        WHERE id = p_user_id;
    END IF;

    -- Check if update was successful
    IF FOUND THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Document URL updated successfully'
        );
    ELSE
        RETURN jsonb_build_object(
            'success', false,
            'error', 'User not found or update failed'
        );
    END IF;

EXCEPTION
    WHEN OTHERS THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', SQLERRM
        );
END;
$function$;
GRANT EXECUTE ON FUNCTION public.update_kyc_document(uuid, text, text) TO PUBLIC, anon, authenticated, service_role;
UPDATE storage.buckets SET file_size_limit = NULL, allowed_mime_types = NULL WHERE id = 'seller-kyc';
DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
             AND policyname LIKE 'kyc20261127%') THEN
    RAISE EXCEPTION 'rollback 01 postcheck: kyc20261127 policies remain';
  END IF;
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
      WHERE oid = 'public.update_kyc_document(uuid,text,text)'::regprocedure)
     <> '45e431b09c6cf65fbe1e7e7c81e182f1' THEN
    RAISE EXCEPTION 'rollback 01 postcheck: update_kyc_document body differs from the snapshot';
  END IF;
  IF (SELECT proacl::text FROM pg_proc WHERE oid = 'public.update_kyc_document(uuid,text,text)'::regprocedure)
     <> '{=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}' THEN
    RAISE EXCEPTION 'rollback 01 postcheck: update_kyc_document ACL differs from the snapshot';
  END IF;
END
$post$;
COMMIT;
