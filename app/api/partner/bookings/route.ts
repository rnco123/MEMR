import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { auditPartner, requirePartner } from '@/lib/partner/auth'
import { createPartnerBooking, loadPartnerBookings } from '@/lib/partner/bookings'
import { partnerBookingSchema } from '@/lib/partner/validation'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const context = await requirePartner()
    const data = await loadPartnerBookings(context)
    await auditPartner(context, 'page_view', 'appointment', null, { page: 'partner_bookings', count: data.length })
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return handleApiError(e)
  }
}

export async function POST(request: Request) {
  try {
    const context = await requirePartner()
    const parsed = partnerBookingSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const id = await createPartnerBooking(context, parsed.data)
    await auditPartner(context, 'appointment_created', 'appointment', null, {
      booking_id: id,
      location_id: parsed.data.location_id,
      service_id: parsed.data.service_id,
      date: parsed.data.date,
      time: parsed.data.time,
    })
    return NextResponse.json({ data: { id } }, { status: 201 })
  } catch (e) {
    return handleApiError(e)
  }
}
