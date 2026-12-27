/**
 * Partner bills, alerts and statements, run by the server process itself (server only).
 * Works like lib/locations/google-hours-schedule.ts: a timer calls this server's own
 * /api/cron/partners route. On in production; PARTNER_JOBS=on or off overrides that.
 * Several servers may run it: each email is claimed in the database first, so it goes once.
 */
import { randomUUID } from 'crypto'
import { isProduction } from '@/lib/config/environment'

const EVERY_MS = 5 * 60_000
let started = false

export function isPartnerJobsEnabled(): boolean {
  const setting = process.env.PARTNER_JOBS?.trim().toLowerCase()
  return setting === 'on' || (isProduction && setting !== 'off')
}

async function runOnce(): Promise<void> {
  try {
    const res = await fetch(`http://127.0.0.1:${process.env.PORT || '3000'}/api/cron/partners`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      cache: 'no-store',
    })
    if (!res.ok) console.error(`[partners] job failed (${res.status}): ${(await res.text()).slice(0, 500)}`)
  } catch (err) {
    console.error('[partners] job could not start:', err)
  }
}

export function startPartnerJobs(): void {
  if (started || !isPartnerJobsEnabled()) return
  started = true
  if (!process.env.CRON_SECRET?.trim()) process.env.CRON_SECRET = randomUUID()
  const scheduleNext = () => {
    const timer = setTimeout(async () => {
      await runOnce()
      scheduleNext()
    }, EVERY_MS)
    timer.unref?.()
  }
  scheduleNext()
}
