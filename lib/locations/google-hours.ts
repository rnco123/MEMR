import { DEFAULT_WEEKLY_HOURS, WEEKDAY_KEYS, type WeekdayKey, type WeeklyHours } from '@/lib/locations/hours'
import { fetchBusinessProfileSpecialDays } from '@/lib/locations/google-business'
import { isIsoDate, type SpecialDay } from '@/lib/locations/special-hours'

/**
 * Opening hours from Google (Places API, New) for a clinic location.
 *
 * The place is found from the location's Google Maps link when it names one
 * (place id, or a place name with coordinates), otherwise by searching
 * "title, address". Its regular hours are converted to the EMR's weekly format:
 * one opening span per day, from the first opening to the last closing, so a
 * lunch break on Google becomes one continuous span here. Google's special days
 * (holidays in the coming week, from currentOpeningHours) become special-hours
 * entries the same way. With the Google Business Profile connected
 * (google-business.ts), every exception entered on the listing is used instead
 * of that one-week view.
 *
 * Needs GOOGLE_MAPS_API_KEY with the Places API (New) enabled. Server only.
 */

const PLACES_BASE = 'https://places.googleapis.com/v1'

export type GooglePlaceSummary = { id: string; name: string; address: string | null; status: string | null }

export type SpecialDaysSource = 'places' | 'business_profile'

export type GoogleHoursResult = {
  place: GooglePlaceSummary
  /** null when Google lists no regular hours for the place. */
  hours: WeeklyHours | null
  /**
   * Days whose hours differ from the regular ones (holidays), source 'google':
   * the coming week from Places, or every exception entered on the listing when
   * the Google Business Profile is connected.
   */
  special_days: SpecialDay[]
  special_days_source: SpecialDaysSource
}

export class GoogleHoursError extends Error {
  constructor(
    message: string,
    public statusCode: number,
    public code: 'GOOGLE_NOT_CONFIGURED' | 'GOOGLE_PLACE_NOT_FOUND' | 'GOOGLE_NO_HOURS' | 'GOOGLE_UPSTREAM_ERROR'
  ) {
    super(message)
    this.name = 'GoogleHoursError'
  }
}

/** Google's day numbers: 0 = Sunday … 6 = Saturday. */
const GOOGLE_DAY: Record<number, WeekdayKey> = { 0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat' }

/** A calendar date as Google writes it; currentOpeningHours points carry one, regularOpeningHours points do not. */
export type GoogleDate = { year?: number; month?: number; day?: number }
type GooglePoint = { day?: number; hour?: number; minute?: number; date?: GoogleDate; truncated?: boolean }
export type GooglePeriod = { open?: GooglePoint; close?: GooglePoint }
export type GoogleCurrentHours = { periods?: GooglePeriod[]; specialDays?: Array<{ date?: GoogleDate }> }

const hhmm = (p: GooglePoint) => `${String(p.hour ?? 0).padStart(2, '0')}:${String(p.minute ?? 0).padStart(2, '0')}`

const isoDate = (d: GoogleDate | undefined): string | null => {
  if (!d?.year || !d.month || !d.day) return null
  const iso = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
  return isIsoDate(iso) ? iso : null
}

/**
 * Google's currentOpeningHours → one special-hours entry per day Google marks
 * as special: closed when no period opens that day, otherwise one span from the
 * earliest opening to the latest closing (closing on another day, or never,
 * ends it at 23:59), as for the regular hours.
 */
export function specialDaysFromGoogle(current: GoogleCurrentHours | undefined): SpecialDay[] {
  const specialDays = current?.specialDays ?? []
  if (specialDays.length === 0) return []
  const periods = current?.periods ?? []
  const byDate = new Map<string, SpecialDay>()
  for (const special of specialDays) {
    const date = isoDate(special.date)
    if (!date) continue
    const spans = periods.flatMap((period) => {
      const open = period.open
      if (!open || isoDate(open.date) !== date) return []
      const close = period.close
      const closesSameDay = close ? (close.date ? isoDate(close.date) === date : close.day === open.day) : false
      return [{ start: hhmm(open), end: close && closesSameDay ? hhmm(close) : '23:59' }]
    })
    const span = spans.reduce<{ start: string; end: string } | null>(
      (acc, s) => (acc ? { start: s.start < acc.start ? s.start : acc.start, end: s.end > acc.end ? s.end : acc.end } : s),
      null
    )
    byDate.set(date, span ? { date, closed: false, ...span, source: 'google' } : { date, closed: true, source: 'google' })
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** Google's regularOpeningHours.periods → the EMR's weekly hours. */
export function weeklyHoursFromGooglePeriods(periods: GooglePeriod[]): WeeklyHours {
  // Open around the clock: a single period that opens and never closes.
  if (periods.length === 1 && periods[0]!.open && !periods[0]!.close) {
    return WEEKDAY_KEYS.reduce((acc, key) => {
      acc[key] = { closed: false, start: '00:00', end: '23:59' }
      return acc
    }, {} as WeeklyHours)
  }

  const spans: Partial<Record<WeekdayKey, { start: string; end: string }>> = {}
  for (const period of periods) {
    if (!period.open || period.open.day == null) continue
    const key = GOOGLE_DAY[period.open.day]
    if (!key) continue
    const start = hhmm(period.open)
    // Closing after midnight (or never) ends the day's span at 23:59.
    const end = !period.close || period.close.day !== period.open.day ? '23:59' : hhmm(period.close)
    const span = spans[key]
    spans[key] = span ? { start: start < span.start ? start : span.start, end: end > span.end ? end : span.end } : { start, end }
  }

  return WEEKDAY_KEYS.reduce((acc, key) => {
    const span = spans[key]
    acc[key] = span ? { closed: false, ...span } : { ...DEFAULT_WEEKLY_HOURS[key], closed: true }
    return acc
  }, {} as WeeklyHours)
}

/** True when two schedules open and close at the same times (closed days ignore their times). */
export function sameWeeklyHours(a: WeeklyHours, b: WeeklyHours): boolean {
  return WEEKDAY_KEYS.every((key) => {
    const x = a[key]
    const y = b[key]
    if (x.closed || y.closed) return x.closed === y.closed
    return x.start === y.start && x.end === y.end
  })
}

export type MapLinkHint = { placeId?: string; name?: string; lat?: number; lng?: number }

/** What a Google Maps link says about the place: its id, or its name and coordinates. */
export function readMapLink(url: string | null | undefined): MapLinkHint {
  const raw = (url ?? '').trim()
  if (!raw) return {}
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return {}
  }
  const hint: MapLinkHint = {}
  const queryPlaceId = parsed.searchParams.get('query_place_id') ?? parsed.searchParams.get('place_id')
  const q = parsed.searchParams.get('q') ?? parsed.searchParams.get('query') ?? ''
  const fromQ = q.match(/^place_id:(\S+)$/)
  if (queryPlaceId) hint.placeId = queryPlaceId
  else if (fromQ) hint.placeId = fromQ[1]

  const place = parsed.pathname.match(/\/maps\/place\/([^/]+)/)
  if (place) hint.name = decodeURIComponent(place[1]!.replace(/\+/g, ' '))
  const at = parsed.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) ?? q.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/)
  if (at) {
    hint.lat = Number(at[1])
    hint.lng = Number(at[2])
  }
  return hint
}

function apiKey(): string {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim()
  if (!key) {
    throw new GoogleHoursError('Google hours are not set up on this server: GOOGLE_MAPS_API_KEY is missing.', 503, 'GOOGLE_NOT_CONFIGURED')
  }
  return key
}

async function googleFetch(path: string, init: RequestInit, fieldMask: string): Promise<unknown> {
  let res: Response
  try {
    res = await fetch(`${PLACES_BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey(), 'X-Goog-FieldMask': fieldMask, ...init.headers },
      cache: 'no-store',
    })
  } catch (err) {
    if (err instanceof GoogleHoursError) throw err
    console.error('[google-hours] Google unreachable:', err)
    throw new GoogleHoursError('Could not reach Google from this server. Try again in a minute.', 502, 'GOOGLE_UPSTREAM_ERROR')
  }
  if (!res.ok) {
    const text = await res.text()
    console.error(`[google-hours] Google ${res.status}: ${text.slice(0, 1000)}`)
    if (res.status === 404) throw new GoogleHoursError('Google has no place with that id.', 404, 'GOOGLE_PLACE_NOT_FOUND')
    if (res.status === 401 || res.status === 403 || (res.status === 400 && /API[_ ]KEY/i.test(text))) {
      throw new GoogleHoursError(
        'Google hours are not set up correctly: GOOGLE_MAPS_API_KEY is invalid or the Places API (New) is not enabled for it.',
        503,
        'GOOGLE_NOT_CONFIGURED'
      )
    }
    const reason =
      res.status === 429
          ? 'Google quota reached'
          : `Google answered ${res.status}`
    throw new GoogleHoursError(`Could not read hours from Google: ${reason}.`, 502, 'GOOGLE_UPSTREAM_ERROR')
  }
  return res.json()
}

/** Short links (maps.app.goo.gl, goo.gl/maps) are followed to the full Maps URL. */
async function expandShortLink(url: string): Promise<string> {
  if (!/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(url)) return url
  try {
    const res = await fetch(url, { redirect: 'follow', cache: 'no-store' })
    return res.url || url
  } catch {
    return url
  }
}

type PlacesSearchResponse = { places?: Array<{ id: string }> }

const NAME_STOPWORDS = new Set(['the', 'and', 'llc', 'inc', 'pllc', 'suite', 'ste', 'office', 'location'])

/** Lower-case words of 3+ letters, accents removed, for loose name matching. */
function nameWords(text: string | null | undefined): Set<string> {
  const plain = (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return new Set((plain.match(/[a-z]{3,}/g) ?? []).filter((w) => !NAME_STOPWORDS.has(w)))
}

/** The street number at the start of an address ("787 E Park Row Dr, …" → "787"). */
function streetNumber(address: string | null | undefined): string | null {
  return (address ?? '').trim().match(/^#?\s*(\d+)\b/)?.[1] ?? null
}

/**
 * A place found by search must look like the location: same street number, and
 * a name word in common with the location's title (or the name in its map
 * link). This stops a neighbour in the same plaza, or the bare building, being
 * taken for the clinic. Exported for tests.
 */
export function looksLikeSameLocation(
  location: { title: string; address: string | null },
  place: { name: string; address: string | null },
  linkName?: string
): boolean {
  const ours = streetNumber(location.address)
  if (!ours || ours !== streetNumber(place.address)) return false
  const theirs = nameWords(place.name)
  const mine = new Set([...nameWords(location.title), ...nameWords(linkName)])
  return [...mine].some((w) => theirs.has(w))
}

type PlaceLookup = { placeId: string; searched: boolean; linkName?: string }

async function findPlaceId(location: { title: string; address: string | null; google_map_url: string | null }): Promise<PlaceLookup> {
  const hint = readMapLink(location.google_map_url ? await expandShortLink(location.google_map_url) : null)
  if (hint.placeId) return { placeId: hint.placeId, searched: false }

  const textQuery = [hint.name ?? location.title, location.address].filter(Boolean).join(', ')
  const body: Record<string, unknown> = { textQuery, maxResultCount: 1 }
  if (hint.lat != null && hint.lng != null) {
    body.locationBias = { circle: { center: { latitude: hint.lat, longitude: hint.lng }, radius: 500 } }
  }
  const found = (await googleFetch('/places:searchText', { method: 'POST', body: JSON.stringify(body) }, 'places.id')) as PlacesSearchResponse
  const id = found.places?.[0]?.id
  if (!id) {
    throw new GoogleHoursError(
      `Google found no place for "${textQuery}". Add the location's Google Maps link so it can be matched.`,
      404,
      'GOOGLE_PLACE_NOT_FOUND'
    )
  }
  return { placeId: id, searched: true, linkName: hint.name }
}

type PlaceDetails = {
  id: string
  displayName?: { text?: string }
  formattedAddress?: string
  businessStatus?: string
  regularOpeningHours?: { periods?: GooglePeriod[] }
  currentOpeningHours?: GoogleCurrentHours
}

/**
 * Finds the location on Google and reads its regular opening hours and the
 * special days of the coming week. (currentOpeningHours is in the same Place
 * Details SKU as regularOpeningHours, so asking for it costs nothing extra.)
 */
export async function fetchGoogleHours(location: {
  title: string
  address: string | null
  google_map_url: string | null
}): Promise<GoogleHoursResult> {
  apiKey()
  const { placeId, searched, linkName } = await findPlaceId(location)
  const details = (await googleFetch(
    `/places/${encodeURIComponent(placeId)}`,
    { method: 'GET' },
    'id,displayName,formattedAddress,businessStatus,regularOpeningHours,currentOpeningHours'
  )) as PlaceDetails
  const periods = details.regularOpeningHours?.periods ?? []
  const place = {
    id: details.id,
    name: details.displayName?.text ?? '',
    address: details.formattedAddress ?? null,
    status: details.businessStatus ?? null,
  }
  if (searched && !looksLikeSameLocation(location, place, linkName)) {
    throw new GoogleHoursError(
      `Google's closest match is "${place.name}" (${place.address ?? 'no address'}), which does not look like this location. ` +
        "Add the location's Google Maps share link so it can be matched.",
      404,
      'GOOGLE_PLACE_NOT_FOUND'
    )
  }
  const fromPlaces = specialDaysFromGoogle(details.currentOpeningHours)
  const profile = await businessProfileSpecialDays(details.id)
  return {
    place: { ...place, name: place.name || location.title },
    hours: periods.length ? weeklyHoursFromGooglePeriods(periods) : null,
    special_days: profile ? mergeSpecialDaySources(profile.days, fromPlaces) : fromPlaces,
    special_days_source: profile ? 'business_profile' : 'places',
  }
}

/**
 * Special days from the connected Google Business Profile, or null when it is
 * not connected, does not list this place, or cannot be read (logged; the
 * Places result stands).
 */
async function businessProfileSpecialDays(placeId: string): Promise<{ days: SpecialDay[] } | null> {
  try {
    const result = await fetchBusinessProfileSpecialDays(placeId)
    if (result.status === 'ok') return result
    if (result.status === 'not_on_profile') {
      console.warn(`[google-hours] place ${placeId} is not on the connected Google Business Profile; using Places special days only`)
    }
    return null
  } catch (err) {
    console.error('[google-hours] Google Business Profile unavailable, using Places special days only:', err)
    return null
  }
}

/** Union by date; the profile's entry wins, Places only mirrors it. */
export function mergeSpecialDaySources(profile: readonly SpecialDay[], places: readonly SpecialDay[]): SpecialDay[] {
  const byDate = new Map(places.map((day) => [day.date, day]))
  for (const day of profile) byDate.set(day.date, day)
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}
