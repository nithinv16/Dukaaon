-- Hotfix 20261127_kyc_private, step 03: after the KYC files have been COPIED
-- from bucket profiles to bucket seller-kyc under the same object name
-- (PLAN.md, step "Move the files"), point profiles.id_proof / address_proof /
-- business_proof at the private copy.
--
-- Old value: https://<ref>.supabase.co/storage/v1/object/public/profiles/KYC_doc/<uid>/<type>/<file>
-- New value: KYC_doc/<uid>/<type>/<file>   (object name in bucket seller-kyc)
--
-- The old values are saved first in hotfix_20261127.kyc_links_backup (schema
-- not exposed through the API, no grants to anon/authenticated), so
-- 99_rollback_03.sql can restore them without anyone copying URLs around.
-- Preflight aborts if any link has no copy in seller-kyc.
BEGIN;
-- The profiles BEFORE UPDATE trigger (handle_profile_update) RAISEs a NOTICE
-- containing the phone number; keep it out of the CLI output.
SET LOCAL client_min_messages = warning;
DO $pre$
DECLARE
  v_missing int;
BEGIN
  IF to_regclass('hotfix_20261127.kyc_links_backup') IS NOT NULL THEN
    RAISE EXCEPTION 'preflight: backup table already exists (step 03 already applied?)';
  END IF;
  SELECT count(*) INTO v_missing
  FROM public.profiles p
  CROSS JOIN LATERAL (VALUES ('id_proof', p.id_proof), ('address_proof', p.address_proof),
                             ('business_proof', p.business_proof)) v(col, url)
  WHERE v.url ~ '/storage/v1/object/public/profiles/KYC_doc/'
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = 'seller-kyc'
        AND o.name = substring(v.url FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)'));
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'preflight: % KYC link(s) have no copy in seller-kyc; copy the files first', v_missing;
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles
             WHERE kyc_document_urls IS NOT NULL AND kyc_document_urls::text ~ '/storage/v1/object/') THEN
    RAISE EXCEPTION 'preflight: kyc_document_urls now holds storage links; snapshot said all were {}';
  END IF;
END
$pre$;
CREATE SCHEMA hotfix_20261127;
REVOKE ALL ON SCHEMA hotfix_20261127 FROM PUBLIC, anon, authenticated;
CREATE TABLE hotfix_20261127.kyc_links_backup AS
  SELECT id, id_proof, address_proof, business_proof, now() AS backed_up_at
  FROM public.profiles
  WHERE id_proof ~ '/storage/v1/object/public/profiles/KYC_doc/'
     OR address_proof ~ '/storage/v1/object/public/profiles/KYC_doc/'
     OR business_proof ~ '/storage/v1/object/public/profiles/KYC_doc/';
ALTER TABLE hotfix_20261127.kyc_links_backup ADD PRIMARY KEY (id);
REVOKE ALL ON hotfix_20261127.kyc_links_backup FROM PUBLIC, anon, authenticated;
UPDATE public.profiles p
   SET id_proof = CASE WHEN p.id_proof ~ '/storage/v1/object/public/profiles/KYC_doc/'
                       THEN substring(p.id_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       ELSE p.id_proof END,
       address_proof = CASE WHEN p.address_proof ~ '/storage/v1/object/public/profiles/KYC_doc/'
                       THEN substring(p.address_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       ELSE p.address_proof END,
       business_proof = CASE WHEN p.business_proof ~ '/storage/v1/object/public/profiles/KYC_doc/'
                       THEN substring(p.business_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       ELSE p.business_proof END
 WHERE p.id IN (SELECT id FROM hotfix_20261127.kyc_links_backup);
DO $post$
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles
             WHERE id_proof ~ '/object/public/' OR address_proof ~ '/object/public/'
                OR business_proof ~ '/object/public/') THEN
    RAISE EXCEPTION 'postcheck: public document links remain in profiles';
  END IF;
  IF (SELECT count(*) FROM hotfix_20261127.kyc_links_backup) = 0 THEN
    RAISE WARNING 'postcheck: nothing to rewrite (no public KYC links found)';
  END IF;
END
$post$;
COMMIT;
