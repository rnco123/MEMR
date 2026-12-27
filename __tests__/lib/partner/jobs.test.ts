/** @jest-environment node */
import { runPartnerJobs } from '@/lib/partner/jobs'

let today = '2026-12-20'
let credit: Record<string, unknown>
let settings: Record<string, unknown>
let bookingLines: { id: number; booking_id: number | null }[] = []
const notices: string[] = []
const rpc = jest.fn().mockResolvedValue({ error: null })

jest.mock('@/lib/datetime/clinic-timezone', () => ({
  ...jest.requireActual('@/lib/datetime/clinic-timezone'),
  getClinicTodayDateString: () => today,
}))
jest.mock('@/lib/partner/credit', () => ({
  loadCreditSummary: async () => ({ ...credit }),
  loadCreditLines: async () => bookingLines,
  loadStatement: async () => ({ lines: [{}], opening_cents: 0 }),
}))
jest.mock('@/lib/partner/store', () => ({
  loadPartnerSettings: async (_: unknown, id: number) => {
    if (id === 1) throw new Error('broken partner')
    return settings
  },
}))
jest.mock('@/lib/partner/notices', () => ({
  sendNotice: async (_a: unknown, _t: number, key: string, to: string[]) => {
    notices.push(`${key}>${to.length}`)
    return { sent: 1, failed: 0 }
  },
}))

const run = () => {
  notices.length = 0
  const rows = [1, 2].map((id) => ({ tenant_id: id, tenants: { name: 'Acme' } }))
  const query = { select: () => query, eq: () => query, order: async () => ({ data: rows, error: null }) }
  return runPartnerJobs({ from: () => query, rpc } as never)
}

beforeEach(() => {
  today = '2026-12-20'
  bookingLines = []
  rpc.mockClear()
  settings = { status: 'active', billing_emails: ['b@example.com'], status_changed_at: '2026-10-01T15:00:00Z' }
  credit = {
    balance_cents: 50_000, state: 'active', monthly_amount_cents: 100_000, overdue: false,
    last_credit: { created_at: 'T1' }, credit_expires_on: null,
  }
})

test('one broken partner does not stop the next, and a healthy one gets nothing', async () => {
  const result = await run()
  expect(result.errors).toEqual([{ tenant_id: 1, error: 'broken partner' }])
  expect(result.partners).toBe(2)
  expect(notices).toEqual([])
})
test('a visit is billed to the partner only, keyed by its newest line', async () => {
  bookingLines = [{ id: 1, booking_id: null }, { id: 2, booking_id: 7 }, { id: 3, booking_id: 7 }]
  await run()
  expect(notices).toEqual(['bill:7:3>1'])
})
test('low, empty and late warnings go to the partner and to us', async () => {
  credit.state = 'low'
  credit.overdue = true
  await run()
  expect(notices).toEqual(['low:T1>3', 'monthly_late:2026-12>3'])
})
test('a partner switched on this month is not late, and a suspended one is not warned', async () => {
  credit.overdue = true
  settings.status_changed_at = '2026-12-03T15:00:00Z'
  await run()
  expect(notices).toEqual([])
  settings.status = 'suspended'
  credit.state = 'suspended'
  await run()
  expect(notices).toEqual([])
})
test('last month’s statement goes out at the start of the month', async () => {
  today = '2027-01-02'
  await run()
  expect(notices).toEqual(['statement:2026-12>1'])
  today = '2027-01-01'
  await run()
  expect(notices).toEqual([])
})
test('credit expires on its date and not before', async () => {
  credit.credit_expires_on = '2026-12-21'
  await run()
  expect(rpc).not.toHaveBeenCalled()
  today = '2026-12-21'
  await run()
  expect(rpc).toHaveBeenCalledWith('partner_credit_post', expect.objectContaining({ p_kind: 'expiry', p_amount_cents: -50_000 }))
})
