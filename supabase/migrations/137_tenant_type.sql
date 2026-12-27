-- Tenant categories.
--   clinic  : owns locations, staff and patients (every tenant that exists today).
--   partner : owns no locations; books its members into clinic tenants' locations
--             and pays from a prepaid balance (Partner Credit).
-- Apply before deploying the mcm-bridge version that reads tenants.tenant_type.

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS tenant_type TEXT NOT NULL DEFAULT 'clinic';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_tenant_type_check') THEN
    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_tenant_type_check CHECK (tenant_type IN ('clinic', 'partner'));
  END IF;
END $$;

COMMENT ON COLUMN public.tenants.tenant_type IS
  'clinic = owns locations; partner = books into clinic locations and pays from Partner Credit.';
