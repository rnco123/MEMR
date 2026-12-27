/** Client-safe partner types and rules. Money is always whole cents. */
export const PARTNER_STATUSES = ['active', 'suspended'] as const
export type PartnerStatus = (typeof PARTNER_STATUSES)[number]

export type PartnerSettings = {
  tenant_id: number
  status: PartnerStatus
  status_reason: string | null
  status_changed_at: string | null
  legal_name: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  billing_emails: string[]
  monthly_amount_cents: number
  low_credit_alert_cents: number
}

export type PartnerUserRow = {
  uid: string
  full_name: string
  email: string
  active: boolean
  created_at: string
  /** Countries approved on top of the US. */
  countries: { country: string; approved_at: string }[]
}

/** Partner logins may always connect from here; anywhere else needs a named approval. */
export const PARTNER_HOME_COUNTRY = 'US'

/** Settings only a super admin may change: where bills go and how much is charged. */
export const SUPER_ADMIN_PARTNER_FIELDS = [
  'billing_emails',
  'monthly_amount_cents',
  'low_credit_alert_cents',
] as const

export function defaultPartnerSettings(tenantId: number): PartnerSettings {
  return {
    tenant_id: tenantId,
    status: 'suspended',
    status_reason: null,
    status_changed_at: null,
    legal_name: null,
    contact_name: null,
    contact_email: null,
    contact_phone: null,
    billing_emails: [],
    monthly_amount_cents: 100_000,
    low_credit_alert_cents: 20_000,
  }
}

/** Why a partner cannot be switched on yet, or null when it can. */
export function partnerActivationBlocker(
  settings: Pick<PartnerSettings, 'legal_name' | 'billing_emails'>,
  allowedLocationCount: number
): 'legal_name' | 'billing_email' | 'locations' | null {
  if (!settings.legal_name?.trim()) return 'legal_name'
  if (settings.billing_emails.length === 0) return 'billing_email'
  if (allowedLocationCount === 0) return 'locations'
  return null
}

export const PARTNER_COVERAGES = ['covered', 'approval', 'patient_pays', 'urgent_care'] as const
export type PartnerCoverage = (typeof PARTNER_COVERAGES)[number]

export type PartnerPrice = {
  id: number
  service_id: number
  price_cents: number
  coverage: PartnerCoverage
  offered: boolean
  created_at: string
}

export type PartnerOptions = {
  /** False when there is no credit left. */
  can_book: boolean
  locations: { id: number; title: string; address: string | null }[]
  services: {
    id: number
    title_en: string
    title_es: string | null
    price_cents: number
    coverage: PartnerCoverage
    location_ids: number[]
  }[]
}

export type PartnerBookingStatus = 'booked' | 'arrived' | 'cancelled' | 'not_used'

export type PartnerBookingRow = {
  id: number
  visit_date: string
  visit_time: string
  first_name: string
  last_name: string
  date_of_birth: string
  phone: string
  reason: string
  status: PartnerBookingStatus
  price_cents: number
  coverage: PartnerCoverage
  location_title: string
  service_title_en: string
  service_title_es: string | null
}
