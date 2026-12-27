'use client'

import { useEffect, useState } from 'react'
import { formatMonth, recentMonths } from '@/components/partner/CreditLines'
import { PARTNER_INPUT } from '@/components/partner/PartnerBookingForm'
import { StatementView } from '@/components/partner/StatementView'
import { Field, sendJson } from '@/components/partner/admin/ui'
import { formatClinicDateOnly, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import { formatCents } from '@/lib/partner/money'
import type { PartnerCreditSummary, PartnerStatement } from '@/lib/partner/types'

type Data = { credit: PartnerCreditSummary; statement: PartnerStatement }

/** The partner's balance and bills. View only: there is nothing here to download. */
export function PartnerCreditSection() {
  const { t, language } = useT()
  const today = getClinicTodayDateString()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    sendJson<{ data: Data }>(`/api/partner/credit?month=${month}`)
      .then((json) => {
        if (!current) return
        setData(json.data)
        setError(null)
      })
      .catch((e: Error) => current && setError(e.message))
    return () => {
      current = false
    }
  }, [month])

  return (
    <section className="select-none rounded-xl border border-slate-200 bg-white p-4 sm:p-5 print:hidden">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{t('partner.credit.title')}</h2>
          {data ? (
            <>
              <p className="text-2xl font-semibold tabular-nums text-slate-900">{formatCents(data.credit.balance_cents)}</p>
              {data.credit.next_due_on ? (
                <p className={`text-sm ${data.credit.overdue ? 'font-medium text-red-700' : 'text-slate-600'}`}>
                  {t(data.credit.overdue ? 'partner.credit.overdue' : 'partner.credit.next_due', {
                    amount: formatCents(data.credit.monthly_amount_cents),
                    date: formatClinicDateOnly(data.credit.next_due_on, language),
                  })}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
        <div className="w-full sm:w-56">
          <Field label={t('partner.credit.statement_for')}>
            <select className={PARTNER_INPUT} value={month} onChange={(e) => setMonth(e.target.value)}>
              {recentMonths(today).map((value) => (
                <option key={value} value={value}>{formatMonth(value, language)}</option>
              ))}
            </select>
          </Field>
        </div>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
      {!data && !error ? <p className="mt-3 text-sm text-slate-600">{t('common.loading')}</p> : null}
      {data ? <div className="mt-4"><StatementView statement={data.statement} /></div> : null}
    </section>
  )
}
