'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Field, sendJson } from '@/components/partner/admin/ui'
import { formatClinicDateOnly, formatClinicDateTimeForLanguage, formatClinicTimeSlot } from '@/lib/datetime/clinic-timezone'
import { useT } from '@/lib/i18n'
import type { PartnerStaffItem, PartnerStaffVisit } from '@/lib/partner/types'

const SMALL = 'h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50'
const SMALL_INPUT = 'h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-indigo-600 focus:outline-none'
type Ask = { action: 'move_to_clinic' | 'undo_move' | 'unlink' | 'link'; booking_id?: number }

/** What the partner pays for on this visit. Shows nothing on ordinary visits. */
export function PartnerVisitPanel({ appointmentId }: { appointmentId: number }) {
  const { t, language } = useT()
  const url = `/api/appointments/${appointmentId}/partner`
  const [data, setData] = useState<PartnerStaffVisit | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [reason, setReason] = useState('')
  const [approving, setApproving] = useState<string | null>(null)
  const [approver, setApprover] = useState('')
  const [extra, setExtra] = useState('')

  useEffect(() => {
    let current = true
    setData(null)
    sendJson<{ data: PartnerStaffVisit }>(url)
      .then((json) => current && setData(json.data))
      // The rest of the visit must stay usable when this cannot be read.
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [url])

  const send = async (body: Record<string, unknown>): Promise<void> => {
    setBusy(true)
    try {
      setData((await sendJson<{ data: PartnerStaffVisit }>(url, 'POST', body)).data)
      setAsk(null)
      setReason('')
      setApproving(null)
      setApprover('')
      if (body.action === 'decide') setExtra('')
      toast.success(t('partners.saved'))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const reasonForm = ask ? (
    <form
      className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault()
        void send({ ...ask, reason })
      }}
    >
      <div className="flex-1">
        <Field label={t(`partner_visit.reason_${ask.action}`)}>
          <input required autoFocus minLength={3} maxLength={500} className={SMALL_INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <button type="submit" disabled={busy} className={SMALL}>{t('common.save')}</button>
      <button type="button" disabled={busy} className={SMALL} onClick={() => setAsk(null)}>{t('common.cancel')}</button>
    </form>
  ) : null

  if (!data) return null
  if (!data.booking) {
    if (data.candidates.length === 0) return null
    const suggested = data.candidates.some((candidate) => candidate.suggested)
    return (
      <details open={suggested} className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 text-sm text-slate-800">
        <summary className="cursor-pointer font-semibold text-indigo-900">
          {t(suggested ? 'partner_visit.maybe' : 'partner_visit.link_title')}
        </summary>
        <ul className="mt-2 divide-y divide-indigo-100">
          {data.candidates.map((candidate) => (
            <li key={candidate.booking_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                <strong>{candidate.partner_name}</strong>: {candidate.member_name},{' '}
                {formatClinicDateOnly(candidate.date_of_birth, language)}, {formatClinicTimeSlot(candidate.time)}
              </span>
              <button type="button" disabled={busy} className={SMALL} onClick={() => setAsk({ action: 'link', booking_id: candidate.booking_id })}>
                {t('partner_visit.link')}
              </button>
            </li>
          ))}
        </ul>
        {reasonForm}
      </details>
    )
  }

  const { booking } = data
  const open = booking.status === 'booked' || booking.status === 'arrived'
  const service = (language === 'es' && booking.service_title_es) || booking.service_title_en
  const decide = (item: Pick<PartnerStaffItem, 'key' | 'name'>, decision: string, approvedBy?: string) =>
    send({ action: 'decide', item_key: item.key, item_name: item.name, decision, ...(approvedBy ? { approved_by: approvedBy } : {}) })

  const status = (item: PartnerStaffItem) => {
    if (!item.decision) return t('partner_visit.not_covered', { name: booking.partner_name })
    const { decision, approved_by: approvedBy, recorded_by: recordedBy } = item.decision
    return t(`partner_visit.decision.${decision}`, { name: approvedBy ?? recordedBy ?? '' })
  }

  // The booked service is listed too when the partner has to approve it first.
  const items: PartnerStaffItem[] = [...data.items]
  const bookedKey = `service:${booking.service_id}`
  if (booking.coverage === 'approval' && !items.some((item) => item.key === bookedKey)) {
    items.unshift({ key: bookedKey, name: service, decision: null })
  }

  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 text-sm text-slate-800" aria-label={t('partner_visit.title')}>
      <h3 className="font-semibold text-indigo-900">
        {open ? t('partner_visit.hint', { name: booking.partner_name }) : t('partner_visit.closed', { name: booking.partner_name })}
      </h3>
      <p className="mt-1">
        {booking.member_name}, {formatClinicDateOnly(booking.member_date_of_birth, language)}. <span className="font-semibold">{t('partner_visit.reason')}</span> {booking.reason}
      </p>
      {open ? (
        <>
          <p className="mt-2">
            <span className="font-semibold">{service}:</span> {t(`partner.coverage.${booking.coverage}`)}
          </p>
          <ul className="mt-2 divide-y divide-indigo-100">
            {items.map((item) => (
              <li key={item.key} className="py-2">
                <p>
                  <span className="font-semibold">{item.name}:</span> {status(item)}
                </p>
                {approving === item.key ? (
                  <form
                    className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void decide(item, 'approved', approver)
                    }}
                  >
                    <div className="flex-1">
                      <Field label={t('partner_visit.approver', { name: booking.partner_name })}>
                        <input required autoFocus maxLength={200} className={SMALL_INPUT} value={approver} onChange={(e) => setApprover(e.target.value)} />
                      </Field>
                    </div>
                    <button type="submit" disabled={busy} className={SMALL}>{t('common.save')}</button>
                    <button type="button" disabled={busy} className={SMALL} onClick={() => setApproving(null)}>{t('common.cancel')}</button>
                  </form>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy} className={SMALL} onClick={() => { setApprover(''); setApproving(item.key) }}>
                      {t('partner_visit.approve')}
                    </button>
                    <button type="button" disabled={busy} className={SMALL} onClick={() => decide(item, 'patient_pays')}>
                      {t('partner.coverage.patient_pays')}
                    </button>
                    {data.can_mark_urgent ? (
                      <button type="button" disabled={busy} className={SMALL} onClick={() => decide(item, 'urgent_care')}>
                        {t('partner.coverage.urgent_care')}
                      </button>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              const name = extra.trim()
              if (!name) return
              // Nothing is covered until someone approves it, so a new item starts as "patient pays".
              void decide({ key: `other:${name.toLowerCase()}`, name }, 'patient_pays')
            }}
          >
            <div className="flex-1">
              <Field label={t('partner_visit.other_item')}>
                <input maxLength={150} className={SMALL_INPUT} value={extra} onChange={(e) => setExtra(e.target.value)} />
              </Field>
            </div>
            <button type="submit" disabled={busy || !extra.trim()} className={SMALL}>{t('partner_visit.add_item')}</button>
          </form>
        </>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {open ? (
          <button type="button" disabled={busy} className={SMALL} onClick={() => setAsk({ action: 'move_to_clinic' })}>
            {t('partner_visit.move_to_clinic')}
          </button>
        ) : null}
        {open && booking.linked_by_staff ? (
          <button type="button" disabled={busy} className={SMALL} onClick={() => setAsk({ action: 'unlink' })}>
            {t('partner_visit.unlink')}
          </button>
        ) : null}
        {booking.status === 'not_used' ? (
          <button type="button" disabled={busy} className={SMALL} onClick={() => setAsk({ action: 'undo_move' })}>
            {t('partner_visit.undo_move', { name: booking.partner_name })}
          </button>
        ) : null}
      </div>
      {reasonForm}
      {data.history.length > 0 ? (
        <details className="mt-3">
          <summary className="cursor-pointer font-medium">{t('partner_visit.history')}</summary>
          <ul className="mt-1 space-y-1">
            {data.history.map((event, i) => (
              <li key={i}>
                {formatClinicDateTimeForLanguage(event.created_at, language)}: {t(`partner_visit.event.${event.event}`)}
                {event.actor_name ? `, ${event.actor_name}` : ''}
                {event.reason ? `. ${event.reason}` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
