import { AppError } from '@/lib/api-error-handler'
import { bridgeGet, bridgePatch } from '@/lib/bridge/sync'
import { revalidateCache } from '@/lib/cache'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import { fetchGoogleHours, GoogleHoursError, sameWeeklyHours, type GooglePlaceSummary, type SpecialDaysSource } from '@/lib/locations/google-hours'
import { googleHoursTenantIds, isGoogleHoursTenant } from '@/lib/locations/google-hours-scope'
import { isStructuredOpeningHours, parseOpeningHours, serializeOpeningHours, type WeeklyHours } from '@/lib/locations/hours'
import {
  mergeGoogleSpecialDays,
  parseSpecialHours,
  sameSpecialHours,
  serializeSpecialHours,
  upcomingSpecialDays,
  type SpecialDay,
} from '@/lib/locations/special-hours'

/**
 * Pulls a location's latest hours from Google — the weekly hours and the special
 * days of the coming week — and saves them through mcm-bridge, which writes the
 * EMR and keeps the portal copy in step, the same path as an admin editing the
 * hours by hand. Server only.
 */

export type GoogleHoursSyncStatus = 'updated' | 'unchanged' | 'preview' | 'skipped' | 'failed'

export type GoogleHoursSyncResult = {
  location_id: number
  title: string
  status: GoogleHoursSyncStatus
  place?: GooglePlaceSummary
  /** Hours from Google (null when Google lists none). */
  google_hours?: WeeklyHours | null
  /** Hours saved on the location before this sync (null when none or free text). */
  current_hours?: WeeklyHours | null
  /** Special days from Google: the coming week (places) or every exception on the listing (business_profile). */
  google_special_days?: SpecialDay[]
  google_special_days_source?: SpecialDaysSource
  /** Upcoming special hours saved on the location before this sync. */
  current_special_days?: SpecialDay[]
  reason?: string
}

type LocationForSync = Pick<AdminLocationRow, 'id' | 'title' | 'address' | 'google_map_url' | 'opening_hours' | 'special_hours' | 'tenant_id'>

/** In scope: an active location of a Google-hours tenant with an address or a Maps link to find it by. */
const isSyncable = (l: AdminLocationRow) =>
  l.is_active && isGoogleHoursTenant(l.tenant_id) && Boolean(l.address?.trim() || l.google_map_url?.trim())

/**
 * Reads the location's hours from Google; with `apply`, saves them when they
 * differ from what the location has now. Google's special days are folded into
 * the saved special hours (see mergeGoogleSpecialDays); only the fields that
 * changed are sent.
 */
export async function syncLocationGoogleHours(location: LocationForSync, apply: boolean): Promise<GoogleHoursSyncResult> {
  const base = { location_id: location.id, title: location.title }
  if (!isGoogleHoursTenant(location.tenant_id)) {
    return { ...base, status: 'skipped', reason: "Hours from Google are not turned on for this location's tenant." }
  }
  const current = isStructuredOpeningHours(location.opening_hours) ? parseOpeningHours(location.opening_hours) : null
  const currentSpecial = parseSpecialHours(location.special_hours)

  let found
  try {
    found = await fetchGoogleHours(location)
  } catch (err) {
    // A missing or rejected API key fails every location the same way: stop and say so once.
    if (err instanceof GoogleHoursError && err.code === 'GOOGLE_NOT_CONFIGURED') throw err
    if (err instanceof GoogleHoursError) return { ...base, status: err.code === 'GOOGLE_PLACE_NOT_FOUND' ? 'skipped' : 'failed', reason: err.message }
    throw err
  }

  const result = {
    ...base,
    place: found.place,
    google_hours: found.hours,
    current_hours: current,
    google_special_days: found.special_days,
    google_special_days_source: found.special_days_source,
    current_special_days: upcomingSpecialDays(currentSpecial),
  }
  if (found.place.status === 'CLOSED_PERMANENTLY') {
    return { ...result, status: 'skipped', reason: 'Google lists this place as permanently closed; hours were not changed.' }
  }
  if (!found.hours) return { ...result, status: 'skipped', reason: 'Google lists no opening hours for this place.' }

  const mergedSpecial = mergeGoogleSpecialDays(currentSpecial, found.special_days)
  const weeklyChanged = !(current && sameWeeklyHours(current, found.hours))
  const specialChanged = !sameSpecialHours(currentSpecial, mergedSpecial)
  if (!weeklyChanged && !specialChanged) return { ...result, status: 'unchanged' }
  if (!apply) return { ...result, status: 'preview' }

  const patch: { opening_hours?: string | null; special_hours?: string | null } = {}
  if (weeklyChanged) patch.opening_hours = serializeOpeningHours(found.hours)
  if (specialChanged) patch.special_hours = serializeSpecialHours(mergedSpecial)
  await bridgePatch(`/locations/${location.id}`, patch)
  return { ...result, status: 'updated' }
}

type LocationListResponse = { data: AdminLocationRow[]; total: number; page: number; pageSize: number }

/** Every location in scope, read tenant by tenant and page by page from the bridge. */
async function syncableLocations(): Promise<AdminLocationRow[]> {
  const pageSize = 100
  const all: AdminLocationRow[] = []
  for (const tenantId of googleHoursTenantIds()) {
    const ofTenant: AdminLocationRow[] = []
    for (let page = 1; page <= 50; page++) {
      const res = await bridgeGet<LocationListResponse>(
        `/locations?status=active&tenantId=${tenantId}&page=${page}&pageSize=${pageSize}`
      )
      ofTenant.push(...res.data)
      if (res.data.length < pageSize || ofTenant.length >= res.total) break
    }
    all.push(...ofTenant)
  }
  return all.filter(isSyncable)
}

/** Updates the hours of every location in scope from Google, one at a time. */
export async function syncAllGoogleHours(): Promise<GoogleHoursSyncResult[]> {
  const results: GoogleHoursSyncResult[] = []
  for (const location of await syncableLocations()) {
    try {
      results.push(await syncLocationGoogleHours(location, true))
    } catch (err) {
      if (err instanceof GoogleHoursError && err.code === 'GOOGLE_NOT_CONFIGURED') throw err
      results.push({
        location_id: location.id,
        title: location.title,
        status: 'failed',
        reason: err instanceof Error ? err.message : 'Unexpected error',
      })
    }
  }
  if (results.some((r) => r.status === 'updated')) await revalidateCache('locations')
  return results
}

export function summarizeGoogleHoursSync(results: GoogleHoursSyncResult[]) {
  const count = (s: GoogleHoursSyncStatus) => results.filter((r) => r.status === s).length
  return { total: results.length, updated: count('updated'), unchanged: count('unchanged'), skipped: count('skipped'), failed: count('failed') }
}

/** Turns a Google error into the API's error type so routes answer with its message and status. */
export function googleErrorToAppError(err: unknown): unknown {
  return err instanceof GoogleHoursError ? new AppError(err.message, err.statusCode, err.code) : err
}
