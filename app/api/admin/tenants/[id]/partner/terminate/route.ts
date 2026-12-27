import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { creditExpiryDate } from '@/lib/partner/credit-rules'
import { parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { partnerReasonSchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Ends the agreement: access stops now and unused credit expires in six months. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can end a partner agreement')
    const tenantId = parseTenantId(params.id)
    const { reason } = partnerReasonSchema.parse(await request.json().catch(() => null))
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const now = new Date().toISOString()
    const expiresOn = creditExpiryDate(getClinicTodayDateString())
    const { data, error } = await admin
      .from('partner_settings')
      .update({
        status: 'suspended',
        status_reason: reason,
        status_changed_at: now,
        status_changed_by: user.id,
        terminated_at: now,
        credit_expires_on: expiresOn,
        updated_at: now,
        updated_by: user.id,
      })
      .eq('tenant_id', tenantId)
      .is('terminated_at', null)
      .select('tenant_id')
    if (error) throw error
    if (!data?.length) throw new ValidationError('This agreement has already ended')
    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      { action: 'partner_terminated', reason, credit_expires_on: expiresOn },
      tenantId
    )
    return NextResponse.json({ data: { credit_expires_on: expiresOn } })
  } catch (e) {
    return handleApiError(e)
  }
}
