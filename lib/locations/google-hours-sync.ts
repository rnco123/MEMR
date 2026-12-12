import { AppError } from '@/lib/api-error-handler'
import { bridgeGet, bridgePatch } from '@/lib/bridge/sync'
import { revalidateCache } from '@/lib/cache'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import { fetchGoogleHours, GoogleHoursError, sameWeeklyHours, type GooglePlaceSummary } from '@/lib/locations/google-hours'
import { isStructuredOpeningHours, parseOpeningHours, serializeOpeningHours, type WeeklyHours } from '@/lib/locations/hours'

/**
 * Pulls a location's latest hours from Google and saves them through mcm-bridge,
 * which writes the EMR and keeps the portal copy in step, the same path as an
 * admin editing the hours by hand. Server only.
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
  reason?: string
}

type LocationForSync = Pick<AdminLocationRow, 'id' | 'title' | 'address' | 'google_map_url' | 'opening_hours'>

/** A location is "mapped" once it has a Google Maps link. */
export const isMappedLocation = (l: Pick<AdminLocationRow, 'google_map_url'>) => Boolean(l.google_map_url?.trim())

/**
 * Reads the location's hours from Google; with `apply`, saves them when they
 * differ from what the location has now.
 */
export async function syncLocationGoogleHours(location: LocationForSync, apply: boolean): Promise<GoogleHoursSyncResult> {
  const base = { location_id: location.id, title: location.title }
  const current = isStructuredOpeningHours(location.opening_hours) ? parseOpeningHours(location.opening_hours) : null

  let found
  try {
    found = await fetchGoogleHours(location)
  } catch (err) {
    // A missing or rejected API key fails every location the same way: stop and say so once.
    if (err instanceof GoogleHoursError && err.code === 'GOOGLE_NOT_CONFIGURED') throw err
    if (err instanceof GoogleHoursError) return { ...base, status: err.code === 'GOOGLE_PLACE_NOT_FOUND' ? 'skipped' : 'failed', reason: err.message }
    throw err
  }

  const result = { ...base, place: found.place, google_hours: found.hours, current_hours: current }
  if (found.place.status === 'CLOSED_PERMANENTLY') {
    return { ...result, status: 'skipped', reason: 'Google lists this place as permanently closed; hours were not changed.' }
  }
  if (!found.hours) return { ...result, status: 'skipped', reason: 'Google lists no opening hours for this place.' }
  if (current && sameWeeklyHours(current, found.hours)) return { ...result, status: 'unchanged' }
  if (!apply) return { ...result, status: 'preview' }

  await bridgePatch(`/locations/${location.id}`, { opening_hours: serializeOpeningHours(found.hours) })
  return { ...result, status: 'updated' }
}

type LocationListResponse = { data: AdminLocationRow[]; total: number; page: number; pageSize: number }

/** Every active location with a Google Maps link, read page by page from the bridge. */
async function mappedLocations(): Promise<AdminLocationRow[]> {
  const pageSize = 100
  const all: AdminLocationRow[] = []
  for (let page = 1; page <= 50; page++) {
    const res = await bridgeGet<LocationListResponse>(`/locations?status=active&page=${page}&pageSize=${pageSize}`)
    all.push(...res.data)
    if (res.data.length < pageSize || all.length >= res.total) break
  }
  return all.filter((l) => l.is_active && isMappedLocation(l))
}

/** Updates the hours of every mapped location from Google, one at a time. */
export async function syncAllGoogleHours(): Promise<GoogleHoursSyncResult[]> {
  const results: GoogleHoursSyncResult[] = []
  for (const location of await mappedLocations()) {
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
