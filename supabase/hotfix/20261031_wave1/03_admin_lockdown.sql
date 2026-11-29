-- =============================================================================
-- Wave 1 step 3 (OPT-IN): admin portal lockdown.
-- Apply ONLY after confirming how the admin web portal logs in. If the portal
-- reads admin_credentials or writes admin_roles/message_templates with the anon
-- key, this step breaks it until the portal moves to a server-side login.
-- After this: anon cannot read password hashes; admin_roles and message_templates
-- are reachable by service_role only. validate_admin_credentials is untouched.
-- =============================================================================
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP POLICY "Allow anon to read admin credentials for login" ON public.admin_credentials;
DROP POLICY "Admins can delete roles" ON public.admin_roles;
DROP POLICY "Admins can insert roles" ON public.admin_roles;
DROP POLICY "Admins can view all roles" ON public.admin_roles;
DROP POLICY "Admins can update roles" ON public.admin_roles;
DROP POLICY "Admins can delete templates" ON public.message_templates;
DROP POLICY "Admins can insert templates" ON public.message_templates;
DROP POLICY "Admins can view all templates" ON public.message_templates;
DROP POLICY "Admins can update templates" ON public.message_templates;
REVOKE ALL ON public.admin_credentials, public.admin_roles, public.message_templates FROM anon;

COMMIT;
