import { NextResponse } from 'next/server'
import { AppError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { bridgeGet } from '@/lib/bridge/sync'
import { revalidateCache } from '@/lib/cache'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import { googleErrorToAppError, syncLocationGoogleHours } from '@/lib/locations/google-hours-sync'

export const dynamic = 'force-dynamic'

/**
 * POST { apply?: boolean } — reads this location's hours from Google.
 * Without apply it only previews them; with apply it saves them through the
 * bridge (EMR and portal) when they differ from the current hours.
 */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const locationId = Number(params.id)
    if (!Number.isFinite(locationId) || locationId <= 0) throw new ValidationError('Invalid location id')

    const body = (await request.json().catch(() => ({}))) as { apply?: unknown }
    const apply = body.apply === true

    const location = await bridgeGet<AdminLocationRow>(`/locations/${locationId}`)
    const result = await syncLocationGoogleHours(location, apply)
    if (result.status === 'failed') throw new AppError(result.reason ?? 'Could not read hours from Google', 502, 'GOOGLE_UPSTREAM_ERROR')

    if (result.status === 'updated') {
      await revalidateCache('locations')
      await logAuditEvent('settings_changed', 'system', locationId, {
        action: 'location_hours_from_google',
        title: location.title,
        google_place_id: result.place?.id,
        actor_id: user.id,
      })
    }
    return NextResponse.json({ success: true, data: result })
  } catch (e) {
    return handleApiError(googleErrorToAppError(e))
  }
}
