import 'server-only'
import { clinicMidnightUtc, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { buildStatement, creditState, monthStart, nextMonthlyDue } from '@/lib/partner/credit-rules'
import { addDaysIso } from '@/lib/partner/slots'
import { loadPartnerSettings } from '@/lib/partner/store'
import type { PartnerCreditLine, PartnerCreditSummary, PartnerStatement } from '@/lib/partner/types'
import type { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/supabase/fetch-pages'

type Admin = ReturnType<typeof createAdminClient>

const LINE_SELECT =
  'id, entry_no, kind, amount_cents, balance_after_cents, created_at, created_by, period, note, approved_by, item_name, booking_id, location_id, locations(title), partner_bookings(visit_date, first_name, last_name)'

type LineRow = Omit<PartnerCreditLine, 'reversed' | 'location_title' | 'visit_date' | 'patient_name'> & {
  locations: { title: string | null } | null
  partner_bookings: { visit_date: string; first_name: string; last_name: string } | null
}

function toLine({ locations, partner_bookings: booking, ...row }: LineRow, reversedIds: Set<number>): PartnerCreditLine {
  return {
    ...row,
    reversed: reversedIds.has(row.id),
    location_title: locations?.title ?? null,
    visit_date: booking?.visit_date ?? null,
    patient_name: booking ? `${booking.first_name} ${booking.last_name}` : null,
  }
}

export type CreditLineFilter = { from?: string; to?: string; locationId?: number; bookingId?: number }

/** Ledger lines, oldest first. Dates are clinic days and both ends are included. */
export async function loadCreditLines(admin: Admin, tenantId: number, filter: CreditLineFilter): Promise<PartnerCreditLine[]> {
  const [rows, reversals] = await Promise.all([
    fetchAllPages((from, to) => {
      let query = admin.from('partner_credit_entries').select(LINE_SELECT).eq('tenant_id', tenantId)
      if (filter.from) query = query.gte('created_at', clinicMidnightUtc(filter.from).toISOString())
      if (filter.to) query = query.lt('created_at', clinicMidnightUtc(addDaysIso(filter.to, 1)).toISOString())
      if (filter.locationId) query = query.eq('location_id', filter.locationId)
      if (filter.bookingId) query = query.eq('booking_id', filter.bookingId)
      return query.order('entry_no', { ascending: true }).range(from, to)
    }),
    fetchAllPages((from, to) => {
      let query = admin.from('partner_credit_entries').select('reverses_entry_id').eq('tenant_id', tenantId).eq('kind', 'reversal')
      if (filter.bookingId) query = query.eq('booking_id', filter.bookingId)
      return query.order('entry_no', { ascending: true }).range(from, to)
    }),
  ])
  const reversedIds = new Set(reversals.map((row) => Number(row.reverses_entry_id)))
  return (rows as unknown as LineRow[]).map((row) => toLine(row, reversedIds))
}

export async function loadCreditSummary(admin: Admin, tenantId: number): Promise<PartnerCreditSummary> {
  const [settings, balance, credits, end] = await Promise.all([
    loadPartnerSettings(admin, tenantId),
    admin.rpc('partner_credit_balance', { p_tenant_id: tenantId }),
    fetchAllPages((from, to) =>
      admin
        .from('partner_credit_entries')
        .select('amount_cents, created_at, period')
        .eq('tenant_id', tenantId)
        .in('kind', ['monthly', 'top_up'])
        .order('entry_no', { ascending: false })
        .range(from, to)
    ),
    admin.from('partner_settings').select('terminated_at, credit_expires_on').eq('tenant_id', tenantId).maybeSingle(),
  ])
  if (balance.error) throw balance.error
  if (end.error) throw end.error
  const { due, overdue } = nextMonthlyDue(
    credits.flatMap((row) => (row.period ? [row.period as string] : [])),
    getClinicTodayDateString()
  )
  const terminatedAt = (end.data?.terminated_at as string | null | undefined) ?? null
  const last = credits[0]
  return {
    balance_cents: Number(balance.data),
    state: creditState(Number(balance.data), settings.low_credit_alert_cents, settings.status !== 'active'),
    monthly_amount_cents: settings.monthly_amount_cents,
    last_credit: last ? { amount_cents: Number(last.amount_cents), created_at: last.created_at as string } : null,
    next_due_on: terminatedAt ? null : due,
    overdue: !terminatedAt && overdue,
    terminated_at: terminatedAt,
    credit_expires_on: (end.data?.credit_expires_on as string | null | undefined) ?? null,
  }
}

/** `month` is YYYY-MM. */
export async function loadStatement(admin: Admin, tenantId: number, month: string): Promise<PartnerStatement> {
  const start = `${month}-01`
  const [before, lines] = await Promise.all([
    fetchAllPages((from, to) =>
      admin
        .from('partner_credit_entries')
        .select('amount_cents')
        .eq('tenant_id', tenantId)
        .lt('created_at', clinicMidnightUtc(start).toISOString())
        .order('entry_no', { ascending: true })
        .range(from, to)
    ),
    loadCreditLines(admin, tenantId, { from: start, to: addDaysIso(monthStart(start, 1), -1) }),
  ])
  return buildStatement(month, before.map((row) => Number(row.amount_cents)), lines)
}
