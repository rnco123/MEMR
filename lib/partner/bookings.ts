import 'server-only'
import { AppError } from '@/lib/api-error-handler'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/supabase/fetch-pages'

type Admin = ReturnType<typeof createAdminClient>

const DB_ERRORS: Record<string, [message: string, status: number]> = {
  PARTNER_SUSPENDED: ['Partner access is suspended', 403],
  PARTNER_CREDIT_EMPTY: ['There is no Partner Credit left. Add credit before booking.', 402],
  PARTNER_LOCATION_NOT_ALLOWED: ['This clinic is not available for booking', 400],
  PARTNER_SERVICE_NOT_OFFERED: ['This service is not available at this clinic', 400],
  PARTNER_SLOT_TAKEN: ['That time was just taken. Please pick another one.', 409],
  PARTNER_BOOKING_NOT_FOUND: ['Booking not found', 404],
  PARTNER_BOOKING_CLOSED: ['This partner booking is already closed', 409],
  PARTNER_VISIT_NOT_LINKABLE: ['This visit cannot be linked. It must be at the same clinic on the same day.', 409],
  PARTNER_NOTHING_TO_UNDO: ['There is nothing to undo', 409],
  PARTNER_ALREADY_CHARGED: ['Partner Credit was already charged for this visit. Use Move to clinic, which returns it.', 409],
  PARTNER_CHARGE_NOT_FOUND: ['That charge was not found', 404],
  PARTNER_TOP_UP_TOO_SMALL: ['The smallest amount that can be added is $1,000', 400],
  PARTNER_VISIT_STARTED: ['The clinic has already started this visit. Please call the clinic to change it.', 409],
}

/** Turns a refusal from the partner database functions into a clear message. */
export function partnerDbError(error: { message?: string }): unknown {
  const code = Object.keys(DB_ERRORS).find((key) => error.message?.includes(key))
  if (!code) return error
  const [message, status] = DB_ERRORS[code]!
  return new AppError(message, status, code)
}

/** Every price ever set, newest first. */
export async function loadPriceHistory(admin: Admin, tenantId: number) {
  return fetchAllPages((from, to) =>
    admin
      .from('partner_prices')
      .select('id, service_id, price_cents, coverage, offered, created_at')
      .eq('tenant_id', tenantId)
      .order('id', { ascending: false })
      .range(from, to)
  )
}

/** The price in force for each service: the newest row wins. */
export function currentPrices<T extends { service_id: number }>(newestFirst: T[]): Map<number, T> {
  const current = new Map<number, T>()
  for (const row of newestFirst) if (!current.has(row.service_id)) current.set(row.service_id, row)
  return current
}
