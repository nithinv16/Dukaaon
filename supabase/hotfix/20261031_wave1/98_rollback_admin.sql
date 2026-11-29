-- Exact rollback of 03_admin_lockdown.sql (from the 2026-10-31 snapshot).
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE POLICY "Allow anon to read admin credentials for login" ON public.admin_credentials AS PERMISSIVE FOR SELECT TO anon
  USING ((status = 'active'::text));
CREATE POLICY "Admins can delete roles" ON public.admin_roles AS PERMISSIVE FOR DELETE TO public
  USING (true);
CREATE POLICY "Admins can insert roles" ON public.admin_roles AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (true);
CREATE POLICY "Admins can view all roles" ON public.admin_roles AS PERMISSIVE FOR SELECT TO public
  USING (true);
CREATE POLICY "Admins can update roles" ON public.admin_roles AS PERMISSIVE FOR UPDATE TO public
  USING (true);
CREATE POLICY "Admins can delete templates" ON public.message_templates AS PERMISSIVE FOR DELETE TO public
  USING (true);
CREATE POLICY "Admins can insert templates" ON public.message_templates AS PERMISSIVE FOR INSERT TO public
  WITH CHECK (true);
CREATE POLICY "Admins can view all templates" ON public.message_templates AS PERMISSIVE FOR SELECT TO public
  USING (true);
CREATE POLICY "Admins can update templates" ON public.message_templates AS PERMISSIVE FOR UPDATE TO public
  USING (true);
GRANT ALL ON public.admin_credentials, public.admin_roles, public.message_templates TO anon;

COMMIT;
