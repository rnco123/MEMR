/**
 * @jest-environment node
 */
import { answerDemoRequest } from '@/lib/demo/answer'

/** Every read an admin page makes on load in demo mode. */
const ADMIN_READS = [
  '/api/me/locations',
  '/api/admin/stats',
  '/api/admin/prescription-ready?status=pending',
  '/api/admin/prescription-ready?status=sent&prescription_date=this_month',
  '/api/admin/flowboard',
  '/api/admin/patients-history',
  '/api/clinical/flowboard',
  '/api/clinical/flowboard?scope=future',
  '/api/i693/cases',
  '/api/compliance?preset=last30',
  '/api/admin/users',
  '/api/admin/signup-requests?status=pending',
  '/api/admin/audit?page=1&limit=25',
  '/api/admin/locations?page=1&pageSize=25',
  '/api/admin/tenants',
  '/api/admin/configurations',
  '/api/services',
  '/api/locations/9101/services',
  '/api/admin/services',
  '/api/pharmacies',
  '/api/admin/forms?tenant_id=901',
  '/api/admin/qr',
  '/api/admin/release-logs?status=released',
  '/api/admin/release-logs/seen',
  '/api/support/tickets',
]

describe('demo fixtures', () => {
  it.each(ADMIN_READS)('answers GET %s with demo data', async (path) => {
    const res = answerDemoRequest('GET', new URL(path, 'http://localhost'), null)
    expect(res).not.toBeNull()
    expect(res!.status).toBe(200)
    const body = await res!.json()
    expect(body).toBeTruthy()
    expect(body.code).not.toBe('DEMO_MODE')
  })

  it('serves a support ticket thread and a compliance review by id', async () => {
    const tickets = await answerDemoRequest('GET', new URL('/api/support/tickets', 'http://localhost'), null)!.json()
    const ticketId = tickets.tickets[0].id
    const ticket = answerDemoRequest('GET', new URL(`/api/support/tickets/${ticketId}`, 'http://localhost'), null)!
    expect(ticket.status).toBe(200)
    expect((await ticket.json()).ticket.messages.length).toBeGreaterThan(0)

    const compliance = await answerDemoRequest('GET', new URL('/api/compliance?preset=last30', 'http://localhost'), null)!.json()
    expect(compliance.pending.length).toBeGreaterThan(0)
    const review = answerDemoRequest('GET', new URL(`/api/compliance/reviews/${compliance.pending[0].encounterIdNum}`, 'http://localhost'), null)!
    expect(review.status).toBe(200)
  })

  it('only invents people with example.com emails and 555 numbers', async () => {
    const users = await answerDemoRequest('GET', new URL('/api/admin/users', 'http://localhost'), null)!.json()
    for (const u of users.users) if (u.email) expect(u.email).toMatch(/example\.com$/)
    const patients = await answerDemoRequest('GET', new URL('/api/admin/patients-history', 'http://localhost'), null)!.json()
    for (const p of patients.rows) if (p.phone) expect(p.phone).toMatch(/555-01\d\d/)
  })

  it('answers every write in the browser, never refusing it as switched off', () => {
    for (const [method, path] of [
      ['POST', '/api/admin/users'],
      ['PATCH', '/api/admin/locations/9101'],
      ['DELETE', '/api/admin/services/9201'],
      ['PATCH', '/api/admin/prescription-ready/encounter/1'],
      ['POST', '/api/admin/signup-requests/1/approve'],
    ] as const) {
      const res = answerDemoRequest(method, new URL(path, 'http://localhost'), {})
      expect(res).not.toBeNull()
      expect(res!.status).not.toBe(403)
    }
  })
})
