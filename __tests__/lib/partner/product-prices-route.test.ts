/** @jest-environment node */
import { POST } from '@/app/api/admin/tenants/[id]/partner/product-prices/route'

const insert = jest.fn().mockResolvedValue({ error: null })
let email = 'raheel@myclinicmd.com'

jest.mock('@/lib/admin-auth', () => ({ requireAdminUser: async () => ({ id: 'admin-1', email }) }))
jest.mock('@/lib/audit-server', () => ({ logAuditEvent: jest.fn() }))
jest.mock('@/lib/partner/store', () => ({ parseTenantId: Number, requirePartnerTenant: async () => ({}) }))
jest.mock('@/lib/bridge/sync', () => ({
  bridgeGet: async () => ({
    products: [
      { id: 1, name: 'Syrup', price_cents: 1200 },
      { id: 2, name: 'Vitamin', price_cents: 900 },
    ],
  }),
}))
jest.mock('@/lib/supabase/fetch-pages', () => ({
  fetchAllPages: async () => [
    { id: 3, product_id: 9, product_name: 'Old item', price_cents: 100, coverage: 'covered', offered: true },
    { id: 2, product_id: 1, product_name: 'Syrup', price_cents: 700, coverage: 'covered', offered: true },
    { id: 1, product_id: 1, product_name: 'Syrup', price_cents: 600, coverage: 'covered', offered: true },
  ],
}))
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: () => ({ insert }) }) }))

const post = (prices: unknown[]) =>
  POST(new Request('http://localhost', { method: 'POST', body: JSON.stringify({ prices }) }), { params: { id: '10' } })
const row = (product_id: number, price_cents: number, offered = true) => ({
  product_id,
  price_cents,
  coverage: 'covered',
  offered,
})
const saved = (price: object, product_name: string) => ({
  ...price,
  product_name,
  tenant_id: 10,
  created_by: 'admin-1',
})

describe('partner product prices', () => {
  beforeEach(() => {
    insert.mockClear()
    email = 'raheel@myclinicmd.com'
  })
  test('adds a row only for prices that changed, with the name from the portal', async () => {
    expect((await post([row(1, 700), row(2, 500)])).status).toBe(200)
    expect(insert).toHaveBeenCalledWith([saved(row(2, 500), 'Vitamin')])
  })
  test('a product no longer sold can be switched off', async () => {
    expect((await post([row(9, 100, false)])).status).toBe(200)
    expect(insert).toHaveBeenCalledWith([saved(row(9, 100, false), 'Old item')])
  })
  test('refuses unknown products and other admins', async () => {
    expect((await post([row(99, 100)])).status).toBe(400)
    email = 'someone@example.com'
    expect((await post([row(2, 500)])).status).toBe(403)
    expect(insert).not.toHaveBeenCalled()
  })
})
