import { NextResponse } from 'next/server'
import { handleApiError, ValidationError } from '@/lib/api-error-handler'
import { auditPartner, requirePartner } from '@/lib/partner/auth'
import { partnerDbError } from '@/lib/partner/bookings'
import { partnerCancelSchema } from '@/lib/partner/validation'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const context = await requirePartner()
    const id = Number(params.id)
    if (!Number.isInteger(id) || id <= 0) throw new ValidationError('Invalid booking')
    const parsed = partnerCancelSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const { error } = await context.admin.rpc('partner_cancel_booking', {
      p_tenant_id: context.tenantId,
      p_booking_id: id,
      p_actor_id: context.user.id,
      p_actor_name: context.fullName,
      p_reason: parsed.data.reason,
    })
    if (error) throw partnerDbError(error)
    await auditPartner(context, 'appointment_cancelled', 'appointment', null, {
      booking_id: id,
      reason: parsed.data.reason,
    })
    return NextResponse.json({ success: true })
  } catch (e) {
    return handleApiError(e)
  }
}
