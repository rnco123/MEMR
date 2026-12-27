import 'server-only'
import { AppError, NotFoundError } from '@/lib/api-error-handler'
import { getClinicCurrentTimeString, getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import type { PartnerContext } from '@/lib/partner/auth'
import { addDaysIso, openSlots } from '@/lib/partner/slots'
import type { PartnerBookingRow, PartnerCoverage, PartnerOptions } from '@/lib/partner/types'
import type { PartnerBookingInput } from '@/lib/partner/validation'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllPages } from '@/lib/supabase/fetch-pages'

type Admin = ReturnType<typeof createAdminClient>
type Scope = Pick<PartnerContext, 'admin' | 'tenantId'>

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

export async function loadPartnerOptions({ admin, tenantId }: Scope): Promise<PartnerOptions> {
  const [locations, prices, balance] = await Promise.all([
    admin
      .from('partner_locations')
      .select('locations!inner(id, title, address, is_active)')
      .eq('tenant_id', tenantId)
      .eq('allowed', true)
      .eq('locations.is_active', true),
    loadPriceHistory(admin, tenantId),
    admin.rpc('partner_credit_balance', { p_tenant_id: tenantId }),
  ])
  if (locations.error) throw locations.error
  if (balance.error) throw balance.error
  const clinics = (locations.data ?? []).map(
    (row) => row.locations as unknown as { id: number; title: string; address: string | null }
  )
  const offered = [...currentPrices(prices).values()].filter((price) => price.offered)

  const available = new Map<number, number[]>()
  const titles = new Map<number, { title_en: string; title_es: string | null }>()
  if (clinics.length > 0 && offered.length > 0) {
    const { data, error } = await admin
      .from('location_services')
      .select('location_id, services!inner(id, title_en, title_es)')
      .in('location_id', clinics.map((clinic) => clinic.id))
      .in('service_id', offered.map((price) => price.service_id))
    if (error) throw error
    for (const row of data ?? []) {
      const service = row.services as unknown as { id: number; title_en: string; title_es: string | null }
      titles.set(service.id, service)
      available.set(service.id, [...(available.get(service.id) ?? []), Number(row.location_id)])
    }
  }
  return {
    can_book: Number(balance.data) > 0,
    locations: clinics
      .map(({ id, title, address }) => ({ id, title, address }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    services: offered
      .filter((price) => available.has(price.service_id))
      .map((price) => ({
        id: price.service_id as number,
        title_en: titles.get(price.service_id)!.title_en,
        title_es: titles.get(price.service_id)!.title_es,
        price_cents: Number(price.price_cents),
        coverage: price.coverage as PartnerCoverage,
        location_ids: available.get(price.service_id)!,
      }))
      .sort((a, b) => a.title_en.localeCompare(b.title_en)),
  }
}

/** Open times only: who holds the other times is never sent to a partner. */
export async function loadOpenSlots({ admin, tenantId }: Scope, locationId: number, date: string): Promise<string[]> {
  const [allowed, settings, visits] = await Promise.all([
    admin
      .from('partner_locations')
      .select('locations!inner(opening_hours, special_hours, is_active)')
      .eq('tenant_id', tenantId)
      .eq('location_id', locationId)
      .eq('allowed', true)
      .maybeSingle(),
    admin.from('partner_settings').select('slot_minutes, slot_capacity').eq('tenant_id', tenantId).single(),
    admin
      .from('appointments')
      .select('appointment_time')
      .eq('location_id', locationId)
      .eq('appointment_date', date)
      .not('appointment_time', 'is', null)
      .or('status.is.null,status.neq.cancelled'),
  ])
  if (allowed.error) throw allowed.error
  if (settings.error) throw settings.error
  if (visits.error) throw visits.error
  const location = allowed.data?.locations as unknown as
    | { opening_hours: string | null; special_hours: string | null; is_active: boolean }
    | undefined
  if (!location?.is_active) throw new NotFoundError('This clinic is not available for booking')
  return openSlots({
    openingHours: location.opening_hours,
    specialHours: location.special_hours,
    date,
    slotMinutes: settings.data.slot_minutes as number,
    slotCapacity: settings.data.slot_capacity as number,
    bookedTimes: (visits.data ?? []).map((visit) => visit.appointment_time as string),
    today: getClinicTodayDateString(),
    nowTime: getClinicCurrentTimeString(),
  })
}

/**
 * Books a visit and returns the booking id. The answer is the same whether or not the
 * person already had a chart, so a scheduler can never learn that they did.
 */
export async function createPartnerBooking(context: PartnerContext, input: PartnerBookingInput): Promise<number> {
  const { admin, tenantId } = context
  const { data: repeat, error: repeatError } = await admin
    .from('partner_bookings')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('request_key', input.request_key)
    .maybeSingle()
  if (repeatError) throw repeatError
  if (repeat) return Number(repeat.id)

  const slots = await loadOpenSlots(context, input.location_id, input.date)
  if (!slots.includes(input.time)) throw partnerDbError({ message: 'PARTNER_SLOT_TAKEN' })

  const { data, error } = await admin.rpc('partner_book', {
    p_tenant_id: tenantId,
    p_booked_by: context.user.id,
    p_booked_by_name: context.fullName,
    p_request_key: input.request_key,
    p_location_id: input.location_id,
    p_service_id: input.service_id,
    p_date: input.date,
    p_time: input.time,
    p_first_name: input.first_name,
    p_last_name: input.last_name,
    p_date_of_birth: input.date_of_birth,
    p_sex: input.sex,
    p_phone: input.phone,
    p_email: input.email ?? null,
    p_reason: input.reason,
  })
  if (error) throw partnerDbError(error)
  return Number(data)
}

export const BOOKING_ROW_SELECT =
  'id, visit_date, visit_time, first_name, last_name, date_of_birth, phone, reason, status, price_cents, coverage, locations(title), services(title_en, title_es)'

export function toBookingRow({ locations, services, ...row }: Record<string, unknown>): PartnerBookingRow {
  const service = services as { title_en: string; title_es: string | null } | null
  return {
    ...row,
    visit_time: String(row.visit_time).slice(0, 5),
    location_title: (locations as { title: string } | null)?.title ?? '',
    service_title_en: service?.title_en ?? '',
    service_title_es: service?.title_es ?? null,
  } as PartnerBookingRow
}

/** The partner's own bookings, showing only what the partner typed. */
export async function loadPartnerBookings({ admin, tenantId }: Scope): Promise<PartnerBookingRow[]> {
  const since = addDaysIso(getClinicTodayDateString(), -90)
  const rows = await fetchAllPages((from, to) =>
    admin
      .from('partner_bookings')
      .select(BOOKING_ROW_SELECT)
      .eq('tenant_id', tenantId)
      .gte('visit_date', since)
      .order('visit_date', { ascending: true })
      .order('visit_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to)
  )
  return rows.map(toBookingRow)
}
