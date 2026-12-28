/** @jest-environment node */
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { loginAccess } from '@/lib/partner/access'
import { withoutPatients } from '@/lib/partner/credit-rules'
import type { PartnerStatement } from '@/lib/partner/types'

let access: unknown = 'full'
const inserted: Record<string, unknown>[] = []

jest.mock('next/headers', () => ({ headers: async () => new Headers() }))
jest.mock('@/lib/partner/country', () => ({ clientIp: () => '1.1.1.1', countryForRequest: async () => 'US' }))
jest.mock('@/lib/supabase/server', () => ({
  createSessionClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1', app_metadata: { partner_login: true } } }, error: null }),
      getSession: async () => ({
        data: { session: { access_token: `h.${Buffer.from('{"aal":"aal2"}').toString('base64url')}.s` } },
      }),
    },
  }),
}))
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push(row)
        return { error: null }
      },
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            error: null,
            data:
              table === 'partner_settings'
                ? { status: 'active' }
                : {
                    tenant_id: 8,
                    full_name: 'Ana',
                    active: true,
                    access,
                    tenants: { name: 'Fast', tenant_code: 'F', tenant_type: 'partner', is_active: true },
                    partner_user_countries: [],
                  },
          }),
        }),
      }),
    }),
  }),
}))

import { requirePartner } from '@/lib/partner/auth'

const PARTNER_API = join(process.cwd(), 'app/api/partner')
const routes = readdirSync(PARTNER_API, { recursive: true })
  .map(String)
  .filter((file) => file.endsWith('route.ts'))

describe('a "sales history only" login', () => {
  beforeEach(() => {
    access = 'history'
    inserted.length = 0
  })
  test('is refused by default, and the refusal is logged', async () => {
    await expect(requirePartner()).rejects.toMatchObject({ statusCode: 403, code: 'PARTNER_HISTORY_ONLY' })
    expect(inserted[0]).toMatchObject({ action: 'partner_access_denied', tenant_id: 8 })
  })
  test('is let in where a route names it', async () => {
    await expect(requirePartner({ allowHistoryOnly: true })).resolves.toMatchObject({ access: 'history', tenantId: 8 })
  })
  test('a full login is unchanged', async () => {
    access = 'full'
    await expect(requirePartner()).resolves.toMatchObject({ access: 'full' })
  })
  test('only the statement and two-factor routes name it', () => {
    const open = routes.filter((file) => readFileSync(join(PARTNER_API, file), 'utf8').includes('allowHistoryOnly'))
    expect(open.sort()).toEqual(['credit/route.ts', 'two-factor/route.ts'])
    expect(routes.length).toBeGreaterThan(open.length)
  })
  test('an unknown value gets the smaller access', () => {
    expect([undefined, null, 'admin', 'FULL'].map(loginAccess)).toEqual(Array(4).fill('history'))
  })
  test('gets no patient names and no staff notes', () => {
    const line = { id: 1, patient_name: 'Bo Diaz', note: 'Bo returned it', item_name: 'Visit', amount_cents: -5000 }
    const seen = withoutPatients({ month: '2026-12', lines: [line] } as unknown as PartnerStatement)
    expect(JSON.stringify(seen)).not.toMatch(/Bo/)
    expect(seen.lines[0]).toMatchObject({ item_name: 'Visit', amount_cents: -5000 })
  })
})
