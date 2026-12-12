import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { googleErrorToAppError, summarizeGoogleHoursSync, syncAllGoogleHours } from '@/lib/locations/google-hours-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** POST — updates every active, mapped location's hours from Google through the bridge. */
export async function POST() {
  try {
    const user = await requireAdminUser()
    const results = await syncAllGoogleHours()
    const summary = summarizeGoogleHoursSync(results)
    if (summary.updated > 0) {
      await logAuditEvent('settings_changed', 'system', undefined, {
        action: 'location_hours_from_google_all',
        updated: summary.updated,
        actor_id: user.id,
      })
    }
    return NextResponse.json({ success: true, summary, results })
  } catch (e) {
    return handleApiError(googleErrorToAppError(e))
  }
}
