import { NextResponse } from 'next/server'
import { AuthenticationError, AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { auditPhi } from '@/lib/audit-phi'
import { fetchProfileFields, fetchUserRole } from '@/lib/fetch-user-role'
import { getLocationScopeForUser, resolveClinicalApiRole } from '@/lib/locations/scope'
import { applyStaffPartnerAction, loadStaffPartnerVisit } from '@/lib/partner/staff-visit'
import { partnerStaffActionSchema } from '@/lib/partner/validation'
import { isPhysicianRole } from '@/lib/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

type RouteContext = { params: { id: string } }

async function staffAccess({ params }: RouteContext) {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) throw new AuthenticationError()
  const profile = await fetchUserRole(supabase, data.user.id)
  const role = resolveClinicalApiRole(profile?.role)
  if (!role) throw new AuthorizationError()
  const appointmentId = Number(params.id)
  if (!Number.isInteger(appointmentId) || appointmentId <= 0) throw new ValidationError('Invalid appointment id')
  const admin = createAdminClient()
  const scope = await getLocationScopeForUser(admin, data.user.id, role)
  return { user: data.user, role: profile?.role ?? role, admin, scope, appointmentId }
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const { admin, scope, appointmentId, role } = await staffAccess(context)
    const data = await loadStaffPartnerVisit(admin, scope, appointmentId, { isPhysician: isPhysicianRole(role) })
    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return handleApiError(e)
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { user, admin, scope, appointmentId, role } = await staffAccess(context)
    const parsed = partnerStaffActionSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const profile = await fetchProfileFields(admin, user.id, 'full_name')
    const isPhysician = isPhysicianRole(role)
    const actor = { id: user.id, name: String(profile?.full_name ?? '').trim() || user.email || user.id, isPhysician }
    const { booking_id: bookingId } = await applyStaffPartnerAction(admin, scope, appointmentId, actor, parsed.data)
    auditPhi({
      user,
      role,
      action: 'appointment_updated',
      resourceType: 'appointment',
      resourceId: appointmentId,
      metadata: { scope: 'partner_visit', booking_id: bookingId, ...parsed.data },
      request,
    })
    return NextResponse.json({ data: await loadStaffPartnerVisit(admin, scope, appointmentId, { isPhysician }) })
  } catch (e) {
    return handleApiError(e)
  }
}
