-- Security: stop signed-in users from changing their own role. Additive only.
--
-- "Users can update own profile" checks which row is updated but not which columns, so
-- any signed-in user could set profiles.role (or tenant_id, compliance_access, active)
-- on their own row through the REST API. This guard refuses every column except the ones
-- the profile page edits. Admin and manager changes go through API routes that use the
-- service role and are unaffected.
CREATE OR REPLACE FUNCTION public.guard_profiles_self_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  allowed CONSTANT text[] := ARRAY['full_name', 'avatar_id', 'updated_at'];
BEGIN
  IF current_user IN ('anon', 'authenticated')
     AND (to_jsonb(NEW) - allowed) IS DISTINCT FROM (to_jsonb(OLD) - allowed) THEN
    RAISE EXCEPTION 'Only your name and avatar can be changed on your own profile'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER guard_profiles_self_update
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profiles_self_update();
