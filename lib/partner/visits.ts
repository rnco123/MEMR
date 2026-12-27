import type { SupabaseClient } from '@supabase/supabase-js'
import type { PartnerBookingStatus } from '@/lib/partner/types'
import { fetchInChunks } from '@/lib/supabase/fetch-pages'

/** appointments.booked_via for visits a partner booked. */
export const PARTNER_BOOKED_VIA = 'partner'

export type PartnerVisit = {
  partner_name: string
  reason: string
  /** The clinic the partner booked, which can differ from the patient's home clinic. */
  location_id: number
  status: PartnerBookingStatus
}

/** Partner details by appointment id. Makes no query when no visit came from a partner. */
export async function loadPartnerVisits(
  admin: SupabaseClient,
  appointments: { id: number; booked_via?: string | null }[]
): Promise<Map<number, PartnerVisit>> {
  const ids = appointments.filter((a) => a.booked_via === PARTNER_BOOKED_VIA).map((a) => a.id)
  if (ids.length === 0) return new Map()
  const rows = await fetchInChunks(ids, (chunk, from, to) =>
    admin
      .from('partner_bookings')
      .select('appointment_id, location_id, reason, status, tenants(name)')
      .in('appointment_id', chunk)
      .order('id', { ascending: true })
      .range(from, to)
  )
  return new Map(
    rows.map((row) => [
      Number(row.appointment_id),
      {
        partner_name: (row.tenants as unknown as { name: string } | null)?.name ?? '',
        reason: row.reason as string,
        location_id: Number(row.location_id),
        status: row.status as PartnerBookingStatus,
      },
    ])
  )
}

/**
 * Ordinary visits that may belong to a partner booking: the QR form was close to one but
 * not certain, so staff decide. Partner name by appointment id, for the last two days.
 */
export async function loadPossiblePartnerVisits(admin: SupabaseClient): Promise<Map<number, string>> {
  const { data, error } = await admin
    .from('partner_booking_events')
    .select('details, partner_bookings!inner(status, tenants(name))')
    .eq('event', 'possible_match')
    .eq('partner_bookings.status', 'booked')
    .gte('created_at', new Date(Date.now() - 2 * 86_400_000).toISOString())
    .limit(500)
  if (error) throw error
  return new Map(
    (data ?? []).map((row) => [
      Number((row.details as { appointment_id?: number } | null)?.appointment_id),
      (row.partner_bookings as unknown as { tenants: { name: string } | null }).tenants?.name ?? '',
    ])
  )
}
