import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AuthorizationError, handleApiError, ValidationError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import {
  loadAllowedLocationIds,
  loadClinicLocationGroups,
  loadPartnerSettings,
  loadPartnerUsers,
  parseTenantId,
  requirePartnerTenant,
  saveAllowedLocations,
} from '@/lib/partner/store'
import { partnerActivationBlocker, SUPER_ADMIN_PARTNER_FIELDS } from '@/lib/partner/types'
import { partnerSettingsPatchSchema } from '@/lib/partner/validation'
import { isSuperAdmin } from '@/lib/super-admin'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const ACTIVATION_MESSAGES = {
  legal_name: 'Add the partner legal name before switching it on',
  billing_email: 'Add at least one billing email before switching it on',
  locations: 'Allow at least one location before switching it on',
} as const

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const admin = createAdminClient()
    const tenant = await requirePartnerTenant(admin, tenantId)
    const [settings, locationIds, users, clinics] = await Promise.all([
      loadPartnerSettings(admin, tenantId),
      loadAllowedLocationIds(admin, tenantId),
      loadPartnerUsers(admin, tenantId),
      loadClinicLocationGroups(admin),
    ])
    return NextResponse.json({
      data: { tenant, settings, location_ids: locationIds, users, clinics, can_edit_billing: isSuperAdmin(user) },
    })
  } catch (e) {
    return handleApiError(e)
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const parsed = partnerSettingsPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const { location_ids: locationIds, status_reason: reason, ...patch } = parsed.data

    const superAdmin = isSuperAdmin(user)
    if (!superAdmin && SUPER_ADMIN_PARTNER_FIELDS.some((field) => patch[field] !== undefined)) {
      throw new AuthorizationError('Only a super admin can change billing emails and amounts')
    }

    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const current = await loadPartnerSettings(admin, tenantId)

    const statusChanging = patch.status !== undefined && patch.status !== current.status
    if (statusChanging && patch.status === 'active' && !superAdmin) {
      // Any admin may suspend in an emergency; switching access on is a super admin decision.
      throw new AuthorizationError('Only a super admin can switch a partner on')
    }
    if (statusChanging && patch.status === 'suspended' && !reason) {
      throw new ValidationError('A reason is required to suspend a partner')
    }

    const nextActive = (patch.status ?? current.status) === 'active'
    if (nextActive) {
      const count = locationIds?.length ?? (await loadAllowedLocationIds(admin, tenantId)).length
      const blocker = partnerActivationBlocker({ ...current, ...patch } as typeof current, count)
      if (blocker) throw new ValidationError(ACTIVATION_MESSAGES[blocker])
    }

    const locations =
      locationIds === undefined ? null : await saveAllowedLocations(admin, tenantId, locationIds, user.id)

    const now = new Date().toISOString()
    const { error } = await admin.from('partner_settings').upsert(
      {
        tenant_id: tenantId,
        ...patch,
        ...(statusChanging
          ? {
              status_reason: reason ?? null,
              status_changed_at: now,
              status_changed_by: user.id,
              // Switching a partner back on renews an agreement that had ended.
              ...(patch.status === 'active' ? { terminated_at: null, credit_expires_on: null } : {}),
            }
          : {}),
        updated_at: now,
        updated_by: user.id,
      },
      { onConflict: 'tenant_id' }
    )
    if (error) throw error

    await logAuditEvent(
      'settings_changed',
      'system',
      tenantId,
      {
        action: 'partner_settings_updated',
        fields: Object.keys(parsed.data),
        ...(statusChanging ? { status: patch.status, reason: reason ?? null } : {}),
        ...(patch.billing_emails ? { billing_emails: patch.billing_emails } : {}),
        ...(locations ? { locations_added: locations.added, locations_removed: locations.removed } : {}),
      },
      tenantId
    )

    const [settings, allowed] = await Promise.all([
      loadPartnerSettings(admin, tenantId),
      loadAllowedLocationIds(admin, tenantId),
    ])
    return NextResponse.json({ data: { settings, location_ids: allowed } })
  } catch (e) {
    return handleApiError(e)
  }
}
