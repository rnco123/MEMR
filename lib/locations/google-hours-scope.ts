/**
 * Which tenants' locations take their opening hours from Google: the daily
 * run, "Sync hours from Google" and the per-location button only cover these.
 *
 * NEXT_PUBLIC_GOOGLE_HOURS_TENANT_IDS, comma-separated tenant ids, so the
 * Locations page and the server read the same list. Default: 1 (Clinica San Miguel).
 */
export function googleHoursTenantIds(): number[] {
  const raw = process.env.NEXT_PUBLIC_GOOGLE_HOURS_TENANT_IDS ?? '1'
  return raw
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
}

export function isGoogleHoursTenant(tenantId: number | null | undefined): boolean {
  return tenantId != null && googleHoursTenantIds().includes(tenantId)
}
