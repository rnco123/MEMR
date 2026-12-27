import { assuranceLevel, partnerDenial, type PartnerAccessFacts } from '@/lib/partner/access'

const ok: PartnerAccessFacts = {
  userActive: true,
  tenantIsActivePartner: true,
  status: 'active',
  country: 'US',
  approvedCountries: [],
  aal: 'aal2',
}

describe('partnerDenial', () => {
  it('lets a fully verified partner user in', () => {
    expect(partnerDenial(ok)).toBeNull()
  })
  it.each([
    [{ userActive: null }, 'not_partner'],
    [{ userActive: false }, 'user_inactive'],
    [{ status: 'suspended' as const }, 'partner_suspended'],
    [{ tenantIsActivePartner: false }, 'partner_suspended'],
    [{ country: 'AR' }, 'country_blocked'],
    [{ country: null }, 'country_blocked'],
    [{ aal: 'aal1' }, 'two_factor_required'],
    [{ aal: null }, 'two_factor_required'],
  ])('refuses %j as %s', (change, reason) => {
    expect(partnerDenial({ ...ok, ...change })).toBe(reason)
  })
  it('allows another country only for a person approved for it', () => {
    expect(partnerDenial({ ...ok, country: 'AR', approvedCountries: ['AR'] })).toBeNull()
    expect(partnerDenial({ ...ok, country: 'ES', approvedCountries: ['AR'] })).toBe('country_blocked')
  })
  it('never offers two-factor to a suspended partner', () => {
    expect(partnerDenial({ ...ok, status: 'suspended', aal: 'aal1' })).toBe('partner_suspended')
  })
})

describe('assuranceLevel', () => {
  const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  it('reads aal and treats anything unreadable as none', () => {
    expect(assuranceLevel(token({ aal: 'aal2' }))).toBe('aal2')
    expect(assuranceLevel(token({}))).toBeNull()
    expect(assuranceLevel('garbage')).toBeNull()
    expect(assuranceLevel(undefined)).toBeNull()
  })
})
