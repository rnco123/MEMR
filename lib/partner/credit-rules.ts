import { addDaysIso } from '@/lib/partner/slots'
import type { PartnerCreditLine, PartnerCreditState, PartnerStatement } from '@/lib/partner/types'

/** The monthly payment counts as late from this day of the month. */
export const MONTHLY_LATE_DAY = 6
export const MIN_TOP_UP_CENTS = 100_000

export function creditState(balanceCents: number, lowCents: number, suspended: boolean): PartnerCreditState {
  if (suspended) return 'suspended'
  if (balanceCents <= 0) return 'empty'
  return balanceCents < lowCents ? 'low' : 'active'
}

/** First day of the month `offset` months after the one containing `iso`. */
export function monthStart(iso: string, offset = 0): string {
  const [year, month] = iso.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 10)
}

export function nextMonthlyDue(paidPeriods: string[], today: string): { due: string; overdue: boolean } {
  const paid = new Set(paidPeriods)
  let offset = 0
  while (paid.has(monthStart(today, offset))) offset += 1
  return { due: monthStart(today, offset), overdue: offset === 0 && Number(today.slice(8)) >= MONTHLY_LATE_DAY }
}

/** Unused credit is kept for six months after the agreement ends. */
export function creditExpiryDate(today: string): string {
  const target = monthStart(today, 6)
  const lastDay = Number(addDaysIso(monthStart(today, 7), -1).slice(8))
  return `${target.slice(0, 8)}${String(Math.min(Number(today.slice(8)), lastDay)).padStart(2, '0')}`
}

/** `amountsBefore` are all movements before the month, so opening + lines always equals closing. */
export function buildStatement(month: string, amountsBefore: number[], lines: PartnerCreditLine[]): PartnerStatement {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
  const isCredit = (line: PartnerCreditLine) => line.kind === 'monthly' || line.kind === 'top_up'
  const opening = sum(amountsBefore)
  const credits = sum(lines.filter(isCredit).map((line) => line.amount_cents))
  const charges = sum(lines.filter((line) => !isCredit(line)).map((line) => line.amount_cents))
  return {
    month,
    opening_cents: opening,
    credits_cents: credits,
    charges_cents: charges,
    closing_cents: opening + credits + charges,
    lines,
  }
}

/** The statement for a "sales history only" login. Notes are typed by staff and may name someone. */
export function withoutPatients(statement: PartnerStatement): PartnerStatement {
  return { ...statement, lines: statement.lines.map((line) => ({ ...line, patient_name: null, note: null })) }
}
