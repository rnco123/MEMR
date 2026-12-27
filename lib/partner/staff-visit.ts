import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { AuthorizationError, NotFoundError, ValidationError } from '@/lib/api-error-handler'
import { isAllowedByLocationScope, resolveEffectiveLocationId, type LocationScope } from '@/lib/locations/scope'
import { partnerDbError } from '@/lib/partner/bookings'
import type { PartnerCoverage, PartnerDecision, PartnerStaffItem, PartnerStaffVisit } from '@/lib/partner/types'
import type { PartnerStaffAction } from '@/lib/partner/validation'

type Actor = { id: string; name: string; isPhysician: boolean }
type Titled = { title_en: string; title_es: string | null } | null

const BOOKING_SELECT =
  'id, location_id, service_id, first_name, last_name, date_of_birth, reason, status, coverage, visit_time, tenants(name), services(title_en, title_es)'

const HISTORY_EVENTS = ['form_attached', 'arrived', 'linked', 'unlinked', 'moved_to_clinic', 'move_undone']

async function loadVisit(admin: SupabaseClient, scope: LocationScope, appointmentId: number) {
  const [appointment, booking] = await Promise.all([
    admin
      .from('appointments')
      .select('id, location_id, appointment_date, status, patients:patient_id(location_id)')
      .eq('id', appointmentId)
      .maybeSingle(),
    admin.from('partner_bookings').select(BOOKING_SELECT).eq('appointment_id', appointmentId).maybeSingle(),
  ])
  if (appointment.error) throw appointment.error
  if (booking.error) throw booking.error
  if (!appointment.data) throw new NotFoundError('Appointment not found')
  const patient = appointment.data.patients as unknown as { location_id: number | null } | null
  // Same rule as the board: a partner visit belongs to the clinic the partner booked.
  const locationId =
    booking.data?.location_id ?? resolveEffectiveLocationId(patient?.location_id, appointment.data.location_id)
  if (!isAllowedByLocationScope(scope, locationId)) throw new AuthorizationError()
  return { appointment: appointment.data, booking: booking.data }
}

/** Partner side of a visit for clinic staff. Empty for an ordinary visit nobody could link. */
export async function loadStaffPartnerVisit(
  admin: SupabaseClient,
  scope: LocationScope,
  appointmentId: number,
  actor: Pick<Actor, 'isPhysician'>
): Promise<PartnerStaffVisit> {
  const { appointment, booking } = await loadVisit(admin, scope, appointmentId)
  const result: PartnerStaffVisit = {
    booking: null,
    items: [],
    candidates: [],
    history: [],
    can_mark_urgent: actor.isPhysician,
  }

  if (!booking) {
    if (appointment.status === 'cancelled') return result
    const { data, error } = await admin
      .from('partner_bookings')
      .select(`${BOOKING_SELECT}, appointments!inner(appointment_date), partner_booking_events(event, details)`)
      .eq('location_id', appointment.location_id)
      .eq('status', 'booked')
      .eq('appointments.appointment_date', appointment.appointment_date)
      .eq('partner_booking_events.event', 'possible_match')
      .order('visit_time')
      .limit(50)
    if (error) throw error
    result.candidates = (data ?? [])
      .map((row) => ({
        booking_id: Number(row.id),
        partner_name: (row.tenants as unknown as { name: string } | null)?.name ?? '',
        member_name: `${row.first_name} ${row.last_name}`,
        date_of_birth: row.date_of_birth as string,
        time: String(row.visit_time).slice(0, 5),
        suggested: ((row.partner_booking_events ?? []) as { details: { appointment_id?: number } | null }[]).some(
          (event) => Number(event.details?.appointment_id) === appointmentId
        ),
      }))
      .sort((a, b) => Number(b.suggested) - Number(a.suggested))
    return result
  }

  const [events, encounter] = await Promise.all([
    admin
      .from('partner_booking_events')
      .select('event, actor_name, reason, details, created_at')
      .eq('booking_id', booking.id)
      .order('id', { ascending: false })
      .limit(500),
    admin.from('encounters').select('id').eq('appointment_id', appointmentId).order('id').limit(1).maybeSingle(),
  ])
  if (events.error) throw events.error
  if (encounter.error) throw encounter.error

  const items = new Map<string, PartnerStaffItem>()
  if (encounter.data) {
    const [labs, medications] = await Promise.all([
      admin.from('lab_orders').select('lab_product_id, product:lab_product_id(product)').eq('encounter_id', encounter.data.id),
      admin
        .from('medication_orders')
        .select('medication_product_id, product:medication_product_id(product)')
        .eq('encounter_id', encounter.data.id),
    ])
    if (labs.error) throw labs.error
    if (medications.error) throw medications.error
    const add = (key: string, product: unknown) =>
      items.set(key, { key, name: (product as { product: string | null } | null)?.product ?? key, decision: null })
    for (const row of labs.data ?? []) add(`lab:${row.lab_product_id}`, row.product)
    for (const row of medications.data ?? []) add(`medication:${row.medication_product_id}`, row.product)
  }
  // Newest first, so the first decision seen for an item is the one in force.
  for (const event of events.data ?? []) {
    if (event.event !== 'item_decision') continue
    const details = event.details as { item_key: string; item_name: string; decision: PartnerDecision; approved_by: string | null }
    const item = items.get(details.item_key) ?? { key: details.item_key, name: details.item_name, decision: null }
    item.decision ??= { decision: details.decision, approved_by: details.approved_by, recorded_by: event.actor_name }
    items.set(item.key, item)
  }

  const service = booking.services as unknown as Titled
  const lastLink = (events.data ?? []).find((event) => event.event === 'linked' || event.event === 'unlinked')
  result.booking = {
    id: Number(booking.id),
    partner_name: (booking.tenants as unknown as { name: string } | null)?.name ?? '',
    member_name: `${booking.first_name} ${booking.last_name}`,
    member_date_of_birth: booking.date_of_birth,
    reason: booking.reason,
    status: booking.status,
    coverage: booking.coverage as PartnerCoverage,
    service_id: Number(booking.service_id),
    service_title_en: service?.title_en ?? '',
    service_title_es: service?.title_es ?? null,
    linked_by_staff: lastLink?.event === 'linked',
  }
  result.items = [...items.values()]
  result.history = (events.data ?? [])
    .filter((event) => HISTORY_EVENTS.includes(event.event))
    .map(({ event, actor_name, reason, created_at }) => ({ event, actor_name, reason, created_at }))
  return result
}

export async function applyStaffPartnerAction(
  admin: SupabaseClient,
  scope: LocationScope,
  appointmentId: number,
  actor: Actor,
  input: PartnerStaffAction
): Promise<{ booking_id: number }> {
  const { booking } = await loadVisit(admin, scope, appointmentId)
  const who = { p_actor_id: actor.id, p_actor_name: actor.name }

  if (input.action === 'link') {
    const { error } = await admin.rpc('partner_link_visit', {
      p_booking_id: input.booking_id,
      p_appointment_id: appointmentId,
      p_reason: input.reason,
      ...who,
    })
    if (error) throw partnerDbError(error)
    return { booking_id: input.booking_id }
  }

  if (!booking) throw new NotFoundError('This is not a partner visit')
  const bookingId = Number(booking.id)

  if (input.action === 'decide') {
    if (!['booked', 'arrived'].includes(booking.status)) throw partnerDbError({ message: 'PARTNER_BOOKING_CLOSED' })
    if (input.decision === 'urgent_care' && !actor.isPhysician) {
      throw new AuthorizationError('Only a doctor can mark urgent care')
    }
    if (input.decision === 'approved' && !input.approved_by) {
      throw new ValidationError('Write who at the partner approved it')
    }
    const { error } = await admin.from('partner_booking_events').insert({
      booking_id: bookingId,
      event: 'item_decision',
      actor_id: actor.id,
      actor_name: actor.name,
      details: {
        item_key: input.item_key,
        item_name: input.item_name,
        decision: input.decision,
        approved_by: input.decision === 'approved' ? input.approved_by : null,
      },
    })
    if (error) throw error
    return { booking_id: bookingId }
  }

  const fn = { move_to_clinic: 'partner_move_to_clinic', undo_move: 'partner_undo_move', unlink: 'partner_unlink_visit' }[input.action]
  const { error } = await admin.rpc(fn, { p_booking_id: bookingId, p_reason: input.reason, ...who })
  if (error) throw partnerDbError(error)
  return { booking_id: bookingId }
}
