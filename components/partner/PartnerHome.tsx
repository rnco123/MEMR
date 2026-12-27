'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Field, sendJson } from '@/components/partner/admin/ui'
import { PartnerCreditSection } from '@/components/partner/PartnerCreditSection'
import { PartnerVisitRecordView } from '@/components/partner/PartnerVisitRecordView'
import { PARTNER_BUTTON, PARTNER_INPUT, PARTNER_PRIMARY, PartnerBookingForm } from '@/components/partner/PartnerBookingForm'
import { formatClinicDateOnly, formatClinicTimeSlot, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import type { PartnerBookingRow, PartnerOptions } from '@/lib/partner/types'

export function PartnerHome() {
  const { t } = useT()
  const [options, setOptions] = useState<PartnerOptions | null>(null)
  const [bookings, setBookings] = useState<PartnerBookingRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [booking, setBooking] = useState(false)

  const load = useCallback(async () => {
    try {
      const [nextOptions, nextBookings] = await Promise.all([
        sendJson<{ data: PartnerOptions }>('/api/partner/options'),
        sendJson<{ data: PartnerBookingRow[] }>('/api/partner/bookings'),
      ])
      setOptions(nextOptions.data)
      setBookings(nextBookings.data)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const today = getClinicTodayDateString()
  const upcoming = bookings?.filter((row) => row.visit_date >= today) ?? []
  const past = bookings?.filter((row) => row.visit_date < today).reverse() ?? []
  const nothingOffered = options !== null && options.services.length === 0

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">{t('partner.home.title')}</h1>
          <p className="mt-1 text-sm text-slate-600">{t('partner.home.intro')}</p>
        </div>
        {booking ? null : (
          <button type="button" className={PARTNER_PRIMARY} disabled={!options?.can_book || nothingOffered} onClick={() => setBooking(true)}>
            {t('partner.book.open')}
          </button>
        )}
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {options && (nothingOffered || !options.can_book) ? (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {t(nothingOffered ? 'partner.book.nothing_offered' : 'partner.book.no_credit')}
        </p>
      ) : null}
      {booking && options ? (
        <PartnerBookingForm
          options={options}
          onClose={() => setBooking(false)}
          onBooked={() => {
            setBooking(false)
            void load()
          }}
        />
      ) : null}
      {!bookings && !error ? <p className="text-sm text-slate-600">{t('common.loading')}</p> : null}
      {bookings?.length === 0 ? <p className="text-sm text-slate-600">{t('partner.home.empty')}</p> : null}
      <BookingList title={t('partner.list.upcoming')} rows={upcoming} onChanged={load} />
      <BookingList title={t('partner.list.past')} rows={past} onChanged={load} />
      <PartnerCreditSection />
    </div>
  )
}

function BookingList({ title, rows, onChanged }: { title: string; rows: PartnerBookingRow[]; onChanged: () => Promise<void> }) {
  const { t, language } = useT()
  const [viewing, setViewing] = useState<number | null>(null)
  const [cancelling, setCancelling] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  if (rows.length === 0) return null

  const cancel = async (event: React.FormEvent, id: number) => {
    event.preventDefault()
    setBusy(true)
    try {
      await sendJson(`/api/partner/bookings/${id}/cancel`, 'POST', { reason })
      toast.success(t('partner.list.cancelled'))
      setCancelling(null)
      await onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h2 className="mb-2 text-base font-semibold text-slate-900">{title}</h2>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {rows.map((row) => (
          <li key={row.id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 text-sm text-slate-700">
                <p className="font-semibold text-slate-900">
                  {row.first_name} {row.last_name}{' '}
                  <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {t(`partner.status.${row.status}`)}
                  </span>
                </p>
                <p>
                  {formatClinicDateOnly(row.visit_date, language, { weekday: 'short' })}, {formatClinicTimeSlot(row.visit_time)}
                </p>
                <p>
                  {row.location_title}, {(language === 'es' && row.service_title_es) || row.service_title_en}
                </p>
                <p className="break-words text-slate-600">{row.reason}</p>
              </div>
              <div className="flex flex-wrap gap-2">
              {row.status === 'arrived' ? (
                <button
                  type="button"
                  className={PARTNER_BUTTON}
                  aria-expanded={viewing === row.id}
                  onClick={() => setViewing(viewing === row.id ? null : row.id)}
                >
                  {t(viewing === row.id ? 'partner.record.close' : 'partner.record.open')}
                </button>
              ) : null}
              {row.status === 'booked' && cancelling !== row.id ? (
                <button
                  type="button"
                  className={PARTNER_BUTTON}
                  onClick={() => {
                    setReason('')
                    setCancelling(row.id)
                  }}
                >
                  {t('partner.list.cancel')}
                </button>
              ) : null}
              </div>
            </div>
            {viewing === row.id ? <PartnerVisitRecordView bookingId={row.id} /> : null}
            {cancelling === row.id ? (
              <form onSubmit={(event) => cancel(event, row.id)} className="mt-3 space-y-3">
                <Field label={t('partner.list.cancel_reason')}>
                  <input required autoFocus minLength={3} maxLength={500} className={PARTNER_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className="h-11 rounded-lg bg-red-700 px-5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">
                    {t('partner.list.cancel_confirm')}
                  </button>
                  <button type="button" disabled={busy} className={PARTNER_BUTTON} onClick={() => setCancelling(null)}>{t('common.back')}</button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
