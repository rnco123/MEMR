'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '@/lib/i18n'
import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import {
  SPECIAL_HOURS_LABEL_MAX,
  SPECIAL_HOURS_MAX_DAYS,
  formatSpecialHoursLines,
  parseSpecialHours,
  serializeSpecialHours,
  upcomingSpecialDays,
  type SpecialDay,
  type SpecialDaySource,
} from '@/lib/locations/special-hours'

type Props = {
  /** The location's special_hours JSON ('' for none). */
  value: string
  onChange: (value: string) => void
}

/** One row being edited; may be incomplete (no date yet) until the admin fills it in. */
type DraftRow = {
  key: number
  date: string
  closed: boolean
  start: string
  end: string
  label: string
  source: SpecialDaySource
}

const toDraft = (day: SpecialDay, key: number): DraftRow => ({
  key,
  date: day.date,
  closed: day.closed,
  start: day.start ?? '09:00',
  end: day.end ?? '17:00',
  label: day.label ?? '',
  source: day.source,
})

const toSpecialDay = (row: DraftRow): SpecialDay => ({
  date: row.date,
  closed: row.closed,
  ...(row.closed ? {} : { start: row.start, end: row.end }),
  ...(row.label.trim() ? { label: row.label.trim() } : {}),
  source: row.source,
})

/**
 * Holiday exceptions for one location: dates on which it is closed or keeps
 * different hours. Rows are kept locally while being filled in; only complete,
 * valid rows reach `onChange`, serialized in the stored JSON form.
 */
export function LocationSpecialHoursEditor({ value, onChange }: Props) {
  const { t, language } = useT()
  const today = useMemo(() => getClinicTodayDateString(), [])
  const nextKey = useRef(1)
  const fromValue = (raw: string) => upcomingSpecialDays(parseSpecialHours(raw), today).map((day) => toDraft(day, nextKey.current++))
  const [rows, setRows] = useState<DraftRow[]>(() => fromValue(value))

  // The value changed under us (another location opened in this form): start over from it,
  // unless the rows already say the same thing (then they may hold a date still being typed).
  useEffect(() => {
    setRows((current) =>
      serializeSpecialHours(current.map(toSpecialDay), today) === serializeSpecialHours(parseSpecialHours(value), today)
        ? current
        : fromValue(value)
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fromValue only depends on `today`
  }, [value, today])

  const commit = (next: DraftRow[]) => {
    setRows(next)
    const serialized = serializeSpecialHours(next.map(toSpecialDay), today) ?? ''
    if (serialized !== value) onChange(serialized)
  }

  // Any edit makes the row the admin's own, even when it came from Google.
  const update = (key: number, patch: Partial<DraftRow>) =>
    commit(rows.map((row) => (row.key === key ? { ...row, ...patch, source: 'manual' } : row)))
  const remove = (key: number) => commit(rows.filter((row) => row.key !== key))
  const add = () =>
    commit([...rows, { key: nextKey.current++, date: '', closed: true, start: '09:00', end: '17:00', label: '', source: 'manual' }])

  const summary = useMemo(
    () => formatSpecialHoursLines(rows.map(toSpecialDay), language, { closed: t('locations.hours_closed') }, today),
    [rows, language, t, today]
  )

  const dateProblem = (row: DraftRow) => (!row.date || row.date < today ? t('locations.special_hours.invalid_date') : null)
  const timeProblem = (row: DraftRow) => (!row.closed && row.start >= row.end ? t('locations.special_hours.invalid_time') : null)

  return (
    <div className="mt-1 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
      {rows.length === 0 ? <p className="text-xs text-slate-500">{t('locations.special_hours.empty')}</p> : null}

      <div className="space-y-2">
        {rows.map((row) => {
          const problem = dateProblem(row) ?? timeProblem(row)
          return (
            <div key={row.key} className="rounded-lg bg-white px-3 py-2 border border-slate-100">
              <div className="flex flex-col gap-2 sm:grid sm:grid-cols-[160px_100px_1fr_1fr_1.4fr_auto] sm:items-center">
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    min={today}
                    value={row.date}
                    onChange={(e) => update(row.key, { date: e.target.value })}
                    aria-label={t('locations.special_hours.date')}
                    className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600">
                  <input
                    type="checkbox"
                    checked={row.closed}
                    onChange={(e) => update(row.key, { closed: e.target.checked })}
                    className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                  />
                  {t('locations.hours_closed')}
                </label>
                {row.closed ? (
                  <span className="hidden sm:block sm:col-span-2" aria-hidden />
                ) : (
                  <div className="flex items-center gap-2 sm:contents">
                    <input
                      type="time"
                      value={row.start}
                      onChange={(e) => update(row.key, { start: e.target.value })}
                      aria-label={t('locations.hours_open')}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900"
                    />
                    <input
                      type="time"
                      value={row.end}
                      onChange={(e) => update(row.key, { end: e.target.value })}
                      aria-label={t('locations.hours_close')}
                      className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                )}
                <input
                  type="text"
                  value={row.label}
                  maxLength={SPECIAL_HOURS_LABEL_MAX}
                  onChange={(e) => update(row.key, { label: e.target.value })}
                  placeholder={t('locations.special_hours.label_placeholder')}
                  className="w-full bg-white border border-slate-300 rounded-lg px-2 py-1.5 text-sm text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => remove(row.key)}
                  className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
                >
                  {t('locations.special_hours.remove')}
                </button>
              </div>
              {row.source === 'google' || problem ? (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  {row.source === 'google' ? (
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                      {t('locations.special_hours.from_google')}
                    </span>
                  ) : null}
                  {problem ? <span className="text-amber-700">{problem}</span> : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={add}
          disabled={rows.length >= SPECIAL_HOURS_MAX_DAYS}
          className="px-2.5 py-1 text-xs font-medium rounded-lg border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 disabled:opacity-50"
        >
          {t('locations.special_hours.add')}
        </button>
        {rows.length >= SPECIAL_HOURS_MAX_DAYS ? (
          <span className="text-xs text-slate-500">{t('locations.special_hours.max', { max: SPECIAL_HOURS_MAX_DAYS })}</span>
        ) : null}
      </div>

      {summary.length > 0 ? (
        <p className="text-xs text-slate-500">
          <span className="font-medium text-slate-600">{t('locations.hours_preview')}: </span>
          {summary.join(' · ')}
        </p>
      ) : null}
    </div>
  )
}
