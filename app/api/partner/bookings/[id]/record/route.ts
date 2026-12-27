import { NextResponse } from 'next/server'
import { AppError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { auditPartner, requirePartner } from '@/lib/partner/auth'
import { loadPartnerVisitRecord } from '@/lib/partner/record'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const context = await requirePartner()
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid booking')
    try {
      const data = await loadPartnerVisitRecord(context, id)
      // Logged before anything is sent: a record that cannot be logged is not shown.
      await auditPartner(context, 'encounter_viewed', 'encounter', null, { booking_id: id, finished: data.finished })
      return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
    } catch (e) {
      if (e instanceof AppError && e.statusCode === 404) {
        await auditPartner(context, 'partner_access_denied', 'encounter', null, { booking_id: id, reason: 'not_their_booking' })
      }
      throw e
    }
  } catch (e) {
    return handleApiError(e)
  }
}
