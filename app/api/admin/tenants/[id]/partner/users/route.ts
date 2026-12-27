import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { AppError, ConflictError, handleApiError, NotFoundError } from '@/lib/api-error-handler'
import { logAuditEvent } from '@/lib/audit-server'
import { PARTNER_AUTH_METADATA } from '@/lib/partner/marker'
import { loadPartnerUsers, parseTenantId, requirePartnerTenant, savePartnerUserCountries } from '@/lib/partner/store'
import { partnerUserCreateSchema, partnerUserPatchSchema } from '@/lib/partner/validation'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const BANNED = '876000h'

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const parsed = partnerUserCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const { full_name: fullName, email, password, countries = [] } = parsed.data

    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)

    // Staff lookups can fall back to the email address, so a partner login must never
    // share one with a staff profile.
    const pattern = email.replace(/[\\%_]/g, (char) => `\\${char}`)
    const { data: staff, error: staffError } = await admin
      .from('profiles')
      .select('uid')
      .ilike('email', pattern)
      .limit(1)
    if (staffError) throw staffError
    if ((staff ?? []).length > 0) throw new ConflictError('This email already belongs to a staff account')

    const { data: created, error: authError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
      app_metadata: PARTNER_AUTH_METADATA,
    })
    if (authError) throw new AppError(authError.message, 400, 'USER_CREATE_FAILED')
    const uid = created.user.id

    try {
      const { error } = await admin
        .from('partner_users')
        .insert({ uid, tenant_id: tenantId, full_name: fullName, email, created_by: actor.id })
      if (error) throw error
      await savePartnerUserCountries(admin, uid, countries, actor.id)
    } catch (e) {
      // Never leave a login behind that the database does not know is a partner's.
      const { error: cleanupError } = await admin.auth.admin.deleteUser(uid)
      if (cleanupError) console.error('[partner/users] cleanup failed:', cleanupError.message)
      throw e
    }

    await logAuditEvent(
      'user_created',
      'user',
      uid,
      { created_by: actor.id, role: 'partner_scheduler', email, countries },
      tenantId
    )
    return NextResponse.json({ data: await loadPartnerUsers(admin, tenantId) }, { status: 201 })
  } catch (e) {
    return handleApiError(e)
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const actor = await requireAdminUser()
    const tenantId = parseTenantId(params.id)
    const parsed = partnerUserPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw parsed.error
    const { uid, full_name: fullName, active, password, countries, reset_two_factor: resetTwoFactor } = parsed.data

    const admin = createAdminClient()
    await requirePartnerTenant(admin, tenantId)
    const { data: target, error: targetError } = await admin
      .from('partner_users')
      .select('uid')
      .eq('uid', uid)
      .eq('tenant_id', tenantId)
      .maybeSingle()
    if (targetError) throw targetError
    if (!target) throw new NotFoundError('Partner user not found')

    if (fullName !== undefined || active !== undefined) {
      const { error } = await admin
        .from('partner_users')
        .update({
          ...(fullName === undefined ? {} : { full_name: fullName }),
          ...(active === undefined ? {} : { active }),
          updated_at: new Date().toISOString(),
        })
        .eq('uid', uid)
        .eq('tenant_id', tenantId)
      if (error) throw error
    }

    const authChange = {
      ...(active === undefined ? {} : { ban_duration: active ? 'none' : BANNED }),
      ...(password === undefined ? {} : { password }),
    }
    if (Object.keys(authChange).length > 0) {
      const { error } = await admin.auth.admin.updateUserById(uid, authChange)
      if (error) throw new AppError(error.message, 400, 'USER_UPDATE_FAILED')
    }

    if (resetTwoFactor) {
      const { data: factors, error } = await admin.auth.admin.mfa.listFactors({ userId: uid })
      if (error) throw error
      for (const factor of factors.factors) {
        const { error: removeError } = await admin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: uid })
        if (removeError) throw removeError
      }
    }

    if (countries !== undefined) await savePartnerUserCountries(admin, uid, countries, actor.id)

    await logAuditEvent(
      'user_updated',
      'user',
      uid,
      {
        updated_by: actor.id,
        role: 'partner_scheduler',
        fields: Object.keys(parsed.data).filter((key) => key !== 'uid' && key !== 'password'),
        password_reset: password !== undefined,
        ...(active === undefined ? {} : { active }),
        ...(countries === undefined ? {} : { countries }),
      },
      tenantId
    )
    return NextResponse.json({ data: await loadPartnerUsers(admin, tenantId) })
  } catch (e) {
    return handleApiError(e)
  }
}
