'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CreditLines, formatMonth, recentMonths } from '@/components/partner/CreditLines'
import { StatementView } from '@/components/partner/StatementView'
import { BUTTON, Card, Field, INPUT, PRIMARY, sendJson } from '@/components/partner/admin/ui'
import { formatClinicDateOnly, getClinicDateKey, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import { dollarsToCents, formatCents } from '@/lib/partner/money'
import type { PartnerCreditLine, PartnerCreditState, PartnerCreditSummary, PartnerStatement } from '@/lib/partner/types'

type Data = { credit: PartnerCreditSummary; lines: PartnerCreditLine[] }

const STATE_COLORS: Record<PartnerCreditState, string> = {
  active: 'bg-emerald-50 text-emerald-800',
  low: 'bg-amber-50 text-amber-900',
  empty: 'bg-red-50 text-red-800',
  suspended: 'bg-slate-100 text-slate-700',
}

export function PartnerCreditCard({
  url,
  canEdit,
  locations,
  refreshKey,
  onEnded,
}: {
  url: string
  canEdit: boolean
  locations: { id: number; title: string }[]
  /** Changes when the partner's status or amounts are saved elsewhere on the page. */
  refreshKey: string
  onEnded: () => void
}) {
  const { t, language } = useT()
  const today = getClinicTodayDateString()
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState({ from: `${today.slice(0, 7)}-01`, to: today, location: '', patient: '' })
  const [kind, setKind] = useState<'monthly' | 'top_up'>('monthly')
  const [amount, setAmount] = useState('1000.00')
  const [month, setMonth] = useState<string | null>(null)
  const [statementMonth, setStatementMonth] = useState(today.slice(0, 7))
  const [statement, setStatement] = useState<PartnerStatement | null>(null)
  const [returning, setReturning] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [endReason, setEndReason] = useState('')
  // Kept until the payment is saved, so pressing twice or retrying cannot record it twice.
  const requestKey = useRef<string | null>(null)

  const load = useCallback(async () => {
    try {
      const json = await sendJson<{ data: Data }>(`${url}/credit?${new URLSearchParams(filter)}`)
      setData(json.data)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [url, filter])
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      setStatement(null)
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('partners.load_failed'))
    } finally {
      setBusy(false)
    }
  }

  const dueMonth = data?.credit.next_due_on?.slice(0, 7) ?? today.slice(0, 7)
  const payMonth = month ?? dueMonth
  const addCredit = () => {
    const cents = dollarsToCents(amount)
    if (kind === 'top_up' && cents === null) {
      toast.error(t('partners.amount_invalid'))
      return
    }
    requestKey.current ??= crypto.randomUUID()
    const body = { kind, request_key: requestKey.current, ...(kind === 'monthly' ? { month: payMonth } : { amount_cents: cents }) }
    void run(async () => {
      await sendJson(`${url}/credit`, 'POST', body)
      requestKey.current = null
      setMonth(null)
    }, t('partners.credit_added'))
  }
  const changePayment = (change: () => void) => {
    requestKey.current = null
    change()
  }

  const loadStatement = (value: string) => {
    setStatementMonth(value)
    setStatement(null)
  }

  const credit = data?.credit
  return (
    <Card title={t('partner.credit.title')}>
      {failed ? <p role="alert" className="text-sm text-red-700">{t('partners.load_failed')}</p> : null}
      {!data && !failed ? <p className="text-sm text-slate-600">{t('common.loading')}</p> : null}
      {credit ? (
        <div className="space-y-6">
          <dl className="grid gap-4 sm:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-600">{t('partner.credit.balance')}</dt>
              <dd className="text-2xl font-semibold tabular-nums text-slate-900">{formatCents(credit.balance_cents)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600">{t('partners.credit_status')}</dt>
              <dd>
                <span className={`mt-1 inline-block rounded-full px-3 py-1 text-sm font-semibold ${STATE_COLORS[credit.state]}`}>
                  {t(`partners.credit_state.${credit.state}`)}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600">{t('partners.last_credit')}</dt>
              <dd className="text-sm font-medium text-slate-900">
                {credit.last_credit
                  ? `${formatCents(credit.last_credit.amount_cents)}, ${formatClinicDateOnly(getClinicDateKey(credit.last_credit.created_at), language)}`
                  : t('partners.no_credit_yet')}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600">{t(credit.terminated_at ? 'partners.credit_expires' : 'partners.next_due')}</dt>
              <dd className={`text-sm font-medium ${credit.overdue ? 'text-red-700' : 'text-slate-900'}`}>
                {credit.terminated_at
                  ? formatClinicDateOnly(credit.credit_expires_on, language)
                  : `${formatCents(credit.monthly_amount_cents)}, ${formatClinicDateOnly(credit.next_due_on, language)}`}
              </dd>
            </div>
          </dl>

          {canEdit ? (
            <fieldset className="rounded-lg border border-slate-200 p-4">
              <legend className="px-1 text-sm font-semibold text-slate-900">{t('partners.add_credit')}</legend>
              <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <Field label={t('partners.payment_type')}>
                  <select className={INPUT} value={kind} onChange={(e) => changePayment(() => setKind(e.target.value as typeof kind))}>
                    <option value="monthly">{t('partners.monthly_payment')}</option>
                    <option value="top_up">{t('partner.credit.kind.top_up')}</option>
                  </select>
                </Field>
                {kind === 'monthly' ? (
                  <Field label={t('partners.for_month')}>
                    <input type="month" className={INPUT} value={payMonth} onChange={(e) => changePayment(() => setMonth(e.target.value))} />
                  </Field>
                ) : (
                  <Field label={t('partners.top_up_amount')}>
                    <input className={INPUT} inputMode="decimal" value={amount} onChange={(e) => changePayment(() => setAmount(e.target.value))} />
                  </Field>
                )}
                <button type="button" className={PRIMARY} disabled={busy || (kind === 'monthly' && !payMonth)} onClick={addCredit}>
                  {t('partners.record_payment')}
                </button>
              </div>
            </fieldset>
          ) : null}

          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">{t('partners.visits_and_payments')}</h3>
            <div className="mb-3 grid gap-3 sm:grid-cols-4">
              <Field label={t('partners.from')}>
                <input type="date" className={INPUT} value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} />
              </Field>
              <Field label={t('partners.to')}>
                <input type="date" className={INPUT} value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} />
              </Field>
              <Field label={t('partner.book.clinic')}>
                <select className={INPUT} value={filter.location} onChange={(e) => setFilter({ ...filter, location: e.target.value })}>
                  <option value="">{t('partners.all_clinics')}</option>
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>{location.title}</option>
                  ))}
                </select>
              </Field>
              <Field label={t('partners.patient')}>
                <input className={INPUT} defaultValue={filter.patient} maxLength={100}
                  onBlur={(e) => setFilter({ ...filter, patient: e.target.value.trim() })}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
              </Field>
            </div>
            <CreditLines
              lines={data.lines}
              action={
                canEdit
                  ? (line) =>
                      line.kind === 'charge' && !line.reversed ? (
                        <button
                          type="button"
                          className="text-sm font-medium text-purple-700 hover:underline"
                          onClick={() => {
                            setReason('')
                            setReturning(line.id)
                          }}
                        >
                          {t('partner.credit.return')}
                        </button>
                      ) : null
                  : undefined
              }
            />
            {returning !== null ? (
              <form
                className="mt-3 flex flex-col gap-3 rounded-lg bg-slate-50 p-3 sm:flex-row sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(async () => {
                    await sendJson(`${url}/credit/reverse`, 'POST', { entry_id: returning, reason })
                    setReturning(null)
                  }, t('partners.charge_returned'))
                }}
              >
                <div className="flex-1">
                  <Field label={t('partners.return_reason', { item: data.lines.find((line) => line.id === returning)?.item_name ?? '' })}>
                    <input required autoFocus minLength={3} maxLength={500} className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </Field>
                </div>
                <button type="submit" className={PRIMARY} disabled={busy}>{t('partner.credit.return')}</button>
                <button type="button" className={BUTTON} disabled={busy} onClick={() => setReturning(null)}>{t('common.cancel')}</button>
              </form>
            ) : null}
          </div>

          <div>
            <h3 className="mb-2 text-sm font-semibold text-slate-900">{t('partners.statement')}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-56">
                <Field label={t('partners.for_month')}>
                  <select className={INPUT} value={statementMonth} onChange={(e) => loadStatement(e.target.value)}>
                    {recentMonths(today).map((value) => (
                      <option key={value} value={value}>{formatMonth(value, language)}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <button
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={async () => {
                  try {
                    setStatement((await sendJson<{ data: PartnerStatement }>(`${url}/statement?month=${statementMonth}`)).data)
                  } catch (e) {
                    toast.error((e as Error).message)
                  }
                }}
              >
                {t('partners.statement_view')}
              </button>
              <button
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={() => run(() => sendJson(`${url}/statement`, 'POST', { month: statementMonth }), t('partners.statement_sent'))}
              >
                {t('partners.statement_send')}
              </button>
            </div>
            {statement ? <div className="mt-4"><StatementView statement={statement} /></div> : null}
          </div>

          {canEdit && !credit.terminated_at ? (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-red-700">{t('partners.end_agreement')}</summary>
              <form
                className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(async () => {
                    await sendJson(`${url}/terminate`, 'POST', { reason: endReason })
                    setEndReason('')
                    onEnded()
                  }, t('partners.agreement_ended'))
                }}
              >
                <div className="flex-1">
                  <Field label={t('partners.end_reason')} hint={t('partners.end_hint')}>
                    <input required minLength={3} maxLength={500} className={INPUT} value={endReason} onChange={(e) => setEndReason(e.target.value)} />
                  </Field>
                </div>
                <button type="submit" disabled={busy} className="h-10 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
                  {t('partners.end_agreement')}
                </button>
              </form>
            </details>
          ) : null}
        </div>
      ) : null}
    </Card>
  )
}
