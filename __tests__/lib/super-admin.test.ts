import { isSuperAdmin } from '@/lib/super-admin'

describe('isSuperAdmin', () => {
  it('accepts only the two named accounts', () => {
    expect(isSuperAdmin({ email: 'mack@myclinicmd.com' })).toBe(true)
    expect(isSuperAdmin({ email: ' Raheel@MyClinicMD.com ' })).toBe(true)
    // Same name at another domain is a different person.
    expect(isSuperAdmin({ email: 'raheel@gmail.com' })).toBe(false)
    expect(isSuperAdmin({ email: 'mack@myclinicmd.com.example.com' })).toBe(false)
    expect(isSuperAdmin({ email: null })).toBe(false)
    expect(isSuperAdmin(null)).toBe(false)
  })
})
