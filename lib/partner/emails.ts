import { formatClinicDateOnly } from '@/lib/datetime/clinic-timezone'
import { escapeHtml } from '@/lib/partner/escape-html'
import { formatCents } from '@/lib/partner/money'
import type { PartnerCreditLine, PartnerStatement } from '@/lib/partner/types'

/**
 * Emails to a partner's billing address. They carry visit numbers, never a patient's name:
 * the partner signs in to see who a visit was for, so no patient list sits in an inbox.
 */
export type PartnerEmail = { subject: string; html: string; text: string }

const date = (iso: string) => formatClinicDateOnly(iso, 'en')
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const SIGN_IN = 'Sign in to the MyClinicMD portal to see the patient for each visit.'

function compose(subject: string, intro: string[], rows: [string, string][], outro: string[]): PartnerEmail {
  const paragraph = (value: string) => `<p>${escapeHtml(value)}</p>`
  const table = rows
    .map(
      ([label, amount]) =>
        `<tr><td style="padding:4px 24px 4px 0">${escapeHtml(label)}</td><td style="padding:4px 0;text-align:right">${escapeHtml(amount)}</td></tr>`
    )
    .join('')
  return {
    subject,
    html: `${intro.map(paragraph).join('')}${table ? `<table style="border-collapse:collapse">${table}</table>` : ''}${outro.map(paragraph).join('')}`,
    text: [...intro, '', ...rows.map(([label, amount]) => `${label}: ${amount}`), '', ...outro].join('\n'),
  }
}

const itemLabel = (line: PartnerCreditLine) =>
  `${line.item_name ?? 'Item'}${line.approved_by ? ` (${line.note === 'Urgent care' ? 'urgent care' : 'approved'}: ${line.approved_by})` : ''}`

/** `lines` are every ledger line of one visit; reversed items drop out. */
export function billEmail(partnerName: string, lines: PartnerCreditLine[], balanceCents: number): PartnerEmail {
  const first = lines[0]!
  const live = lines.filter((line) => line.kind === 'charge' && !line.reversed)
  const total = -live.reduce((sum, line) => sum + line.amount_cents, 0)
  const corrected = lines.some((line) => line.kind === 'reversal')
  return compose(
    `${corrected ? 'Corrected bill' : 'Bill'} for visit ${first.booking_id}, ${formatCents(total)}`,
    [`${partnerName}: visit ${first.booking_id} on ${date(first.visit_date ?? '')} at ${first.location_title ?? 'the clinic'}.`],
    [...live.map((line): [string, string] => [itemLabel(line), formatCents(-line.amount_cents)]), ['Total', formatCents(total)]],
    [`This was paid from Partner Credit. Balance now: ${formatCents(balanceCents)}.`, SIGN_IN]
  )
}

export function statementEmail(partnerName: string, statement: PartnerStatement): PartnerEmail {
  const label = (line: PartnerCreditLine) => {
    if (line.kind === 'monthly') return 'Monthly payment'
    if (line.kind === 'top_up') return 'Added credit'
    if (line.kind === 'expiry') return 'Expired credit'
    const visit = `visit ${line.booking_id}, ${date(line.visit_date ?? '')}, ${line.location_title ?? ''}, ${line.item_name ?? ''}`
    return line.kind === 'reversal' ? `Returned: ${visit}` : visit.replace('visit', 'Visit')
  }
  return compose(
    `Partner Credit statement for ${monthName(statement.month)}`,
    [`${partnerName}: Partner Credit statement for ${monthName(statement.month)}.`],
    [
      ['Opening balance', formatCents(statement.opening_cents)],
      ...statement.lines.map((line): [string, string] => [label(line), formatCents(line.amount_cents)]),
      ['Closing balance', formatCents(statement.closing_cents)],
    ],
    [SIGN_IN]
  )
}

export type PartnerAlert = 'low' | 'empty' | 'monthly_late'

export function alertEmail(
  alert: PartnerAlert,
  partnerName: string,
  figures: { balanceCents: number; monthlyCents: number; month: string }
): PartnerEmail {
  const balance = formatCents(figures.balanceCents)
  if (alert === 'monthly_late') {
    return compose(
      `Monthly payment for ${monthName(figures.month)} not received`,
      [`We have not received the ${formatCents(figures.monthlyCents)} monthly payment from ${partnerName} for ${monthName(figures.month)}, which was due on the 1st.`],
      [['Partner Credit now', balance]],
      []
    )
  }
  return alert === 'empty'
    ? compose(
        `Partner Credit for ${partnerName} is used up`,
        [`${partnerName} has no Partner Credit left, so new visits cannot be booked. Visits already booked are not affected.`],
        [['Balance', balance]],
        ['Booking opens again as soon as credit of $1,000 or more is added.']
      )
    : compose(
        `Partner Credit for ${partnerName} is running low`,
        [`${partnerName} is running low on Partner Credit. New visits cannot be booked once it is used up.`],
        [['Balance', balance]],
        ['Credit can be added at any time, from $1,000.']
      )
}
