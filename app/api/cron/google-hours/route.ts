import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { googleErrorToAppError, summarizeGoogleHoursSync, syncAllGoogleHours } from '@/lib/locations/google-hours-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Daily job (vercel.json crons): updates every active, mapped location's hours
 * from Google through the bridge. Vercel calls it with "Authorization: Bearer
 * $CRON_SECRET"; any other caller is refused.
 */
export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim()
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTHENTICATION_ERROR' }, { status: 401 })
    }
    const results = await syncAllGoogleHours()
    const summary = summarizeGoogleHoursSync(results)
    // eslint-disable-next-line no-console -- one line per daily run, read in Vercel logs
    console.log('[cron google-hours]', JSON.stringify(summary))
    return NextResponse.json({ success: true, summary, results })
  } catch (e) {
    return handleApiError(googleErrorToAppError(e))
  }
}
