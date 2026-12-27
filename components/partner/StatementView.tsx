'use client'

import { CreditLines } from '@/components/partner/CreditLines'
import { useT } from '@/lib/i18n'
import { formatCents } from '@/lib/partner/money'
import type { PartnerStatement } from '@/lib/partner/types'

export function StatementView({ statement }: { statement: PartnerStatement }) {
  const { t } = useT()
  const totals = [
    ['opening', statement.opening_cents],
    ['credits', statement.credits_cents],
    ['charges', statement.charges_cents],
    ['closing', statement.closing_cents],
  ] as const
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {totals.map(([key, cents]) => (
          <div key={key}>
            <dt className="text-xs text-slate-600">{t(`partner.credit.${key}`)}</dt>
            <dd className="text-base font-semibold tabular-nums text-slate-900">{formatCents(cents)}</dd>
          </div>
        ))}
      </dl>
      <CreditLines lines={statement.lines} />
    </div>
  )
}
