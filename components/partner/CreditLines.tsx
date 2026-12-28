'use client'

import { formatClinicDateOnly, getClinicDateKey } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import { formatCents } from '@/lib/partner/money'
import type { PartnerCreditLine } from '@/lib/partner/types'

/** Ledger lines for the partner's statement and the admin page. */
export function CreditLines({
  lines,
  action,
}: {
  lines: PartnerCreditLine[]
  action?: (line: PartnerCreditLine) => React.ReactNode
}) {
  const { t, language } = useT()
  if (lines.length === 0) return <p className="text-sm text-slate-600">{t('partner.credit.no_lines')}</p>
  const what = (line: PartnerCreditLine) => {
    if (line.kind === 'monthly') {
      return t('partner.credit.kind.monthly', { month: formatMonth(line.period?.slice(0, 7) ?? '', language) })
    }
    if (!line.booking_id) return t(`partner.credit.kind.${line.kind}`)
    return line.kind === 'reversal' ? t('partner.credit.returned', { item: line.item_name ?? '' }) : line.item_name
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-slate-600">
          <tr className="border-b border-slate-200">
            <th className="py-2 pr-3 font-medium">{t('partner.credit.date')}</th>
            <th className="py-2 pr-3 font-medium">{t('partner.credit.what')}</th>
            <th className="py-2 pr-3 text-right font-medium">{t('partner.credit.amount')}</th>
            <th className="hidden py-2 text-right font-medium sm:table-cell">{t('partner.credit.balance')}</th>
            {action ? <th className="py-2 pl-3"><span className="sr-only">{t('partner.credit.return')}</span></th> : null}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-slate-800">
          {lines.map((line) => (
            <tr key={line.id} className="align-top">
              <td className="whitespace-nowrap py-2 pr-3">
                {formatClinicDateOnly(getClinicDateKey(line.created_at), language)}
              </td>
              <td className="py-2 pr-3">
                <p className="font-medium text-slate-900">{what(line)}</p>
                {line.booking_id ? (
                  <p>
                    {[line.patient_name, line.visit_date && formatClinicDateOnly(line.visit_date, language), line.location_title]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                ) : null}
                {line.approved_by ? <p className="text-slate-600">{t('partner.credit.approved_by', { name: line.approved_by })}</p> : null}
                {line.note && line.note !== 'Approved by partner' ? <p className="text-slate-600">{line.note}</p> : null}
              </td>
              <td className={`whitespace-nowrap py-2 pr-3 text-right tabular-nums ${line.amount_cents > 0 ? 'text-emerald-700' : ''}`}>
                {formatCents(line.amount_cents)}
              </td>
              <td className="hidden whitespace-nowrap py-2 text-right tabular-nums sm:table-cell">{formatCents(line.balance_after_cents)}</td>
              {action ? <td className="py-2 pl-3 text-right">{action(line)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function formatMonth(month: string, language: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return ''
  return new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`)
  )
}

/** The last 12 months, newest first, as YYYY-MM. */
export function recentMonths(today: string): string[] {
  const [year, month] = today.split('-').map(Number) as [number, number]
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0, 7))
}
