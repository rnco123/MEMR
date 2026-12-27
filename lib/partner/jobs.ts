import 'server-only'
import { getClinicDateKey, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { loadCreditLines, loadCreditSummary, loadStatement } from '@/lib/partner/credit'
import { monthStart } from '@/lib/partner/credit-rules'
import { alertEmail, billEmail, statementEmail } from '@/lib/partner/emails'
import { sendNotice, type NoticeCounts } from '@/lib/partner/notices'
import { addDaysIso } from '@/lib/partner/slots'
import { loadPartnerSettings } from '@/lib/partner/store'
import type { PartnerCreditLine } from '@/lib/partner/types'
import { SUPER_ADMIN_EMAILS } from '@/lib/super-admin'
import type { createAdminClient } from '@/lib/supabase/admin'

type Admin = ReturnType<typeof createAdminClient>

/** Bills are looked for this many days back, so a mail outage cannot lose one. */
const BILL_DAYS_BACK = 7
/** The previous month's statement goes out between these days; the agreement allows 10 business days. */
const STATEMENT_DAYS = [2, 12] as const

export type PartnerJobResult = NoticeCounts & { partners: number; expired: number; errors: { tenant_id: number; error: string }[] }

/** Visit bills, credit alerts, monthly statements and credit expiry, for every partner. */
export async function runPartnerJobs(admin: Admin): Promise<PartnerJobResult> {
  const { data, error } = await admin
    .from('partner_settings')
    .select('tenant_id, tenants!inner(name, tenant_type)')
    .eq('tenants.tenant_type', 'partner')
    .order('tenant_id')
  if (error) throw error
  const result: PartnerJobResult = { partners: 0, sent: 0, failed: 0, expired: 0, errors: [] }
  for (const row of data ?? []) {
    result.partners += 1
    try {
      // One partner's problem must not stop the others.
      await runForPartner(admin, row.tenant_id as number, (row.tenants as unknown as { name: string }).name, result)
    } catch (e) {
      result.errors.push({ tenant_id: row.tenant_id as number, error: (e as { message?: string })?.message ?? 'Unknown error' })
    }
  }
  return result
}

async function runForPartner(admin: Admin, tenantId: number, name: string, result: PartnerJobResult): Promise<void> {
  const today = getClinicTodayDateString()
  const settings = await loadPartnerSettings(admin, tenantId)
  const recipients = settings.billing_emails
  const count = ({ sent, failed }: NoticeCounts) => {
    result.sent += sent
    result.failed += failed
  }

  let credit = await loadCreditSummary(admin, tenantId)
  if (credit.credit_expires_on && credit.credit_expires_on <= today && credit.balance_cents > 0) {
    const { error } = await admin.rpc('partner_credit_post', {
      p_tenant_id: tenantId,
      p_kind: 'expiry',
      p_amount_cents: -credit.balance_cents,
      p_request_key: `expiry:${credit.credit_expires_on}`,
      p_created_by: 'Automatic',
      p_note: 'Unused credit expired six months after the agreement ended',
    })
    if (error) throw error
    result.expired += 1
    credit = await loadCreditSummary(admin, tenantId)
  }

  const recent = await loadCreditLines(admin, tenantId, { from: addDaysIso(today, -BILL_DAYS_BACK) })
  const newest = new Map<number, PartnerCreditLine>()
  for (const line of recent) if (line.booking_id) newest.set(line.booking_id, line)
  for (const [bookingId, last] of newest) {
    // A later change to the same visit has a newer entry, so it sends a corrected bill.
    count(
      await sendNotice(admin, tenantId, `bill:${bookingId}:${last.id}`, recipients, async () =>
        billEmail(name, await loadCreditLines(admin, tenantId, { bookingId }), credit.balance_cents)
      )
    )
  }

  if (settings.status === 'active') {
    const everyone = [...recipients, ...SUPER_ADMIN_EMAILS]
    const figures = { balanceCents: credit.balance_cents, monthlyCents: credit.monthly_amount_cents, month: today.slice(0, 7) }
    if ((credit.state === 'low' || credit.state === 'empty') && credit.last_credit) {
      const alert = credit.state
      // Tied to the last payment, so the warning can come again after the next one.
      count(await sendNotice(admin, tenantId, `${alert}:${credit.last_credit.created_at}`, everyone, () => alertEmail(alert, name, figures)))
    }
    // A partner switched on during this month has no payment due on its 1st.
    const activeSince = settings.status_changed_at ? getClinicDateKey(settings.status_changed_at) : today
    if (credit.overdue && activeSince <= monthStart(today)) {
      count(await sendNotice(admin, tenantId, `monthly_late:${figures.month}`, everyone, () => alertEmail('monthly_late', name, figures)))
    }
  }

  const day = Number(today.slice(8))
  if (day >= STATEMENT_DAYS[0] && day <= STATEMENT_DAYS[1]) {
    const month = monthStart(today, -1).slice(0, 7)
    const statement = await loadStatement(admin, tenantId, month)
    if (statement.lines.length > 0 || statement.opening_cents !== 0) {
      count(await sendNotice(admin, tenantId, `statement:${month}`, recipients, () => statementEmail(name, statement)))
    }
  }
}
