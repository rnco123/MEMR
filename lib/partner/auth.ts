import 'server-only'
import type { User } from '@supabase/supabase-js'
import { headers as requestHeaders } from 'next/headers'
import { AppError, AuthenticationError } from '@/lib/api-error-handler'
import type { AuditAction, ResourceType } from '@/lib/audit'
import { assuranceLevel, loginAccess, partnerDenial, type PartnerDenial } from '@/lib/partner/access'
import { clientIp, countryForRequest } from '@/lib/partner/country'
import { createAdminClient } from '@/lib/supabase/admin'
import { isPartnerAuthUser } from '@/lib/partner/marker'
import type { PartnerLoginAccess } from '@/lib/partner/types'
import { createSessionClient } from '@/lib/supabase/server'

export type PartnerContext = {
  user: User
  admin: ReturnType<typeof createAdminClient>
  /** Always from the database, never from the request. */
  tenantId: number
  tenantName: string
  tenantCode: string
  fullName: string
  access: PartnerLoginAccess
  country: string | null
}

export type PartnerAccess =
  | { state: 'signed_out' }
  | { state: 'denied'; reason: PartnerDenial; context: PartnerContext | null }
  | { state: 'ok'; context: PartnerContext }

type PartnerUserJoin = {
  tenant_id: number
  full_name: string
  active: boolean
  access: string
  tenants: { name: string; tenant_code: string; tenant_type: string; is_active: boolean } | null
  partner_user_countries: { country: string; allowed: boolean }[] | null
}

/** Read fresh on every request, so suspending a partner or a user works immediately. */
export async function getPartnerAccess(): Promise<PartnerAccess> {
  const supabase = await createSessionClient()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return { state: 'signed_out' }
  const user = data.user
  // getUser() has just verified this same token with the auth server.
  const { data: sessionData } = await supabase.auth.getSession()

  const admin = createAdminClient()
  const { data: row, error: rowError } = await admin
    .from('partner_users')
    .select(
      'tenant_id, full_name, active, access, tenants(name, tenant_code, tenant_type, is_active), partner_user_countries(country, allowed)'
    )
    .eq('uid', user.id)
    .maybeSingle()
  if (rowError) throw rowError
  const partnerUser = row as unknown as PartnerUserJoin | null
  // Both must agree: without the marker, staff routes would not refuse this login.
  if (!partnerUser || !isPartnerAuthUser(user)) return { state: 'denied', reason: 'not_partner', context: null }

  const [{ data: settings, error: settingsError }, country] = await Promise.all([
    admin.from('partner_settings').select('status').eq('tenant_id', partnerUser.tenant_id).maybeSingle(),
    countryForRequest(await requestHeaders()),
  ])
  if (settingsError) throw settingsError

  const tenant = partnerUser.tenants
  const context: PartnerContext = {
    user,
    admin,
    tenantId: partnerUser.tenant_id,
    tenantName: tenant?.name ?? '',
    tenantCode: tenant?.tenant_code ?? '',
    fullName: partnerUser.full_name,
    access: loginAccess(partnerUser.access),
    country,
  }
  const reason = partnerDenial({
    userActive: partnerUser.active,
    tenantIsActivePartner: tenant?.tenant_type === 'partner' && tenant.is_active === true,
    status: settings?.status === 'active' ? 'active' : 'suspended',
    country,
    approvedCountries: (partnerUser.partner_user_countries ?? []).filter((c) => c.allowed).map((c) => c.country),
    aal: assuranceLevel(sessionData.session?.access_token),
  })
  return reason ? { state: 'denied', reason, context } : { state: 'ok', context }
}

const DENIAL_MESSAGES: Record<PartnerDenial, string> = {
  not_partner: 'Forbidden',
  user_inactive: 'This login has been switched off',
  partner_suspended: 'Partner access is suspended',
  country_blocked: 'Sign-in is not allowed from this country',
  two_factor_required: 'Two-factor verification is required',
}

/**
 * Guard for every /api/partner route. A "sales history only" login is refused unless the
 * route names it, so a new route is closed to it by default.
 */
export async function requirePartner(
  options: { allowBeforeTwoFactor?: boolean; allowHistoryOnly?: boolean } = {}
): Promise<PartnerContext> {
  const access = await getPartnerAccess()
  if (access.state === 'signed_out') throw new AuthenticationError()
  if (access.state === 'ok') {
    if (access.context.access === 'full' || options.allowHistoryOnly) return access.context
    await auditPartner(access.context, 'partner_access_denied', 'system', null, { reason: 'history_only' })
    throw new AppError('This login can only see the sales history', 403, 'PARTNER_HISTORY_ONLY')
  }
  if (options.allowBeforeTwoFactor && access.reason === 'two_factor_required' && access.context) {
    return access.context
  }
  if (access.context && access.reason !== 'two_factor_required') {
    await auditPartner(access.context, 'partner_access_denied', 'system', null, { reason: access.reason })
  }
  throw new AppError(DENIAL_MESSAGES[access.reason], 403, `PARTNER_${access.reason.toUpperCase()}`)
}

/**
 * Records what a partner login did. Uses the service role because partner logins have
 * no database access. A record that cannot be written fails the request: partner access
 * to patient data must never go unlogged.
 */
export async function auditPartner(
  context: PartnerContext,
  action: AuditAction,
  resourceType: ResourceType,
  resourceId: string | number | null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  const headers = await requestHeaders()
  const { error } = await context.admin.from('audit_logs').insert({
    user_id: context.user.id,
    user_name: context.fullName,
    user_email: context.user.email ?? null,
    user_role: 'partner_scheduler',
    action,
    resource_type: resourceType,
    resource_id: resourceId === null ? null : String(resourceId),
    ip_address: clientIp(headers),
    user_agent: headers.get('user-agent') || 'unknown',
    metadata: { ...metadata, country: context.country },
    tenant_id: context.tenantId,
  })
  if (error) throw error
}
