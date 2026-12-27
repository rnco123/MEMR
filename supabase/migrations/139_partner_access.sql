-- Partner tenants: settings, bookable locations and logins. Additive only.
--
-- Partner logins live in partner_users, not in profiles. Every staff check in the app
-- reads profiles.role, so a partner login has no staff role anywhere by construction.
-- All partner reads and writes go through /api/partner using the service role; the
-- database refuses a partner login direct access to every table (policies below).

CREATE TABLE IF NOT EXISTS public.partner_settings (
  tenant_id BIGINT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE RESTRICT,
  -- New partners start suspended: switching one on is a deliberate step.
  status TEXT NOT NULL DEFAULT 'suspended' CHECK (status IN ('active', 'suspended')),
  status_reason TEXT,
  status_changed_at TIMESTAMPTZ,
  status_changed_by UUID,
  legal_name TEXT,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  billing_emails TEXT[] NOT NULL DEFAULT '{}',
  monthly_amount_cents BIGINT NOT NULL DEFAULT 100000 CHECK (monthly_amount_cents >= 0),
  low_credit_alert_cents BIGINT NOT NULL DEFAULT 20000 CHECK (low_credit_alert_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID
);

-- Clinic locations a partner may book, from any clinic tenant. Switched off, not deleted.
-- Its own id is the key on purpose: a (tenant_id, location_id) primary key makes PostgREST
-- see a second path between locations and tenants, and every query that embeds one in the
-- other without naming the foreign key would start failing.
CREATE TABLE IF NOT EXISTS public.partner_locations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  location_id BIGINT NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  allowed BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID,
  UNIQUE (tenant_id, location_id)
);
CREATE INDEX IF NOT EXISTS partner_locations_location_idx
  ON public.partner_locations (location_id) WHERE allowed;

CREATE TABLE IF NOT EXISTS public.partner_users (
  uid UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS partner_users_tenant_idx ON public.partner_users (tenant_id);

-- The US is always allowed. Any other country is a named, dated approval per person.
CREATE TABLE IF NOT EXISTS public.partner_user_countries (
  uid UUID NOT NULL REFERENCES public.partner_users(uid) ON DELETE CASCADE,
  country CHAR(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  allowed BOOLEAN NOT NULL DEFAULT TRUE,
  approved_by UUID NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (uid, country)
);

-- Service role only: row security on, no policies.
ALTER TABLE public.partner_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_user_countries ENABLE ROW LEVEL SECURITY;

-- Lets the audit page filter partner activity by tenant.
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS tenant_id BIGINT;
CREATE INDEX IF NOT EXISTS audit_logs_tenant_created_idx
  ON public.audit_logs (tenant_id, created_at DESC) WHERE tenant_id IS NOT NULL;

-- True for any partner login, including deactivated ones. Tells a caller only about itself.
CREATE OR REPLACE FUNCTION public.is_partner_login()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.partner_users WHERE uid = (SELECT auth.uid()));
$$;

-- Restrictive policies are ANDed with the existing ones: staff access is unchanged,
-- partner logins get nothing. The sub-select makes it one lookup per query, not per row.
DO $$
DECLARE t RECORD;
BEGIN
  FOR t IN
    SELECT n.nspname, c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
      AND (n.nspname = 'public' OR (n.nspname = 'storage' AND c.relname = 'objects'))
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = n.nspname AND p.tablename = c.relname
          AND p.policyname = 'deny_partner_logins')
  LOOP
    EXECUTE format(
      'CREATE POLICY deny_partner_logins ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_partner_login())) '
      'WITH CHECK (NOT (SELECT public.is_partner_login()))', t.nspname, t.relname);
  END LOOP;
END $$;
