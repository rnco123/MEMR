import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { partnerDbError } from '@/lib/partner/bookings'
import { loadCreditLines, loadCreditSummary } from '@/lib/partner/credit'
import { loadPartnerSettings, parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { partnerCreditSchema, partnerLedgerQuerySchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Balance and ledger lines, newest first, filtered by date, location and patient. */
export async function GET(request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const { from, to, location, patient } = partnerLedgerQuerySchema.parse(
      Object.fromEntries([...new URL(request.url).searchParams].filter(([, value]) => value))
    )
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const [credit, lines] = await Promise.all([
      loadCreditSummary(admin, tenantId),
      loadCreditLines(admin, tenantId, { from, to, locationId: location }),
    ])
    const name = patient?.toLowerCase()
    const shown = name ? lines.filter((line) => line.patient_name?.toLowerCase().includes(name)) : lines
    return NextResponse.json({ data: { credit, lines: shown.reverse() } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return handleApiError(e)
  }
}

/** Records a payment received from the partner. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can add credit')
    const tenantId = parseTenantId(params.id)
    const input = partnerCreditSchema.parse(await request.json().catch(() => null))
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const amount =
      input.kind === 'top_up' ? input.amount_cents : (await loadPartnerSettings(admin, tenantId)).monthly_amount_cents
    const { data, error } = await admin.rpc('partner_credit_post', {
      p_tenant_id: tenantId,
      p_kind: input.kind,
      p_amount_cents: amount,
      p_request_key: input.request_key,
      p_created_by: user.email ?? user.id,
      p_period: input.kind === 'monthly' ? `${input.month}-01` : null,
      p_note: input.note ?? null,
    })
    if (error?.code === '23505') throw new ValidationError('That month was already recorded')
    if (error?.message?.includes('PARTNER_NOT_FOUND')) throw new ValidationError('Save the partner details first')
    if (error) throw partnerDbError(error)
    const entry = data as { id: number; entry_no: number }
    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      { action: 'partner_credit_added', kind: input.kind, amount_cents: amount, entry_id: entry.id },
      tenantId
    )
    return NextResponse.json({ data: { entry_no: entry.entry_no } }, { status: 201 })
  } catch (e) {
    return handleApiError(e)
  }
}
