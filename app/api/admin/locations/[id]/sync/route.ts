import { NextResponse } from 'next/server'
import { AppError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { bridgeGet } from '@/lib/bridge/sync'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import { syncLocationToPortal } from '@/lib/locations/portal-sync'

export const dynamic = 'force-dynamic'

/**
 * POST — re-pushes one location to the patient portal through the bridge, as it
 * stands in the EMR. Links a portal row first when the location never had one.
 */
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const locationId = Number(params.id)
    if (!Number.isFinite(locationId) || locationId <= 0) throw new ValidationError('Invalid location id')

    const location = await bridgeGet<AdminLocationRow>(`/locations/${locationId}`)
    const result = await syncLocationToPortal(location)
    if (result.status === 'failed') {
      throw new AppError(result.reason ?? 'Could not sync this location to the portal', 502, 'PORTAL_SYNC_FAILED')
    }

    await logAuditEvent('settings_changed', 'system', locationId, {
      action: 'location_portal_synced',
      title: location.title,
      portal_location_id: result.portal_location_id,
      portal_action: result.action,
      actor_id: user.id,
    })
    return NextResponse.json({ success: true, data: result })
  } catch (e) {
    return handleApiError(e)
  }
}
