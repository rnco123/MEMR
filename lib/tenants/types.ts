/** clinic = owns locations; partner = books into clinic locations and pays from Partner Credit. */
export const TENANT_TYPES = ['clinic', 'partner'] as const
export type TenantType = (typeof TENANT_TYPES)[number]

export type TenantRow = {
  id: number
  name: string
  tenant_code: string
  /** Missing from older rows and responses, which are all clinics. */
  tenant_type?: TenantType
  is_active: boolean
  created_at: string
  updated_at: string | null
}

export function isPartnerTenant(tenant: Pick<TenantRow, 'tenant_type'>): boolean {
  return tenant.tenant_type === 'partner'
}

/** Tenants that can own locations and forms; partners never appear in those pickers. */
export function clinicTenants<T extends Pick<TenantRow, 'tenant_type'>>(tenants: T[]): T[] {
  return tenants.filter((tenant) => !isPartnerTenant(tenant))
}
