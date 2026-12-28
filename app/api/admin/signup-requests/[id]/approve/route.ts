import { NextRequest, NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { logAuditEvent } from '@/lib/audit-server'
import { revalidateCache } from '@/lib/cache'
import { bridgePost } from '@/lib/bridge/sync'
import { signupRequestApproveSchema, type SignupRequestRow } from '@/lib/signup-requests/types'

export const dynamic = 'force-dynamic'

/**
 * Approve a clinic signup. The bridge creates the tenant, its first location and the
 * staff user (assigned to that location), then lets the user sign in. With
 * `tenant_type: 'partner'` it creates a partner instead: no location, and a login that
 * opens only the MCM portal's partner area.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const { id } = params
    const { tenant_type: tenantType } = signupRequestApproveSchema.parse(await req.json().catch(() => ({})))
    const partner = tenantType === 'partner'

    const result = await bridgePost<{ data: SignupRequestRow }>(
      `/clinic-signups/${encodeURIComponent(id)}/approve`,
      { reviewed_by: user.id, ...(partner ? { tenant_type: 'partner' } : {}) }
    )

    await revalidateCache('locations')
    await logAuditEvent('user_created', 'user', result.data.user_id ?? id, {
      created_by: user.id,
      source: 'clinic_signup',
      signup_request_id: id,
      role: partner ? 'partner_scheduler' : 'clinic_manager',
      email: result.data.email,
      tenant_id: result.data.tenant_id,
      location_id: result.data.location_id,
    })

    return NextResponse.json(result)
  } catch (e) {
    return handleApiError(e)
  }
}
