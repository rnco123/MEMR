import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { runPartnerJobs } from '@/lib/partner/jobs'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
// Nothing here reads cookies, so Next would otherwise cache and replay the database calls.
export const fetchCache = 'force-no-store'

/** Partner bills, alerts and statements. Started by lib/partner/schedule.ts; others need CRON_SECRET. */
export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim()
    if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUTHENTICATION_ERROR' }, { status: 401 })
    }
    const result = await runPartnerJobs(createAdminClient())
    if (result.sent || result.failed || result.expired || result.errors.length) {
      // eslint-disable-next-line no-console -- read in the Railway logs; holds counts and ids only
      console.log('[cron partners]', JSON.stringify(result))
    }
    return NextResponse.json({ success: result.errors.length === 0, ...result })
  } catch (e) {
    return handleApiError(e)
  }
}
