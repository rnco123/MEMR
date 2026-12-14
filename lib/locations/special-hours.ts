import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import type { Language } from '@/lib/i18n/dictionaries'
import { formatTime12h } from '@/lib/locations/hours'

/**
 * Special hours: dates on which a clinic departs from its weekly hours — a
 * holiday closure, or one day with different opening times. Stored on
 * `locations.special_hours` as JSON text, which mcm-bridge copies to the portal:
 *
 *   {"v":1,"days":[
 *     {"date":"2026-12-24","closed":true,"label":"Christmas Eve","source":"manual"},
 *     {"date":"2026-12-31","closed":false,"start":"10:00","end":"17:00","source":"manual"}
 *   ]}
 *
 * One entry per date, sorted ascending; an entry overrides that date's weekly
 * hours (closed, or open only start–end). `source` says whether the admin typed
 * the entry or the Google hours sync wrote it. Past dates are dropped when
 * saving and hidden when displaying; null means no exceptions.
 */

export const SPECIAL_HOURS_JSON_VERSION = 1
export const SPECIAL_HOURS_MAX_DAYS = 60
export const SPECIAL_HOURS_MAX_LENGTH = 8000
export const SPECIAL_HOURS_LABEL_MAX = 60

export type SpecialDaySource = 'manual' | 'google'

export type SpecialDay = {
  /** Clinic-local calendar date, YYYY-MM-DD. */
  date: string
  closed: boolean
  /** 24h HH:mm; present only when the day is open, with start < end. */
  start?: string
  end?: string
  /** Holiday name, up to 60 characters. */
  label?: string
  source: SpecialDaySource
}

export type SpecialHours = { v: typeof SPECIAL_HOURS_JSON_VERSION; days: SpecialDay[] }

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

const isValidTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

const byDateAsc = (a: SpecialDay, b: SpecialDay) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)

/** One entry as stored: valid, trimmed, keys in canonical order — or null when it cannot be used. */
function normalizeSpecialDay(raw: unknown): SpecialDay | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Record<string, unknown>
  if (!isIsoDate(row.date)) return null
  const closed = row.closed === true
  if (!closed && (!isValidTime(row.start) || !isValidTime(row.end) || row.start >= row.end)) return null
  const label = typeof row.label === 'string' ? row.label.trim().slice(0, SPECIAL_HOURS_LABEL_MAX) : ''
  return {
    date: row.date,
    closed,
    ...(closed ? {} : { start: row.start as string, end: row.end as string }),
    ...(label ? { label } : {}),
    source: row.source === 'google' ? 'google' : 'manual',
  }
}

/** Valid entries only, one per date (the last one wins), sorted by date. */
function normalizeSpecialDays(entries: readonly unknown[]): SpecialDay[] {
  const byDate = new Map<string, SpecialDay>()
  for (const entry of entries) {
    const day = normalizeSpecialDay(entry)
    if (day) byDate.set(day.date, day)
  }
  return [...byDate.values()].sort(byDateAsc)
}

/**
 * The entries in a stored value. Lenient: unreadable text, another version or a
 * non-list give no entries, and an entry that fails validation is dropped.
 */
export function parseSpecialHours(raw: string | null | undefined): SpecialDay[] {
  const text = (raw ?? '').trim()
  if (!text) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (!parsed || typeof parsed !== 'object') return []
  const { v, days } = parsed as { v?: unknown; days?: unknown }
  if (v !== SPECIAL_HOURS_JSON_VERSION || !Array.isArray(days)) return []
  return normalizeSpecialDays(days)
}

/**
 * The value to store: past dates dropped, one entry per date, sorted, at most
 * 60 entries and 8000 characters (the latest dates go first when trimming).
 * Null when nothing is left.
 */
export function serializeSpecialHours(days: readonly SpecialDay[], today: string = getClinicTodayDateString()): string | null {
  const kept = normalizeSpecialDays(days)
    .filter((day) => day.date >= today)
    .slice(0, SPECIAL_HOURS_MAX_DAYS)
  while (kept.length > 0) {
    const text = JSON.stringify({ v: SPECIAL_HOURS_JSON_VERSION, days: kept })
    if (text.length <= SPECIAL_HOURS_MAX_LENGTH) return text
    kept.pop()
  }
  return null
}

/** A stored value re-written in canonical form (what the API saves, whatever the caller sent). */
export function canonicalSpecialHours(raw: string | null | undefined, today: string = getClinicTodayDateString()): string | null {
  return serializeSpecialHours(parseSpecialHours(raw), today)
}

/** The entries on or after `today`, sorted. */
export function upcomingSpecialDays(days: readonly SpecialDay[], today: string = getClinicTodayDateString()): SpecialDay[] {
  return [...days].filter((day) => day.date >= today).sort(byDateAsc)
}

/** True when two lists save to the same value (past dates and entry order do not count). */
export function sameSpecialHours(a: readonly SpecialDay[], b: readonly SpecialDay[], today: string = getClinicTodayDateString()): boolean {
  return serializeSpecialHours(a, today) === serializeSpecialHours(b, today)
}

/**
 * Folds Google's special days into the saved ones: Google's entry replaces
 * whatever was saved for the same date (keeping a typed holiday name, since
 * Google gives none), typed entries for other dates stay, and Google entries
 * for dates Google no longer reports go. Google only covers the next week or
 * so, so farther holidays are typed by hand and picked up when in range.
 */
export function mergeGoogleSpecialDays(
  existing: readonly SpecialDay[],
  fromGoogle: readonly SpecialDay[],
  today: string = getClinicTodayDateString()
): SpecialDay[] {
  const saved = normalizeSpecialDays(existing).filter((day) => day.date >= today)
  const labelOf = new Map(saved.filter((day) => day.label).map((day) => [day.date, day.label as string]))
  const google = normalizeSpecialDays(fromGoogle)
    .filter((day) => day.date >= today)
    .map((day) => {
      const label = day.label ?? labelOf.get(day.date)
      return normalizeSpecialDay({ ...day, label, source: 'google' }) as SpecialDay
    })
  const googleDates = new Set(google.map((day) => day.date))
  const kept = saved.filter((day) => day.source !== 'google' && !googleDates.has(day.date))
  return [...kept, ...google].sort(byDateAsc)
}

// ── Display ──────────────────────────────────────────────────────────────────

/** Consecutive closed days with the same label, shown as one line ("Dec 24–25, 2026 · Closed"). */
export type SpecialDayGroup = {
  from: string
  to: string
  closed: boolean
  start?: string
  end?: string
  label?: string
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

export function groupSpecialDays(days: readonly SpecialDay[]): SpecialDayGroup[] {
  const groups: SpecialDayGroup[] = []
  for (const day of [...days].sort(byDateAsc)) {
    const last = groups[groups.length - 1]
    if (last && last.closed && day.closed && (last.label ?? '') === (day.label ?? '') && addDays(last.to, 1) === day.date) {
      last.to = day.date
      continue
    }
    groups.push({
      from: day.date,
      to: day.date,
      closed: day.closed,
      ...(day.closed ? {} : { start: day.start, end: day.end }),
      ...(day.label ? { label: day.label } : {}),
    })
  }
  return groups
}

const MONTHS: Record<Language, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  es: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
}

type DateParts = { year: number; month: number; day: number }
const dateParts = (iso: string): DateParts => {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number]
  return { year, month, day }
}

/** "Dec 24, 2026", "Dec 24–25, 2026", "Dec 30 – Jan 2, 2027"; Spanish "24 dic 2026", "24–25 dic 2026". */
export function formatSpecialDateRange(from: string, to: string, language: Language): string {
  const months = MONTHS[language] ?? MONTHS.en
  const month = (p: DateParts) => months[p.month - 1] ?? String(p.month)
  const a = dateParts(from)
  const b = dateParts(to)
  const es = language === 'es'
  const one = (p: DateParts) => (es ? `${p.day} ${month(p)} ${p.year}` : `${month(p)} ${p.day}, ${p.year}`)
  if (from === to) return one(a)
  if (a.year === b.year && a.month === b.month) {
    return es ? `${a.day}–${b.day} ${month(a)} ${a.year}` : `${month(a)} ${a.day}–${b.day}, ${a.year}`
  }
  if (a.year === b.year) {
    return es ? `${a.day} ${month(a)} – ${b.day} ${month(b)} ${a.year}` : `${month(a)} ${a.day} – ${month(b)} ${b.day}, ${a.year}`
  }
  return `${one(a)} – ${one(b)}`
}

/** "10:00 AM – 5:00 PM"; Spanish "10:00 am – 5:00 pm". */
export function formatSpecialDayTimes(start: string, end: string, language: Language): string {
  const text = `${formatTime12h(start)} – ${formatTime12h(end)}`
  return language === 'es' ? text.replace(/AM|PM/g, (m) => m.toLowerCase()) : text
}

type FormatLabels = { closed: string }

/** One display line: "Dec 24–25, 2026 · Closed · Christmas" or "Dec 31, 2026 · 10:00 AM – 5:00 PM". */
export function formatSpecialDayLabel(group: SpecialDayGroup, language: Language, labels: FormatLabels): string {
  const when = formatSpecialDateRange(group.from, group.to, language)
  const what = group.closed || !group.start || !group.end ? labels.closed : formatSpecialDayTimes(group.start, group.end, language)
  return group.label ? `${when} · ${what} · ${group.label}` : `${when} · ${what}`
}

/** One entry on its own line, without grouping. */
export function formatSpecialDay(day: SpecialDay, language: Language, labels: FormatLabels): string {
  return formatSpecialDayLabel(groupSpecialDays([day])[0] as SpecialDayGroup, language, labels)
}

/** Display lines for the upcoming entries, consecutive closed days grouped. */
export function formatSpecialHoursLines(
  days: readonly SpecialDay[],
  language: Language,
  labels: FormatLabels,
  today: string = getClinicTodayDateString()
): string[] {
  return groupSpecialDays(upcomingSpecialDays(days, today)).map((group) => formatSpecialDayLabel(group, language, labels))
}
