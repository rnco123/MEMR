import { z } from 'zod'
import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'
import { isIsoDate } from '@/lib/locations/special-hours'
import { MIN_TOP_UP_CENTS } from '@/lib/partner/credit-rules'
import { PARTNER_COVERAGES, PARTNER_STATUSES } from '@/lib/partner/types'

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null)
    .optional()

const email = z.string().trim().toLowerCase().email().max(254)
const cents = z.number().int().min(0).max(100_000_000)

export const partnerSettingsPatchSchema = z
  .object({
    status: z.enum(PARTNER_STATUSES).optional(),
    status_reason: optionalText(500),
    legal_name: optionalText(200),
    contact_name: optionalText(200),
    contact_email: z
      .union([z.literal(''), email])
      .nullable()
      .transform((value) => value || null)
      .optional(),
    contact_phone: optionalText(40),
    billing_emails: z
      .array(email)
      .max(10)
      .transform((list) => [...new Set(list)])
      .optional(),
    monthly_amount_cents: cents.optional(),
    low_credit_alert_cents: cents.optional(),
    location_ids: z
      .array(z.number().int().positive())
      .max(500)
      .transform((ids) => [...new Set(ids)])
      .optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field to update is required',
  })

export type PartnerSettingsPatch = z.infer<typeof partnerSettingsPatchSchema>

const password = z
  .string()
  .min(12, 'Must be at least 12 characters')
  .max(128)
  .regex(/[A-Z]/, 'Must have uppercase')
  .regex(/[a-z]/, 'Must have lowercase')
  .regex(/[0-9]/, 'Must have number')
  .regex(/[^A-Za-z0-9]/, 'Must have special char')

const countries = z
  .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use two-letter country codes'))
  .max(20)
  .transform((list) => [...new Set(list)].filter((code) => code !== 'US'))

export const partnerUserCreateSchema = z
  .object({ full_name: z.string().trim().min(2).max(100), email, password, countries: countries.optional() })
  .strict()

export const partnerUserPatchSchema = z
  .object({
    uid: z.string().uuid(),
    full_name: z.string().trim().min(2).max(100).optional(),
    active: z.boolean().optional(),
    password: password.optional(),
    countries: countries.optional(),
    /** Lost phone: removes the authenticator so the user enrols again at next sign-in. */
    reset_two_factor: z.literal(true).optional(),
  })
  .strict()
  .refine((value) => Object.entries(value).some(([key, v]) => key !== 'uid' && v !== undefined), {
    message: 'At least one field to update is required',
  })

export const partnerPricesSchema = z
  .object({
    prices: z
      .array(
        z
          .object({
            service_id: z.number().int().positive(),
            price_cents: cents,
            coverage: z.enum(PARTNER_COVERAGES),
            offered: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(200)
      .refine((rows) => new Set(rows.map((row) => row.service_id)).size === rows.length, {
        message: 'Each service can appear only once',
      }),
  })
  .strict()

export const partnerProductPricesSchema = z
  .object({
    prices: z
      .array(
        z
          .object({
            product_id: z.number().int().positive(),
            price_cents: cents,
            coverage: z.enum(PARTNER_COVERAGES),
            offered: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(500)
      .refine((rows) => new Set(rows.map((row) => row.product_id)).size === rows.length, {
        message: 'Each product can appear only once',
      }),
  })
  .strict()

const isoDate = z.string().refine(isIsoDate, 'Enter a valid date')
const personName = z.string().trim().min(1, 'Required').max(100)

export const partnerBookingSchema = z
  .object({
    /** Made once per form, so pressing Book twice cannot book twice. */
    request_key: z.string().uuid(),
    location_id: z.number().int().positive(),
    service_id: z.number().int().positive(),
    date: isoDate,
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time'),
    first_name: personName,
    last_name: personName,
    date_of_birth: isoDate.refine(
      (value) => value >= '1900-01-01' && value <= getClinicTodayDateString(),
      'Enter a valid date of birth'
    ),
    sex: z.enum(['female', 'male', 'other']),
    phone: z
      .string()
      .transform((value) => value.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''))
      .refine((digits) => /^[2-9]\d{9}$/.test(digits), 'Enter a 10-digit US phone number')
      .transform((digits) => `+1${digits}`),
    email: z
      .union([z.literal(''), email])
      .nullable()
      .transform((value) => value || null)
      .optional(),
    reason: z.string().trim().min(3, 'Say why the member is coming').max(500),
  })
  .strict()

export type PartnerBookingInput = z.infer<typeof partnerBookingSchema>

export const partnerCancelSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).strict()

const reason = z.string().trim().min(3, 'Give a reason').max(500)
const actualMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12')

export const partnerCreditSchema = z.discriminatedUnion('kind', [
  // The amount of a monthly payment comes from the partner's settings, never the request.
  z.object({ kind: z.literal('monthly'), request_key: z.string().uuid(), month: actualMonth, note: optionalText(500) }).strict(),
  z
    .object({
      kind: z.literal('top_up'),
      request_key: z.string().uuid(),
      amount_cents: cents.min(MIN_TOP_UP_CENTS, 'The smallest amount that can be added is $1,000'),
      note: optionalText(500),
    })
    .strict(),
])

export const partnerReasonSchema = z.object({ reason }).strict()
export const partnerReverseSchema = z.object({ entry_id: z.number().int().positive(), reason }).strict()
export const partnerMonthSchema = z.object({ month: actualMonth }).strict()

export const partnerLedgerQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    location: z.coerce.number().int().positive().optional(),
    patient: z.string().trim().max(100).optional(),
  })
  .strict()

export const PARTNER_DECISIONS = ['approved', 'patient_pays', 'urgent_care'] as const

export const partnerStaffActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('decide'),
      item_key: z.string().trim().min(1).max(200),
      item_name: z.string().trim().min(1).max(200),
      decision: z.enum(PARTNER_DECISIONS),
      approved_by: optionalText(200),
    })
    .strict(),
  z.object({ action: z.literal('move_to_clinic'), reason }).strict(),
  z.object({ action: z.literal('undo_move'), reason }).strict(),
  z.object({ action: z.literal('unlink'), reason }).strict(),
  z.object({ action: z.literal('link'), booking_id: z.number().int().positive(), reason }).strict(),
])

export type PartnerStaffAction = z.infer<typeof partnerStaffActionSchema>
