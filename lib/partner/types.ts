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

/** full: booking, visit records and history. history: the statement only. */
export const PARTNER_LOGIN_ACCESS = ['full', 'history'] as const
export type PartnerLoginAccess = (typeof PARTNER_LOGIN_ACCESS)[number]

export type PartnerUserRow = {
  uid: string
  full_name: string
  email: string
  active: boolean
  access: PartnerLoginAccess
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

/** The partner's price for one unit of a product sold at the front desk. */
export type PartnerProductPrice = Omit<PartnerPrice, 'service_id'> & { product_id: number; product_name: string }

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

export type PartnerCreditState = 'active' | 'low' | 'empty' | 'suspended'

export type PartnerCreditSummary = {
  balance_cents: number
  state: PartnerCreditState
  monthly_amount_cents: number
  last_credit: { amount_cents: number; created_at: string } | null
  /** First of the earliest month still to be paid; null once the agreement has ended. */
  next_due_on: string | null
  overdue: boolean
  terminated_at: string | null
  credit_expires_on: string | null
}

export type PartnerCreditKind = 'monthly' | 'top_up' | 'charge' | 'reversal' | 'expiry'

export type PartnerCreditLine = {
  id: number
  entry_no: number
  kind: PartnerCreditKind
  amount_cents: number
  balance_after_cents: number
  created_at: string
  created_by: string
  period: string | null
  note: string | null
  approved_by: string | null
  item_name: string | null
  booking_id: number | null
  reversed: boolean
  location_id: number | null
  location_title: string | null
  visit_date: string | null
  patient_name: string | null
}

export type PartnerStatement = {
  month: string
  opening_cents: number
  credits_cents: number
  charges_cents: number
  closing_cents: number
  lines: PartnerCreditLine[]
}

export type PartnerVisitRecord = {
  booking: PartnerBookingRow
  /** Clinical details are sent only once the clinic has finished the visit. */
  finished: boolean
  note: { subjective: string | null; objective: string | null; assessment: string | null; plan: string | null } | null
  diagnoses: { code: string | null; name: string }[]
  prescriptions: { name: string; dosage: string | null; instructions: string | null }[]
  labs: { name: string; qty: number }[]
  bill: { item_name: string; amount_cents: number; approved_by: string | null }[]
}

export type PartnerDecision = 'approved' | 'patient_pays' | 'urgent_care'

export type PartnerStaffItem = {
  key: string
  name: string
  decision: { decision: PartnerDecision; approved_by: string | null; recorded_by: string | null } | null
}

export type PartnerStaffVisit = {
  booking: {
    id: number
    partner_name: string
    member_name: string
    member_date_of_birth: string
    reason: string
    status: PartnerBookingStatus
    coverage: PartnerCoverage
    service_id: number
    service_title_en: string
    service_title_es: string | null
    linked_by_staff: boolean
  } | null
  /** Things ordered at the visit beyond the booked service. */
  items: PartnerStaffItem[]
  /** Bookings this visit could be linked to: same clinic, same day, nobody arrived yet. */
  candidates: { booking_id: number; partner_name: string; member_name: string; date_of_birth: string; time: string; suggested: boolean }[]
  history: { event: string; actor_name: string | null; reason: string | null; created_at: string }[]
  can_mark_urgent: boolean
}
