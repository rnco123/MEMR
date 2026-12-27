import { isPartnerAuthUser, PARTNER_AUTH_METADATA } from '@/lib/partner/marker'

const getUser = jest.fn()
jest.mock('next/headers', () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }))
jest.mock('@/lib/supabase/keys', () => ({ getSupabaseUrl: () => 'u', getSupabasePublishableKey: () => 'k' }))
jest.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getUser } }) }))

import { createClient, createSessionClient } from '@/lib/supabase/server'

const staff = { id: 's', app_metadata: {}, user_metadata: { partner_login: true } }
const partner = { id: 'p', app_metadata: { ...PARTNER_AUTH_METADATA } }

describe('partner logins on staff routes', () => {
  it('are treated as signed out by the staff client', async () => {
    getUser.mockResolvedValue({ data: { user: partner }, error: null })
    const { data, error } = await (await createClient()).auth.getUser()
    expect(data.user).toBeNull()
    expect(error?.status).toBe(401)
  })
  it('still resolve for the partner area', async () => {
    getUser.mockResolvedValue({ data: { user: partner }, error: null })
    expect((await (await createSessionClient()).auth.getUser()).data.user).toBe(partner)
  })
  it('leaves staff untouched and ignores metadata a user can edit', async () => {
    const result = { data: { user: staff }, error: null }
    getUser.mockResolvedValue(result)
    expect(await (await createClient()).auth.getUser()).toBe(result)
    expect(isPartnerAuthUser(staff as never)).toBe(false)
  })
})
