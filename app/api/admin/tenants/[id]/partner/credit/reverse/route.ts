import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { partnerDbError } from '@/lib/partner/bookings'
import { parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { partnerReverseSchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Returns one charge to the partner. The original line stays in the ledger. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can return a charge')
    const tenantId = parseTenantId(params.id)
    const input = partnerReverseSchema.parse(await request.json().catch(() => null))
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const { error } = await admin.rpc('partner_credit_post', {
      p_tenant_id: tenantId,
      p_kind: 'reversal',
      p_amount_cents: 0,
      p_request_key: `reversal:${input.entry_id}`,
      p_created_by: user.email ?? user.id,
      p_reverses_entry_id: input.entry_id,
      p_note: input.reason,
    })
    if (error) throw partnerDbError(error)
    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      { action: 'partner_charge_returned', entry_id: input.entry_id, reason: input.reason },
      tenantId
    )
    return NextResponse.json({ success: true })
  } catch (e) {
    return handleApiError(e)
  }
}
