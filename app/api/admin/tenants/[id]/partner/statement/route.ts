import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { sendEmail } from '@/lib/email/resend-client'
import { loadStatement } from '@/lib/partner/credit'
import { statementEmail } from '@/lib/partner/emails'
import { loadPartnerSettings, parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { partnerMonthSchema } from '@/lib/partner/validation'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const { month } = partnerMonthSchema.parse({ month: new URL(request.url).searchParams.get('month') })
    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    return NextResponse.json({ data: await loadStatement(admin, tenantId, month) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return handleApiError(e)
  }
}

/** Emails a month's statement to the billing addresses, even if it was sent before. */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const { month } = partnerMonthSchema.parse(await request.json().catch(() => null))
    const admin = createAdminClient()
    const tenant = await requirePartnerTenant(admin, tenantId)
    const [{ billing_emails: recipients }, statement] = await Promise.all([
      loadPartnerSettings(admin, tenantId),
      loadStatement(admin, tenantId, month),
    ])
    if (recipients.length === 0) throw new ValidationError('Save a billing email first')
    const email = statementEmail(tenant.name, statement)
    const results = await Promise.allSettled(recipients.map((to) => sendEmail({ to, ...email })))
    const failed = recipients.filter((_, i) => results[i]?.status === 'rejected')
    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      { action: 'partner_statement_sent', month, sent: recipients.length - failed.length, failed: failed.length },
      tenantId
    )
    const first = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
    if (first && failed.length === recipients.length) throw first.reason
    return NextResponse.json({ success: true, sent: recipients.length - failed.length, failed })
  } catch (e) {
    return handleApiError(e)
  }
}
