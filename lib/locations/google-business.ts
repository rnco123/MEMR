import { isIsoDate, upcomingSpecialDays, type SpecialDay } from '@/lib/locations/special-hours'

/**
 * Special hours straight from the clinic's own Google Business Profile.
 *
 * The Places API reports special days only for the coming week. The Business
 * Profile API returns every exception the business has entered on its listing,
 * holidays months ahead included, but it reads the listings as their owner, so
 * it needs an OAuth grant and a Google Cloud project approved for the Business
 * Profile APIs (docs/GOOGLE_BUSINESS_PROFILE.md walks through it):
 *
 *   GOOGLE_BUSINESS_CLIENT_ID, GOOGLE_BUSINESS_CLIENT_SECRET  an OAuth client of type "Desktop app"
 *   GOOGLE_BUSINESS_REFRESH_TOKEN  refresh token of an owner or manager of the listings
 *                                  (scripts/google-business-auth.mjs produces one)
 *
 * Optional: unset, lookups use the Places result alone. Failures here never
 * fail a lookup; the caller logs them and the Places result stands. Listings
 * are matched to Places by place id. Server only.
 */

const ACCOUNTS_BASE = 'https://mybusinessaccountmanagement.googleapis.com/v1'
const INFO_BASE = 'https://mybusinessbusinessinformation.googleapis.com/v1'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const BUSINESS_PROFILE_SCOPE = 'https://www.googleapis.com/auth/business.manage'
/** How long the place id → listing index is trusted before it is rebuilt. */
const INDEX_TTL_MS = 6 * 60 * 60 * 1000
/** A place missing from the index triggers one rebuild, at most this often. */
const MISS_REBUILD_MS = 10 * 60 * 1000

/** google.type.Date */
export type BusinessDate = { year?: number; month?: number; day?: number }
/** google.type.TimeOfDay; hours may be 24 for "end of day". */
export type BusinessTime = { hours?: number; minutes?: number; seconds?: number; nanos?: number }
export type BusinessSpecialHourPeriod = {
  startDate?: BusinessDate
  endDate?: BusinessDate
  openTime?: BusinessTime
  closeTime?: BusinessTime
  closed?: boolean
}
export type BusinessSpecialHours = { specialHourPeriods?: BusinessSpecialHourPeriod[] }

export type BusinessProfileSpecialDays =
  | { status: 'not_configured' }
  | { status: 'not_on_profile' }
  | { status: 'ok'; listing: string; days: SpecialDay[] }

export class BusinessProfileError extends Error {
  constructor(
    message: string,
    public statusCode: number
  ) {
    super(message)
    this.name = 'BusinessProfileError'
  }
}

type Credentials = { clientId: string; clientSecret: string; refreshToken: string }

function credentials(): Credentials | null {
  const clientId = process.env.GOOGLE_BUSINESS_CLIENT_ID?.trim()
  const clientSecret = process.env.GOOGLE_BUSINESS_CLIENT_SECRET?.trim()
  const refreshToken = process.env.GOOGLE_BUSINESS_REFRESH_TOKEN?.trim()
  return clientId && clientSecret && refreshToken ? { clientId, clientSecret, refreshToken } : null
}

export function isBusinessProfileConfigured(): boolean {
  return credentials() !== null
}

const pad = (n: number) => String(n).padStart(2, '0')

const isoDate = (d: BusinessDate | undefined): string | null => {
  if (!d?.year || !d.month || !d.day) return null
  const iso = `${d.year}-${pad(d.month)}-${pad(d.day)}`
  return isIsoDate(iso) ? iso : null
}

/** TimeOfDay → HH:mm; 24:00 (end of day) becomes 23:59, which the EMR can store. */
const hhmm = (t: BusinessTime | undefined): string => {
  const hours = t?.hours ?? 0
  const minutes = t?.minutes ?? 0
  if (hours >= 24) return '23:59'
  return `${pad(hours)}:${pad(minutes)}`
}

/**
 * Business Profile specialHours → special-hours entries, one per date: closed
 * when any period marks the day closed, otherwise one span from the earliest
 * opening to the latest closing (a period that runs into the next day ends at
 * 23:59), as the Places conversion does.
 */
export function specialDaysFromBusinessProfile(special: BusinessSpecialHours | undefined): SpecialDay[] {
  const byDate = new Map<string, SpecialDay>()
  for (const period of special?.specialHourPeriods ?? []) {
    const date = isoDate(period.startDate)
    if (!date) continue
    const existing = byDate.get(date)
    if (existing?.closed) continue
    if (period.closed) {
      byDate.set(date, { date, closed: true, source: 'google' })
      continue
    }
    const start = hhmm(period.openTime)
    const endsSameDay = !period.endDate || isoDate(period.endDate) === date
    const end = endsSameDay && period.closeTime ? hhmm(period.closeTime) : '23:59'
    if (start >= end) continue
    const span =
      existing?.start && existing.end
        ? { start: start < existing.start ? start : existing.start, end: end > existing.end ? end : existing.end }
        : { start, end }
    byDate.set(date, { date, closed: false, ...span, source: 'google' })
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

let token: { value: string; expiresAt: number } | null = null

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, cache: 'no-store' })
  } catch (err) {
    throw new BusinessProfileError(`Could not reach Google Business Profile: ${err instanceof Error ? err.message : String(err)}`, 502)
  }
}

async function accessToken(creds: Credentials): Promise<string> {
  if (token && token.expiresAt > Date.now() + 60_000) return token.value
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    refresh_token: creds.refreshToken,
  })
  const res = await send(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })
  if (!res.ok) {
    token = null
    const text = await res.text()
    throw new BusinessProfileError(`Google refused the Business Profile refresh token (${res.status}): ${text.slice(0, 300)}`, 503)
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) throw new BusinessProfileError('Google returned no access token for the Business Profile.', 503)
  token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000 }
  return token.value
}

async function businessGet<T>(creds: Credentials, url: string): Promise<T> {
  const res = await send(url, { method: 'GET', headers: { Authorization: `Bearer ${await accessToken(creds)}` } })
  if (!res.ok) {
    if (res.status === 401) token = null
    const text = await res.text()
    throw new BusinessProfileError(
      `Google Business Profile answered ${res.status} for ${url.replace(/\?.*$/, '')}: ${text.slice(0, 300)}`,
      res.status === 429 ? 429 : 502
    )
  }
  return (await res.json()) as T
}

type Listing = { name: string; title: string | null }
type Page<T> = T & { nextPageToken?: string }

let index: { byPlaceId: Map<string, Listing>; builtAt: number } | null = null
let building: Promise<Map<string, Listing>> | null = null

async function listAccounts(creds: Credentials): Promise<string[]> {
  const names: string[] = []
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ pageSize: '20' })
    if (pageToken) params.set('pageToken', pageToken)
    const page = await businessGet<Page<{ accounts?: Array<{ name?: string }> }>>(creds, `${ACCOUNTS_BASE}/accounts?${params}`)
    for (const account of page.accounts ?? []) if (account.name) names.push(account.name)
    pageToken = page.nextPageToken
  } while (pageToken)
  return names
}

async function buildIndex(creds: Credentials): Promise<Map<string, Listing>> {
  const byPlaceId = new Map<string, Listing>()
  for (const account of await listAccounts(creds)) {
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({ readMask: 'name,title,metadata', pageSize: '100' })
      if (pageToken) params.set('pageToken', pageToken)
      const page = await businessGet<Page<{ locations?: Array<{ name?: string; title?: string; metadata?: { placeId?: string } }> }>>(
        creds,
        `${INFO_BASE}/${account}/locations?${params}`
      )
      for (const listing of page.locations ?? []) {
        if (listing.name && listing.metadata?.placeId) byPlaceId.set(listing.metadata.placeId, { name: listing.name, title: listing.title ?? null })
      }
      pageToken = page.nextPageToken
    } while (pageToken)
  }
  return byPlaceId
}

async function listingIndex(creds: Credentials, force = false): Promise<Map<string, Listing>> {
  if (!force && index && Date.now() - index.builtAt < INDEX_TTL_MS) return index.byPlaceId
  if (!building) {
    building = buildIndex(creds)
      .then((byPlaceId) => {
        index = { byPlaceId, builtAt: Date.now() }
        return byPlaceId
      })
      .finally(() => {
        building = null
      })
  }
  return building
}

/**
 * The special hours the Business Profile lists for the listing whose Maps
 * place id is `placeId`, upcoming days only. Throws BusinessProfileError when
 * Google cannot be read; callers fall back to the Places result.
 */
export async function fetchBusinessProfileSpecialDays(placeId: string, today?: string): Promise<BusinessProfileSpecialDays> {
  const creds = credentials()
  if (!creds) return { status: 'not_configured' }
  let listing = (await listingIndex(creds)).get(placeId)
  if (!listing && index && Date.now() - index.builtAt > MISS_REBUILD_MS) {
    // A listing added since the index was built: rebuild once and look again.
    listing = (await listingIndex(creds, true)).get(placeId)
  }
  if (!listing) return { status: 'not_on_profile' }
  const params = new URLSearchParams({ readMask: 'specialHours' })
  const location = await businessGet<{ specialHours?: BusinessSpecialHours }>(creds, `${INFO_BASE}/${listing.name}?${params}`)
  return { status: 'ok', listing: listing.title ?? listing.name, days: upcomingSpecialDays(specialDaysFromBusinessProfile(location.specialHours), today) }
}

/** Test hook: forget the cached token and listing index. */
export function resetBusinessProfileCache(): void {
  token = null
  index = null
  building = null
}
