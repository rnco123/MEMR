import { clinicTenants, isPartnerTenant } from '@/lib/tenants/types'
import { tenantCreateSchema } from '@/lib/validation'

describe('tenant type', () => {
  it('treats a tenant without a type as a clinic, and keeps partners out of clinic pickers', () => {
    const old = { id: 1 }
    const clinic = { id: 2, tenant_type: 'clinic' as const }
    const partner = { id: 3, tenant_type: 'partner' as const }
    expect(isPartnerTenant(partner)).toBe(true)
    expect(clinicTenants<{ id: number; tenant_type?: 'clinic' | 'partner' }>([old, clinic, partner]).map((t) => t.id)).toEqual([1, 2])
  })

  it('defaults to clinic and refuses unknown types', () => {
    expect(tenantCreateSchema.parse({ name: 'A', tenant_code: 'A' }).tenant_type).toBe('clinic')
    expect(tenantCreateSchema.parse({ name: 'A', tenant_code: 'A', tenant_type: 'partner' }).tenant_type).toBe('partner')
    expect(tenantCreateSchema.safeParse({ name: 'A', tenant_code: 'A', tenant_type: 'other' }).success).toBe(false)
  })
})
