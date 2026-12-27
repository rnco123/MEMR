'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Field, sendJson } from '@/components/partner/admin/ui'
import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import { formatTime12h } from '@/lib/locations/hours'
import { formatCents } from '@/lib/partner/money'
import { addDaysIso, PARTNER_BOOKING_DAYS_AHEAD } from '@/lib/partner/slots'
import type { PartnerOptions } from '@/lib/partner/types'

export const PARTNER_INPUT =
  'h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#2E6EF3] focus:outline-none focus:ring-4 focus:ring-[#2E6EF3]/15 disabled:bg-slate-100'
export const PARTNER_PRIMARY =
  'h-11 rounded-lg bg-[#2E6EF3] px-5 text-sm font-semibold text-white hover:bg-[#2459c9] disabled:opacity-50'
export const PARTNER_BUTTON =
  'h-11 rounded-lg border border-slate-300 bg-white px-5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50'

const blank = {
  location_id: '',
  service_id: '',
  date: '',
  time: '',
  first_name: '',
  last_name: '',
  date_of_birth: '',
  sex: '',
  phone: '',
  email: '',
  reason: '',
}

export function PartnerBookingForm({
  options,
  onBooked,
  onClose,
}: {
  options: PartnerOptions
  onBooked: () => void
  onClose: () => void
}) {
  const { t, language } = useT()
  const [form, setForm] = useState(blank)
  // One key per form: a retry after a lost reply returns the same booking.
  const [requestKey] = useState(() => crypto.randomUUID())
  const [slots, setSlots] = useState<string[] | null>(null)
  const [reload, setReload] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const set = (patch: Partial<typeof blank>) => setForm((old) => ({ ...old, ...patch }))
  const today = getClinicTodayDateString()
  const services = options.services.filter((service) => service.location_ids.includes(Number(form.location_id)))
  const { location_id: locationId, date } = form

  useEffect(() => {
    setSlots(null)
    if (!locationId || !date) return
    let stale = false
    sendJson<{ data: string[] }>(`/api/partner/slots?location_id=${locationId}&date=${date}`)
      .then((json) => {
        if (!stale) setSlots(json.data)
      })
      .catch((e: Error) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
    }
  }, [locationId, date, reload])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      await sendJson('/api/partner/bookings', 'POST', {
        ...form,
        location_id: Number(form.location_id),
        service_id: Number(form.service_id),
        request_key: requestKey,
      })
      toast.success(t('partner.book.done'))
      onBooked()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('partner.book.failed'))
      // The time may have just gone, so show what is still open.
      set({ time: '' })
      setReload((n) => n + 1)
      setSaving(false)
    }
  }

  const text = (key: 'first_name' | 'last_name' | 'phone' | 'email', label: string, props = {}) => (
    <Field label={t(label)}>
      <input className={PARTNER_INPUT} maxLength={100} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} {...props} />
    </Field>
  )

  return (
    <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-5" autoComplete="off">
      <h2 className="mb-4 text-base font-semibold text-slate-900">{t('partner.book.title')}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('partner.book.clinic')}>
          <select required className={PARTNER_INPUT} value={form.location_id} onChange={(e) => set({ location_id: e.target.value, service_id: '', time: '' })}>
            <option value="">{t('partner.book.choose')}</option>
            {options.locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.title}
                {location.address ? ` (${location.address})` : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('partner.book.service')}>
          <select required className={PARTNER_INPUT} value={form.service_id} disabled={!form.location_id} onChange={(e) => set({ service_id: e.target.value })}>
            <option value="">{t('partner.book.choose')}</option>
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {(language === 'es' && service.title_es) || service.title_en}, {formatCents(service.price_cents)} (
                {t(`partner.coverage.${service.coverage}`)})
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('partner.book.date')}>
          <input
            required
            type="date"
            className={PARTNER_INPUT}
            min={today}
            max={addDaysIso(today, PARTNER_BOOKING_DAYS_AHEAD)}
            value={form.date}
            onChange={(e) => set({ date: e.target.value, time: '' })}
          />
        </Field>
        <Field label={t('partner.book.time')} hint={slots?.length === 0 ? t('partner.book.no_times') : undefined}>
          <select required className={PARTNER_INPUT} value={form.time} disabled={!slots?.length} onChange={(e) => set({ time: e.target.value })}>
            <option value="">{t('partner.book.choose')}</option>
            {slots?.map((slot) => (
              <option key={slot} value={slot}>{formatTime12h(slot)}</option>
            ))}
          </select>
        </Field>
        {text('first_name', 'partner.book.first_name', { required: true })}
        {text('last_name', 'partner.book.last_name', { required: true })}
        <Field label={t('partner.book.dob')}>
          <input required type="date" className={PARTNER_INPUT} min="1900-01-01" max={today} value={form.date_of_birth} onChange={(e) => set({ date_of_birth: e.target.value })} />
        </Field>
        <Field label={t('partner.book.sex')}>
          <select required className={PARTNER_INPUT} value={form.sex} onChange={(e) => set({ sex: e.target.value })}>
            <option value="">{t('partner.book.choose')}</option>
            {(['female', 'male', 'other'] as const).map((sex) => (
              <option key={sex} value={sex}>{t(`partner.book.${sex}`)}</option>
            ))}
          </select>
        </Field>
        {text('phone', 'partner.book.phone', { required: true, type: 'tel', inputMode: 'tel' })}
        {text('email', 'partner.book.email', { type: 'email', maxLength: 254 })}
        <div className="sm:col-span-2">
          <Field label={t('partner.book.reason')}>
            <textarea required minLength={3} maxLength={500} className={`${PARTNER_INPUT} h-24 py-2`} value={form.reason} onChange={(e) => set({ reason: e.target.value })} />
          </Field>
        </div>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-red-700">{error}</p> : null}
      <div className="mt-4 flex gap-2">
        <button type="submit" className={PARTNER_PRIMARY} disabled={saving}>
          {t(saving ? 'partner.book.saving' : 'partner.book.submit')}
        </button>
        <button type="button" className={PARTNER_BUTTON} disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </form>
  )
}
