import { buildStatement, creditExpiryDate, creditState, monthStart, nextMonthlyDue } from '@/lib/partner/credit-rules'
import { alertEmail, billEmail, statementEmail } from '@/lib/partner/emails'
import type { PartnerCreditLine } from '@/lib/partner/types'

const line = (patch: Partial<PartnerCreditLine>): PartnerCreditLine => ({
  id: 1, entry_no: 1, kind: 'charge', amount_cents: -5000, balance_after_cents: 0, created_at: '2026-12-10T16:00:00Z',
  created_by: 'Front desk', period: null, note: null, approved_by: null, item_name: 'Consult', booking_id: 7, reversed: false,
  location_id: 5, location_title: 'Dallas', visit_date: '2026-12-10', patient_name: 'Zelda Quill', ...patch,
})

describe('credit status and dates', () => {
  test('state follows the balance, and suspension wins', () => {
    expect(creditState(20_000, 20_000, false)).toBe('active')
    expect(creditState(19_999, 20_000, false)).toBe('low')
    expect(creditState(0, 20_000, false)).toBe('empty')
    expect(creditState(-100, 20_000, false)).toBe('empty')
    expect(creditState(50_000, 20_000, true)).toBe('suspended')
  })
  test('the monthly payment is late from the 6th', () => {
    expect(nextMonthlyDue([], '2026-12-05')).toEqual({ due: '2026-12-01', overdue: false })
    expect(nextMonthlyDue([], '2026-12-06')).toEqual({ due: '2026-12-01', overdue: true })
    expect(nextMonthlyDue(['2026-12-01'], '2026-12-20')).toEqual({ due: '2027-01-01', overdue: false })
    expect(nextMonthlyDue(['2026-12-01', '2027-01-01'], '2026-12-20').due).toBe('2027-02-01')
  })
  test('months and expiry cross years and short months', () => {
    expect(monthStart('2026-01-31', -1)).toBe('2025-12-01')
    expect(creditExpiryDate('2026-12-27')).toBe('2027-06-27')
    expect(creditExpiryDate('2026-08-31')).toBe('2027-02-28')
  })
  test('a statement always adds up', () => {
    const statement = buildStatement('2026-12', [100_000, -5000], [
      line({ kind: 'monthly', amount_cents: 100_000, booking_id: null }),
      line({}),
      line({ kind: 'reversal', amount_cents: 5000 }),
    ])
    expect(statement).toMatchObject({ opening_cents: 95_000, credits_cents: 100_000, charges_cents: 0, closing_cents: 195_000 })
  })
})

describe('partner emails', () => {
  const lines = [
    line({}),
    line({ id: 2, item_name: '<b>Lab</b>', amount_cents: -3000, approved_by: 'Ana', note: 'Approved by partner' }),
    line({ id: 3, item_name: 'X-ray', amount_cents: -9000, reversed: true }),
    line({ id: 4, item_name: 'X-ray', kind: 'reversal', amount_cents: 9000 }),
  ]
  test('a bill totals only what still stands and never names the patient', () => {
    const email = billEmail('Acme', lines, 12_000)
    expect(email.subject).toBe('Corrected bill for visit 7, $80.00')
    expect(email.text).toContain('Lab</b> (approved: Ana): $30.00')
    expect(email.text).not.toContain('X-ray')
    expect(email.html).toContain('&lt;b&gt;Lab')
    expect(JSON.stringify(email)).not.toMatch(/Zelda|Quill/)
  })
  test('a statement shows both balances and never names patients', () => {
    const email = statementEmail('Acme', buildStatement('2026-12', [100_000], lines))
    expect(email.text).toContain('Opening balance: $1,000.00')
    expect(email.text).toContain('Closing balance: $920.00')
    expect(JSON.stringify(email)).not.toMatch(/Zelda|Quill/)
  })
  test('alerts say what happens next', () => {
    const figures = { balanceCents: 0, monthlyCents: 100_000, month: '2026-12' }
    expect(alertEmail('empty', 'Acme', figures).text).toContain('new visits cannot be booked')
    expect(alertEmail('monthly_late', 'Acme', figures).subject).toContain('December 2026')
  })
})
