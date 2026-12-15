'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n'
import { WEEKDAY_KEYS, type DayHours, type WeeklyHours } from '@/lib/locations/hours'
import type { GoogleHoursSyncResult } from '@/lib/locations/google-hours-sync'
import { formatSpecialDay, type SpecialDay } from '@/lib/locations/special-hours'

/** True when the saved special hours already say the same for that date. */
const alreadySaved = (saved: SpecialDay[] | undefined, day: SpecialDay) =>
  (saved ?? []).some((s) => s.date === day.date && s.closed === day.closed && (s.closed || (s.start === day.start && s.end === day.end)))

type SyncResponse = { success?: boolean; data?: GoogleHoursSyncResult; error?: string }

/**
 * Shows one location's hours from Google next to the saved hours, and saves
 * Google's (through mcm-bridge, so the portal gets them too) when the admin applies.
 */
export function GoogleHoursDialog({
  locationId,
  locationTitle,
  onClose,
  onApplied,
}: {
  locationId: number
  locationTitle: string
  onClose: () => void
  onApplied: () => void
}) {
  const { t, language } = useT()
  const [result, setResult] = useState<GoogleHoursSyncResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [applying, setApplying] = useState(false)

  const call = useCallback(
    async (apply: boolean) => {
      const res = await fetch(`/api/admin/locations/${locationId}/google-hours`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apply }),
      })
      const json = (await res.json().catch(() => ({}))) as SyncResponse
      if (!res.ok || !json.data) throw new Error(json.error || t('locations.google_hours.error'))
      return json.data
    },
    [locationId, t]
  )

  useEffect(() => {
    let cancelled = false
    call(false)
      .then((data) => !cancelled && setResult(data))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : t('locations.google_hours.error')))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [call, t])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const apply = async () => {
    setApplying(true)
    try {
      const data = await call(true)
      setResult(data)
      if (data.status === 'updated') {
        toast.success(t('locations.google_hours.applied', { location: locationTitle }))
        onApplied()
        onClose()
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('locations.google_hours.error'))
    } finally {
      setApplying(false)
    }
  }

  const dayLabel = (d: (typeof WEEKDAY_KEYS)[number]) => t(`locations.hours_day_${d}`)
  const show = (h: DayHours | undefined) => (!h ? '—' : h.closed ? t('locations.hours_closed') : `${h.start}–${h.end}`)
  const differs = (a: WeeklyHours | null | undefined, b: WeeklyHours | null | undefined, d: (typeof WEEKDAY_KEYS)[number]) =>
    show(a?.[d]) !== show(b?.[d])

  const message =
    result?.status === 'unchanged'
      ? t('locations.google_hours.unchanged')
      : result?.status === 'skipped' || result?.status === 'failed'
        ? result.reason
        : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="google-hours-title"
        className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="google-hours-title" className="text-lg font-semibold text-slate-900">
              {t('locations.google_hours.title')}
            </h2>
            <p className="truncate text-sm text-slate-500">{locationTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {loading ? (
          <p className="mt-6 text-sm text-slate-500">{t('locations.google_hours.loading')}</p>
        ) : error ? (
          <p className="mt-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        ) : result ? (
          <>
            {result.place ? (
              <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <p className="text-xs text-slate-500">{t('locations.google_hours.matched_place')}</p>
                <p className="font-medium text-slate-900">{result.place.name}</p>
                {result.place.address ? <p className="text-slate-500">{result.place.address}</p> : null}
              </div>
            ) : null}

            {result.google_hours ? (
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th className="py-1 font-medium" />
                    <th className="py-1 font-medium">{t('locations.google_hours.current')}</th>
                    <th className="py-1 font-medium">{t('locations.google_hours.from_google')}</th>
                  </tr>
                </thead>
                <tbody>
                  {WEEKDAY_KEYS.map((d) => {
                    const changed = differs(result.current_hours, result.google_hours, d)
                    return (
                      <tr key={d} className="border-t border-slate-100">
                        <td className="py-1.5 font-medium text-slate-700">{dayLabel(d)}</td>
                        <td className="py-1.5 text-slate-500">{show(result.current_hours?.[d])}</td>
                        <td className={`py-1.5 ${changed ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                          {show(result.google_hours?.[d])}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ) : null}

            {result.google_special_days && result.google_special_days.length > 0 ? (
              <div className="mt-4 rounded-lg border border-slate-100 px-3 py-2 text-sm">
                <p className="text-xs font-medium text-slate-500">{t('locations.google_hours.special_days')}</p>
                <ul className="mt-1 space-y-0.5">
                  {result.google_special_days.map((day) => (
                    <li
                      key={day.date}
                      className={alreadySaved(result.current_special_days, day) ? 'text-slate-500' : 'font-semibold text-slate-900'}
                    >
                      {formatSpecialDay(day, language, { closed: t('locations.hours_closed') })}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-slate-500">{t(result.google_special_days_source === 'business_profile' ? 'locations.google_hours.special_days_hint_profile' : 'locations.google_hours.special_days_hint')}</p>
              </div>
            ) : result.google_special_days ? (
              <p className="mt-4 text-xs text-slate-500">{t(result.google_special_days_source === 'business_profile' ? 'locations.google_hours.special_days_none_profile' : 'locations.google_hours.special_days_none')}</p>
            ) : null}

            {message ? <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{message}</p> : null}
            {result.status === 'preview' ? (
              <p className="mt-3 text-xs text-slate-500">{t('locations.google_hours.apply_hint')}</p>
            ) : null}
          </>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {t('common.close')}
          </button>
          {result?.status === 'preview' ? (
            <button
              type="button"
              onClick={apply}
              disabled={applying}
              className="h-10 rounded-lg bg-purple-600 px-4 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-60"
            >
              {applying ? t('common.saving') : t('locations.google_hours.apply')}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
