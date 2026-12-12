import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { summarizePortalSync, syncAllLocationsToPortal } from '@/lib/locations/portal-sync'

export const dynamic = 'force-dynamic'

/**
 * POST — re-pushes every location to the patient portal through the bridge.
 * The EMR is the master: each portal copy takes the EMR's title, address, phone,
 * email and opening hours. Nothing in the EMR changes.
 */
export async function POST() {
  try {
    const user = await requireAdminUser()
    const results = await syncAllLocationsToPortal()
    const summary = summarizePortalSync(results)
    await logAuditEvent('settings_changed', 'system', undefined, {
      action: 'location_portal_synced_all',
      synced: summary.synced,
      failed: summary.failed,
      actor_id: user.id,
    })
    return NextResponse.json({ success: true, summary, results })
  } catch (e) {
    return handleApiError(e)
  }
}
