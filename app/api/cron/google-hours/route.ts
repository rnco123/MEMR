import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { googleErrorToAppError, summarizeGoogleHoursSync, syncAllGoogleHours } from '@/lib/locations/google-hours-sync'

export const dynamic = 'force-dynamic'
// Nothing here reads cookies, so Next would otherwise cache and replay the database calls.
export const fetchCache = 'force-no-store'

/**
 * Daily Google hours job. The server starts it itself once a day (see
 * lib/locations/google-hours-schedule.ts); anything else that calls it must
 * send "Authorization: Bearer $CRON_SECRET". Other callers are refused.
 */
export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim()
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTHENTICATION_ERROR' }, { status: 401 })
    }
    const results = await syncAllGoogleHours()
    const summary = summarizeGoogleHoursSync(results)
    // eslint-disable-next-line no-console -- one line per daily run, read in the Railway logs
    console.log('[cron google-hours]', JSON.stringify(summary))
    return NextResponse.json({ success: true, summary, results })
  } catch (e) {
    return handleApiError(googleErrorToAppError(e))
  }
}
