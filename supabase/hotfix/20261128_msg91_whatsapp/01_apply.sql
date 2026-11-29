-- 2026-11-28 WhatsApp moves from AuthKey to MSG91.
-- MSG91 picks a template by its approved NAME and LANGUAGE (not AuthKey's numeric
-- id), so each whatsapp_template_config row gets two optional columns. The edge
-- functions (_shared/whatsappProvider.ts) read them when WHATSAPP_PROVIDER=msg91
-- (the default). authkey_template_id stays, so switching back needs no change.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'whatsapp_template_config'
               AND column_name IN ('msg91_template_name', 'msg91_template_language')) THEN
    RAISE EXCEPTION 'preflight: msg91 columns already exist';
  END IF;
END $$;

ALTER TABLE public.whatsapp_template_config
  ADD COLUMN msg91_template_name text,
  ADD COLUMN msg91_template_language text NOT NULL DEFAULT 'en';

COMMENT ON COLUMN public.whatsapp_template_config.msg91_template_name IS
  'Template name exactly as approved in MSG91 (WhatsApp > Templates). Null = this template is not set up on MSG91.';
COMMENT ON COLUMN public.whatsapp_template_config.msg91_template_language IS
  'Language code of the approved MSG91 template, e.g. en, en_US, hi, ml.';

DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'whatsapp_template_config'
        AND column_name IN ('msg91_template_name', 'msg91_template_language')) <> 2 THEN
    RAISE EXCEPTION 'postcheck: columns not added';
  END IF;
END $$;

COMMIT;
