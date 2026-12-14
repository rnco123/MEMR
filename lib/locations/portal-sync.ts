import { bridgeGet, bridgePost } from '@/lib/bridge/sync'
import type { AdminLocationRow } from '@/lib/locations/admin-row'

/**
 * Re-pushes locations from the EMR to the portal through mcm-bridge.
 *
 * Every save already refreshes the portal copy; this is for the rows that were last
 * saved before the bridge mirrored a field (opening hours, for one), or whose portal
 * copy drifted. It sends the EMR row as it stands, so the EMR stays the master. Server
 * only.
 */

export type PortalSyncStatus = 'synced' | 'failed'

export type PortalSyncResult = {
  location_id: number
  title: string
  status: PortalSyncStatus
  /** Whether the bridge updated the linked portal row or created and linked a new one. */
  action?: 'created' | 'updated'
  portal_location_id?: number
  reason?: string
}

/** What the bridge answers from POST /locations/sync. It reports its own failures inline. */
type BridgeSyncResult = { ok: true; id: string; action: 'created' | 'updated' } | { ok: false; reason: string }

type LocationForPortal = Pick<
  AdminLocationRow,
  'id' | 'external_location_id' | 'title' | 'address' | 'phone' | 'email' | 'opening_hours' | 'special_hours'
>

/** Pushes one location's shared fields (weekly and special hours included) to its portal row. */
export async function syncLocationToPortal(location: LocationForPortal): Promise<PortalSyncResult> {
  const base = { location_id: location.id, title: location.title }
  try {
    const result = await bridgePost<BridgeSyncResult>('/locations/sync', {
      id: location.id,
      external_location_id: location.external_location_id,
      title: location.title,
      address: location.address,
      phone: location.phone,
      email: location.email,
      opening_hours: location.opening_hours,
      special_hours: location.special_hours,
    })
    if (!result?.ok) {
      return { ...base, status: 'failed', reason: result?.reason ?? 'The bridge did not confirm the portal write' }
    }
    return { ...base, status: 'synced', action: result.action, portal_location_id: Number(result.id) }
  } catch (err) {
    return { ...base, status: 'failed', reason: err instanceof Error ? err.message : 'Unexpected error' }
  }
}

type LocationListResponse = { data: AdminLocationRow[]; total: number; page: number; pageSize: number }

/** Every location, active or not, page by page from the bridge. */
async function allLocations(): Promise<AdminLocationRow[]> {
  const pageSize = 100
  const all: AdminLocationRow[] = []
  for (let page = 1; page <= 50; page++) {
    const res = await bridgeGet<LocationListResponse>(`/locations?status=all&page=${page}&pageSize=${pageSize}`)
    all.push(...res.data)
    if (res.data.length < pageSize || all.length >= res.total) break
  }
  return all
}

/** Pushes every location to the portal, one at a time, and reports each. */
export async function syncAllLocationsToPortal(): Promise<PortalSyncResult[]> {
  const results: PortalSyncResult[] = []
  for (const location of await allLocations()) {
    results.push(await syncLocationToPortal(location))
  }
  return results
}

export function summarizePortalSync(results: PortalSyncResult[]) {
  const count = (status: PortalSyncStatus) => results.filter((r) => r.status === status).length
  return { total: results.length, synced: count('synced'), failed: count('failed') }
}
