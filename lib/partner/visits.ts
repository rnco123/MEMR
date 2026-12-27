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
