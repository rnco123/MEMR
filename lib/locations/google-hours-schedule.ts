/**
 * Daily Google hours sync, run by the server process itself (server only).
 *
 * The app runs as one long-lived `next start` process on Railway, so a timer
 * here does the job a platform cron would. Once a day it calls this server's
 * own /api/cron/google-hours route over localhost. Going through the route
 * keeps the run inside a request, which the page cache refresh needs.
 *
 * - On in production when GOOGLE_MAPS_API_KEY is set; GOOGLE_HOURS_DAILY_SYNC=off turns it off.
 * - GOOGLE_HOURS_SYNC_HOUR_UTC: hour of the run, 0–23, default 11 (early morning in the US).
 * - CRON_SECRET: shared with the route. When unset, a random one is made for
 *   this process, so only this timer can start the run.
 *
 * With several replicas each one runs it; that is harmless (the second run
 * finds the hours already match), just extra Google calls.
 */

import { randomUUID } from 'crypto'
import { isProduction } from '@/lib/config/environment'

const DEFAULT_HOUR_UTC = 11
let started = false

export function isGoogleHoursDailySyncEnabled(): boolean {
  return (
    isProduction &&
    Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim()) &&
    process.env.GOOGLE_HOURS_DAILY_SYNC?.trim().toLowerCase() !== 'off'
  )
}

function runHourUtc(): number {
  const hour = Number(process.env.GOOGLE_HOURS_SYNC_HOUR_UTC)
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_HOUR_UTC
}

/** Milliseconds from `now` until the next run at `hourUtc`:00 UTC. */
export function msUntilNextRun(now: Date, hourUtc: number): number {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc))
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1)
  return next.getTime() - now.getTime()
}

async function runOnce(): Promise<void> {
  const port = process.env.PORT || '3000'
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/cron/google-hours`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      cache: 'no-store',
    })
    const text = await res.text()
    if (!res.ok) console.error(`[google-hours] daily sync failed (${res.status}): ${text.slice(0, 500)}`)
  } catch (err) {
    console.error('[google-hours] daily sync could not start:', err)
  }
}

export function startGoogleHoursDailySync(): void {
  if (started || !isGoogleHoursDailySyncEnabled()) return
  started = true
  if (!process.env.CRON_SECRET?.trim()) process.env.CRON_SECRET = randomUUID()

  const hour = runHourUtc()
  const scheduleNext = () => {
    const timer = setTimeout(async () => {
      await runOnce()
      scheduleNext()
    }, msUntilNextRun(new Date(), hour))
    timer.unref?.()
  }
  scheduleNext()
}
