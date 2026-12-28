import 'server-only'
import { NotFoundError, ValidationError } from '@/lib/api-error-handler'
import type { createAdminClient } from '@/lib/supabase/admin'
import { loginAccess } from '@/lib/partner/access'
import { defaultPartnerSettings, type PartnerSettings, type PartnerUserRow } from '@/lib/partner/types'
import { isPartnerTenant, type TenantRow } from '@/lib/tenants/types'

type Admin = ReturnType<typeof createAdminClient>

export const PARTNER_SETTINGS_SELECT =
  'tenant_id, status, status_reason, status_changed_at, legal_name, contact_name, contact_email, contact_phone, billing_emails, monthly_amount_cents, low_credit_alert_cents'

export function parseTenantId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid tenant id')
  return id
}

/** Loads the tenant and refuses clinics, so clinic tenants can never get partner settings. */
export async function requirePartnerTenant(admin: Admin, tenantId: number): Promise<TenantRow> {
  const { data, error } = await admin
    .from('tenants')
    .select('id, name, tenant_code, tenant_type, is_active, created_at, updated_at')
    .eq('id', tenantId)
    .maybeSingle()
  if (error) throw error
  if (!data || !isPartnerTenant(data as TenantRow)) throw new NotFoundError('Partner not found')
  return data as TenantRow
}

/** A partner without a saved row is suspended, with the default amounts. */
export async function loadPartnerSettings(admin: Admin, tenantId: number): Promise<PartnerSettings> {
  const { data, error } = await admin
    .from('partner_settings')
    .select(PARTNER_SETTINGS_SELECT)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (error) throw error
  return (data as PartnerSettings | null) ?? defaultPartnerSettings(tenantId)
}

export async function loadAllowedLocationIds(admin: Admin, tenantId: number): Promise<number[]> {
  const { data, error } = await admin
    .from('partner_locations')
    .select('location_id')
    .eq('tenant_id', tenantId)
    .eq('allowed', true)
  if (error) throw error
  return (data ?? []).map((row) => Number(row.location_id))
}

/** Switches locations on and off; rows are kept so the history of changes stays readable. */
export async function saveAllowedLocations(
  admin: Admin,
  tenantId: number,
  locationIds: number[],
  actorId: string
): Promise<{ added: number[]; removed: number[] }> {
  if (locationIds.length > 0) {
    const { data, error } = await admin
      .from('locations')
      .select('id, tenant_id, tenants!locations_tenant_id_fkey!inner(tenant_type)')
      .in('id', locationIds)
      .eq('tenants.tenant_type', 'clinic')
    if (error) throw error
    if ((data ?? []).length !== locationIds.length) {
      throw new ValidationError('One or more locations do not exist or do not belong to a clinic')
    }
  }
  const current = new Set(await loadAllowedLocationIds(admin, tenantId))
  const next = new Set(locationIds)
  const added = locationIds.filter((id) => !current.has(id))
  const removed = [...current].filter((id) => !next.has(id))
  const now = new Date().toISOString()
  const rows = [
    ...added.map((id) => ({ location_id: id, allowed: true })),
    ...removed.map((id) => ({ location_id: id, allowed: false })),
  ].map((row) => ({ ...row, tenant_id: tenantId, updated_at: now, updated_by: actorId }))
  if (rows.length > 0) {
    const { error } = await admin.from('partner_locations').upsert(rows, { onConflict: 'tenant_id,location_id' })
    if (error) throw error
  }
  return { added, removed }
}

export type ClinicLocationGroup = { tenant_id: number; tenant_name: string; locations: { id: number; title: string }[] }

/** Every active clinic location, grouped by the clinic that owns it, for the picker. */
export async function loadClinicLocationGroups(admin: Admin): Promise<ClinicLocationGroup[]> {
  const { data, error } = await admin
    .from('locations')
    .select('id, title, tenants!locations_tenant_id_fkey!inner(id, name, tenant_type)')
    .eq('is_active', true)
    .eq('tenants.tenant_type', 'clinic')
    .order('title')
  if (error) throw error
  const groups = new Map<number, ClinicLocationGroup>()
  for (const row of (data ?? []) as unknown as { id: number; title: string | null; tenants: { id: number; name: string } }[]) {
    const group = groups.get(row.tenants.id) ?? { tenant_id: row.tenants.id, tenant_name: row.tenants.name, locations: [] }
    group.locations.push({ id: row.id, title: row.title ?? `#${row.id}` })
    groups.set(row.tenants.id, group)
  }
  return [...groups.values()].sort((a, b) => a.tenant_name.localeCompare(b.tenant_name))
}

export async function loadPartnerUsers(admin: Admin, tenantId: number): Promise<PartnerUserRow[]> {
  const { data, error } = await admin
    .from('partner_users')
    .select('uid, full_name, email, active, access, created_at, partner_user_countries(country, approved_at, allowed)')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []).map((row) => ({
    uid: row.uid as string,
    full_name: row.full_name as string,
    email: row.email as string,
    active: row.active === true,
    access: loginAccess(row.access),
    created_at: row.created_at as string,
    countries: ((row.partner_user_countries ?? []) as { country: string; approved_at: string; allowed: boolean }[])
      .filter((c) => c.allowed)
      .map(({ country, approved_at }) => ({ country, approved_at })),
  }))
}

/** Records each extra country as an approval by a named admin, or withdraws it. */
export async function savePartnerUserCountries(
  admin: Admin,
  uid: string,
  countries: string[],
  actorId: string
): Promise<void> {
  const { data, error } = await admin.from('partner_user_countries').select('country, allowed').eq('uid', uid)
  if (error) throw error
  const allowed = new Set((data ?? []).filter((c) => c.allowed).map((c) => c.country as string))
  const next = new Set(countries)
  const now = new Date().toISOString()
  const rows = [
    // Only new approvals are written, so an existing approval keeps its original date.
    ...countries.filter((c) => !allowed.has(c)).map((country) => ({ country, allowed: true })),
    ...[...allowed].filter((c) => !next.has(c)).map((country) => ({ country, allowed: false })),
  ].map((row) => ({ ...row, uid, approved_by: actorId, approved_at: now }))
  if (rows.length === 0) return
  const { error: saveError } = await admin.from('partner_user_countries').upsert(rows, { onConflict: 'uid,country' })
  if (saveError) throw saveError
}
