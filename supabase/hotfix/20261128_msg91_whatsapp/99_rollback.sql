-- Undo 01 (and 02). Functions fall back to "template not configured" for MSG91;
-- set WHATSAPP_PROVIDER=authkey to use AuthKey ids again.
BEGIN;
ALTER TABLE public.whatsapp_template_config
  DROP COLUMN IF EXISTS msg91_template_name,
  DROP COLUMN IF EXISTS msg91_template_language;
COMMIT;
