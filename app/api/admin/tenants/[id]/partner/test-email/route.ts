import { NextResponse } from 'next/server'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { sendEmail } from '@/lib/email/resend-client'
import { loadPartnerSettings, parseTenantId, requirePartnerTenant } from '@/lib/partner/store'
import { escapeHtml } from '@/lib/partner/escape-html'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Sends a message with no patient data to the saved billing addresses. */
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    if (!isSuperAdmin(user)) throw new AuthorizationError('Only a super admin can send a billing test email')
    const tenantId = parseTenantId(params.id)
    const admin = createAdminClient()
    const tenant = await requirePartnerTenant(admin, tenantId)
    const { billing_emails: recipients } = await loadPartnerSettings(admin, tenantId)
    if (recipients.length === 0) throw new ValidationError('Save a billing email first')

    const text = `This is a test from MyClinicMD. Invoices and statements for ${tenant.name} will be sent to this address. If you did not expect this, please tell us.`
    const results = await Promise.allSettled(
      recipients.map((to) =>
        sendEmail({
          to,
          subject: `Billing email test for ${tenant.name}`,
          html: `<p>${escapeHtml(text)}</p>`,
          text,
        })
      )
    )
    const failed = recipients.filter((_, i) => results[i]?.status === 'rejected')
    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      { action: 'partner_test_email', sent: recipients.length - failed.length, failed: failed.length },
      tenantId
    )
    if (failed.length === recipients.length) {
      const first = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      throw first?.reason
    }
    return NextResponse.json({ success: true, sent: recipients.length - failed.length, failed })
  } catch (e) {
    return handleApiError(e)
  }
}
