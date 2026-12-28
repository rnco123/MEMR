import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { auditPartner, requirePartner } from '@/lib/partner/auth'
import { loadCreditSummary, loadStatement } from '@/lib/partner/credit'
import { withoutPatients } from '@/lib/partner/credit-rules'
import { partnerMonthSchema } from '@/lib/partner/validation'

export const dynamic = 'force-dynamic'

/** The partner's balance and one month of its statement. */
export async function GET(request: Request) {
  try {
    const context = await requirePartner({ allowHistoryOnly: true })
    const { month } = partnerMonthSchema.parse({
      month: new URL(request.url).searchParams.get('month') ?? getClinicTodayDateString().slice(0, 7),
    })
    const [credit, statement] = await Promise.all([
      loadCreditSummary(context.admin, context.tenantId),
      loadStatement(context.admin, context.tenantId, month),
    ])
    await auditPartner(context, 'page_view', 'system', null, { page: 'partner_credit', month })
    const visible = context.access === 'full' ? statement : withoutPatients(statement)
    return NextResponse.json({ data: { credit, statement: visible } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return handleApiError(e)
  }
}
