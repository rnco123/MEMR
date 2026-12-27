import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { currentPrices, loadPriceHistory } from '@/lib/partner/bookings'
import { parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { partnerPricesSchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

async function loadPrices(admin: ReturnType<typeof createAdminClient>, tenantId: number) {
  const [{ data: services, error }, history] = await Promise.all([
    admin.from('services').select('id, title_en, title_es').order('title_en'),
    loadPriceHistory(admin, tenantId),
  ])
  if (error) throw error
  return { services: services ?? [], history }
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    return NextResponse.json({ data: await loadPrices(admin, tenantId) })
  } catch (e) {
    return handleApiError(e)
  }
}

/** Adds a new price row for each service that really changed; old rows stay as history. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can change prices')
    const tenantId = parseTenantId(params.id)
    const parsed = partnerPricesSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error

    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const { services, history } = await loadPrices(admin, tenantId)
    const known = new Set(services.map((service) => Number(service.id)))
    if (parsed.data.prices.some((price) => !known.has(price.service_id))) throw new ValidationError('Unknown service')

    const current = currentPrices(history)
    const changed = parsed.data.prices.filter((price) => {
      const old = current.get(price.service_id)
      return (
        !old ||
        Number(old.price_cents) !== price.price_cents ||
        old.coverage !== price.coverage ||
        old.offered !== price.offered
      )
    })
    if (changed.length > 0) {
      const { error } = await admin
        .from('partner_prices')
        .insert(changed.map((price) => ({ ...price, tenant_id: tenantId, created_by: user.id })))
      if (error) throw error
      await logAuditEvent(
        'settings_changed',
        'system',
        tenantId,
        { action: 'partner_prices_updated', prices: changed },
        tenantId
      )
    }
    return NextResponse.json({ data: await loadPrices(admin, tenantId) })
  } catch (e) {
    return handleApiError(e)
  }
}
