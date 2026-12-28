import { PARTNER_HOME_COUNTRY, type PartnerLoginAccess } from '@/lib/partner/types'

export type PartnerDenial =
  | 'not_partner'
  | 'user_inactive'
  | 'partner_suspended'
  | 'country_blocked'
  | 'two_factor_required'

export type PartnerAccessFacts = {
  /** Null when the login is not in partner_users. */
  userActive: boolean | null
  tenantIsActivePartner: boolean
  status: 'active' | 'suspended'
  country: string | null
  approvedCountries: string[]
  /** Authenticator assurance level from the verified session token. */
  aal: string | null
}

/**
 * The whole access decision in one place. Order matters: a stranger learns nothing
 * about partners, and two-factor is asked for only when everything else passes.
 */
export function partnerDenial(facts: PartnerAccessFacts): PartnerDenial | null {
  if (facts.userActive === null) return 'not_partner'
  if (!facts.userActive) return 'user_inactive'
  if (!facts.tenantIsActivePartner || facts.status !== 'active') return 'partner_suspended'
  // An unknown country is refused rather than assumed to be fine.
  if (
    !facts.country ||
    (facts.country !== PARTNER_HOME_COUNTRY && !facts.approvedCountries.includes(facts.country))
  ) {
    return 'country_blocked'
  }
  if (facts.aal !== 'aal2') return 'two_factor_required'
  return null
}

/** Anything but an explicit 'full' gets the smaller access. */
export const loginAccess = (value: unknown): PartnerLoginAccess => (value === 'full' ? 'full' : 'history')

/** Reads the assurance level from an access token whose signature is already verified. */
export function assuranceLevel(accessToken: string | null | undefined): string | null {
  try {
    const payload = accessToken?.split('.')[1]
    if (!payload) return null
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { aal?: unknown }
    return typeof claims.aal === 'string' ? claims.aal : null
  } catch {
    return null
  }
}
