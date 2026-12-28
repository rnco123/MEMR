import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { bridgeGet } from '@/lib/bridge/sync'
import { parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import type { PartnerProductPrice } from '@/lib/partner/types'
import { partnerProductPricesSchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/supabase/fetch-pages'

export const dynamic = 'force-dynamic'

type Product = { id: number; name: string; price_cents: number }

/** Products live in the portal, so the bridge lists them; the partner's prices live here. */
async function loadProductPrices(admin: ReturnType<typeof createAdminClient>, tenantId: number) {
  const [{ products }, history] = await Promise.all([
    bridgeGet<{ products: Product[] }>('/partner-products'),
    fetchAllPages((from, to) =>
      admin
        .from('partner_product_prices')
        .select('id, product_id, product_name, price_cents, coverage, offered, created_at')
        .eq('tenant_id', tenantId)
        .order('id', { ascending: false })
        .range(from, to)
    ),
  ])
  // Newest first, so the first row seen for a product is its current price.
  const current = new Map<number, PartnerProductPrice>()
  for (const row of history as PartnerProductPrice[]) {
    if (!current.has(row.product_id)) current.set(row.product_id, row)
  }
  return { products, current }
}

const toBody = ({ products, current }: Awaited<ReturnType<typeof loadProductPrices>>) => ({
  data: { products, prices: [...current.values()] },
})

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    return NextResponse.json(toBody(await loadProductPrices(admin, tenantId)))
  } catch (e) {
    return handleApiError(e)
  }
}

/** Adds a new price row for each product that really changed; old rows stay as history. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can change prices')
    const tenantId = parseTenantId(params.id)
    const parsed = partnerProductPricesSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error

    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const { products, current } = await loadProductPrices(admin, tenantId)
    const names = new Map(products.map((product) => [product.id, product.name]))
    const rows = parsed.data.prices.map((price) => {
      // A product the clinics stopped selling can still have its price switched off.
      const name = names.get(price.product_id) ?? current.get(price.product_id)?.product_name
      if (!name) throw new ValidationError('Unknown product')
      return { ...price, product_name: name }
    })
    const changed = rows.filter((row) => {
      const old = current.get(row.product_id)
      return (
        !old ||
        Number(old.price_cents) !== row.price_cents ||
        old.coverage !== row.coverage ||
        old.offered !== row.offered
      )
    })
    if (changed.length > 0) {
      const { error } = await admin
        .from('partner_product_prices')
        .insert(changed.map((row) => ({ ...row, tenant_id: tenantId, created_by: user.id })))
      if (error) throw error
      await logAuditEvent(
        'settings_changed',
        'system',
        tenantId,
        { action: 'partner_product_prices_updated', prices: changed },
        tenantId
      )
    }
    return NextResponse.json(toBody(await loadProductPrices(admin, tenantId)))
  } catch (e) {
    return handleApiError(e)
  }
}
