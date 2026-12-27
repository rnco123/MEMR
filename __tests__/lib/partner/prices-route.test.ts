/** @jest-environment node */
import { POST } from '@/app/api/admin/tenants/[id]/partner/prices/route'

const insert = jest.fn().mockResolvedValue({ error: null })
let email = 'raheel@myclinicmd.com'

jest.mock('@/lib/admin-auth', () => ({ requireAdminUser: async () => ({ id: 'admin-1', email }) }))
jest.mock('@/lib/audit-server', () => ({ logAuditEvent: jest.fn() }))
jest.mock('@/lib/partner/store', () => ({
  parseTenantId: Number,
  requirePartnerTenant: async () => ({}),
}))
jest.mock('@/lib/partner/bookings', () => ({
  loadPriceHistory: async () => [
    { id: 2, service_id: 1, price_cents: 5000, coverage: 'covered', offered: true },
    { id: 1, service_id: 1, price_cents: 4000, coverage: 'covered', offered: true },
  ],
  currentPrices: (rows: { service_id: number }[]) => {
    const map = new Map()
    for (const row of rows) if (!map.has(row.service_id)) map.set(row.service_id, row)
    return map
  },
}))
jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) =>
      table === 'services'
        ? { select: () => ({ order: async () => ({ data: [{ id: 1 }, { id: 2 }], error: null }) }) }
        : { insert },
  }),
}))

const post = (prices: unknown[]) =>
  POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ prices }) }), { params: { id: '10' } })
const row = (service_id: number, price_cents: number) => ({ service_id, price_cents, coverage: 'covered', offered: true })

describe('partner price list', () => {
  beforeEach(() => {
    insert.mockClear()
    email = 'raheel@myclinicmd.com'
  })
  test('adds a row only for prices that changed', async () => {
    expect((await post([row(1, 5000), row(2, 700)])).status).toBe(200)
    expect(insert).toHaveBeenCalledWith([{ ...row(2, 700), tenant_id: 10, created_by: 'admin-1' }])
  })
  test('going back to an older price is a new row', async () => {
    await post([row(1, 4000)])
    expect(insert).toHaveBeenCalledTimes(1)
  })
  test('refuses other admins and unknown services', async () => {
    expect((await post([row(99, 100)])).status).toBe(400)
    email = 'someone@example.com'
    expect((await post([row(2, 700)])).status).toBe(403)
    expect(insert).not.toHaveBeenCalled()
  })
})
