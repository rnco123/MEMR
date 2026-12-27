import { centsToInput, dollarsToCents } from '@/lib/partner/money'
import { partnerActivationBlocker } from '@/lib/partner/types'
import { partnerSettingsPatchSchema, partnerUserCreateSchema } from '@/lib/partner/validation'

describe('partner settings input', () => {
  it('cleans billing emails and drops repeats', () => {
    const parsed = partnerSettingsPatchSchema.parse({ billing_emails: [' Bills@Example.com', 'bills@example.com'] })
    expect(parsed.billing_emails).toEqual(['bills@example.com'])
  })
  it('turns blank text into null and rejects unknown fields and empty updates', () => {
    expect(partnerSettingsPatchSchema.parse({ legal_name: '  ', contact_email: '' })).toEqual({
      legal_name: null,
      contact_email: null,
    })
    expect(partnerSettingsPatchSchema.safeParse({ tenant_id: 1, legal_name: 'x' }).success).toBe(false)
    expect(partnerSettingsPatchSchema.safeParse({}).success).toBe(false)
  })
  it('needs a legal name, billing email and location before switching on', () => {
    expect(partnerActivationBlocker({ legal_name: null, billing_emails: ['a@b.co'] }, 1)).toBe('legal_name')
    expect(partnerActivationBlocker({ legal_name: 'X', billing_emails: [] }, 1)).toBe('billing_email')
    expect(partnerActivationBlocker({ legal_name: 'X', billing_emails: ['a@b.co'] }, 0)).toBe('locations')
    expect(partnerActivationBlocker({ legal_name: 'X', billing_emails: ['a@b.co'] }, 1)).toBeNull()
  })
})

describe('partner user input', () => {
  const base = { full_name: 'Test User', email: 'T@example.com', password: 'Long-enough-1!' }
  it('normalizes countries and leaves out the US, which is always allowed', () => {
    expect(partnerUserCreateSchema.parse({ ...base, countries: ['ar', 'AR', 'us', 'es'] }).countries).toEqual(['AR', 'ES'])
  })
  it('refuses weak passwords and an attempt to choose a tenant', () => {
    expect(partnerUserCreateSchema.safeParse({ ...base, password: 'Short1!' }).success).toBe(false)
    expect(partnerUserCreateSchema.safeParse({ ...base, tenant_id: 1 }).success).toBe(false)
  })
})

describe('dollarsToCents', () => {
  it.each([['1000', 100000], ['$1,000.50', 100050], ['0.1', 10], ['19.99', 1999], ['', null], ['-5', null], ['1.234', null], ['abc', null]])(
    '%s',
    (input, cents) => expect(dollarsToCents(input)).toBe(cents)
  )
  it('round-trips', () => expect(dollarsToCents(centsToInput(123456))).toBe(123456))
})
