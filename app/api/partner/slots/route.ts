import { NextResponse } from 'next/server'
import { handleApiError, ValidationError } from '@/lib/api-error-handler'
import { isIsoDate } from '@/lib/locations/special-hours'
import { requirePartner } from '@/lib/partner/auth'
import { loadOpenSlots } from '@/lib/partner/bookings'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  try {
    const context = await requirePartner()
    const params = new URL(request.url).searchParams
    const locationId = Number(params.get('location_id'))
    const date = params.get('date')
    if (!Number.isInteger(locationId) || locationId <= 0 || !isIsoDate(date)) {
      throw new ValidationError('Choose a clinic and a date')
    }
    return NextResponse.json(
      { data: await loadOpenSlots(context, locationId, date) },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (e) {
    return handleApiError(e)
  }
}
