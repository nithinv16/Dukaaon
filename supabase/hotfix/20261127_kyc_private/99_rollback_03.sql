-- Rollback for step 03: put the old public URLs back from
-- hotfix_20261127.kyc_links_backup. Only columns that still hold the path
-- written by step 03 are restored, so a document the user uploaded again
-- afterwards is kept. The old URLs only work while the original files still
-- exist in bucket profiles (do not delete them before you are sure).
-- The backup table is renamed, not dropped, so step 03 can be re-run.
BEGIN;
SET LOCAL client_min_messages = warning;  -- handle_profile_update NOTICE contains the phone number
DO $pre$
BEGIN
  IF to_regclass('hotfix_20261127.kyc_links_backup') IS NULL THEN
    RAISE EXCEPTION 'rollback 03: backup table hotfix_20261127.kyc_links_backup not found';
  END IF;
END
$pre$;
UPDATE public.profiles p
   SET id_proof = CASE WHEN p.id_proof = substring(b.id_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       THEN b.id_proof ELSE p.id_proof END,
       address_proof = CASE WHEN p.address_proof = substring(b.address_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       THEN b.address_proof ELSE p.address_proof END,
       business_proof = CASE WHEN p.business_proof = substring(b.business_proof FROM '/storage/v1/object/public/profiles/(KYC_doc/[^?#]+)')
                       THEN b.business_proof ELSE p.business_proof END
  FROM hotfix_20261127.kyc_links_backup b
 WHERE p.id = b.id;
ALTER TABLE hotfix_20261127.kyc_links_backup RENAME TO kyc_links_backup_restored;
COMMIT;
