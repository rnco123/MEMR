import { z } from 'zod'
import { PARTNER_STATUSES } from '@/lib/partner/types'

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
