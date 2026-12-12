/**
 * @jest-environment node
 */
// Node provides Request/Response; `window` is a stub holding the demo role.
const storage = new Map<string, string>()
;(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
  location: { origin: 'http://localhost', pathname: '/dashboard' },
  fetch: async () => new Response('{}'),
}

import { answerDemoRequest } from '@/lib/demo/answer'

const asRole = (role: 'admin' | 'doctor' | 'nurse') => {
  storage.set('memr.admin-demo-mode', '1')
  storage.set('memr.demo-role', role)
}

async function get(path: string, method = 'GET', body: unknown = null) {
  const res = answerDemoRequest(method, new URL(path, 'http://localhost'), body)
  expect(res).not.toBeNull()
  return { status: res!.status, body: await res!.json() }
}

const DOCTOR_READS = [
  '/api/doctors/availability',
  '/api/clinical/stats',
  '/api/clinical/upcoming-appointments',
  '/api/clinical/flowboard?mode=doctor',
  '/api/clinical/flowboard?scope=future&mode=doctor',
  '/api/clinical/patients-history?page=1&search=&sort=recent',
  '/api/prescriptions',
  '/api/i693/cases',
  '/api/pharmacies',
  '/api/pharmacies/registry',
  '/api/diagnoses?q=hyper',
  '/api/catalog-products',
  '/api/services',
  '/api/support/tickets',
]

const NURSE_READS = [
  '/api/clinical/stats',
  '/api/doctors',
  '/api/clinical/flowboard?mode=nurse',
  '/api/clinical/flowboard?scope=future&mode=nurse',
  '/api/clinical/patients-history?page=1&search=&sort=recent',
  '/api/nurse/walk-in',
  '/api/nurse/patient-search',
  '/api/nurse/patient-search?search=garcia',
  '/api/pharmacies/registry?search=pharmacy',
  '/api/i693/cases',
  '/api/support/tickets',
]

describe('dashboard demo fixtures', () => {
  it.each(DOCTOR_READS)('answers the demo doctor: GET %s', async (path) => {
    asRole('doctor')
    const { status, body } = await get(path)
    expect(status).toBe(200)
    expect(body.code).not.toBe('DEMO_MODE')
  })

  it.each(NURSE_READS)('answers the demo nurse: GET %s', async (path) => {
    asRole('nurse')
    const { status, body } = await get(path)
    expect(status).toBe(200)
    expect(body.code).not.toBe('DEMO_MODE')
  })

  it("scopes the doctor's live board to their own encounters at their clinics", async () => {
    asRole('doctor')
    const { body } = await get('/api/clinical/flowboard?mode=doctor')
    expect(body.data.length).toBeGreaterThan(0)
    for (const row of body.data) {
      expect(row.assigned_doctor.id).toBe(9301)
      expect([9101, 9102]).toContain(row.location_id)
    }
  })

  it("shows the nurse every visit at the nurse's clinics, and nothing for a clinic outside them", async () => {
    asRole('nurse')
    const { body } = await get('/api/clinical/flowboard?mode=nurse')
    expect(body.data.length).toBeGreaterThan(0)
    for (const row of body.data) expect([9101, 9102]).toContain(row.location_id)
    expect((await get('/api/clinical/flowboard?mode=nurse&location_id=9103')).body.data).toEqual([])
  })

  it('pages patient history ten at a time within scope', async () => {
    asRole('nurse')
    const { body } = await get('/api/clinical/patients-history?page=1&sort=recent')
    expect(body.rows).toHaveLength(10)
    expect(body.total).toBe(16)
    for (const row of body.rows) expect(row.phone).toMatch(/555-01\d\d/)
  })

  it("lists only the staff member's own support tickets", async () => {
    asRole('doctor')
    const { body } = await get('/api/support/tickets')
    expect(body.tickets.length).toBeGreaterThan(0)
    for (const t of body.tickets) expect(t.created_by).toBe('00000000-0000-4000-8000-000000000a01')
  })

  it('keeps the admin view of shared routes unchanged', async () => {
    asRole('admin')
    const tickets = await get('/api/support/tickets')
    expect(tickets.body.tickets.length).toBe(5)
    const board = await get('/api/clinical/flowboard')
    expect(board.body.data.some((r: { location_id: number }) => r.location_id === 9103)).toBe(true)
  })

  it('refuses role-specific reads for the wrong role', async () => {
    asRole('nurse')
    expect((await get('/api/prescriptions')).status).toBe(403)
    expect((await get('/api/clinical/upcoming-appointments')).status).toBe(403)
    asRole('doctor')
    expect((await get('/api/nurse/patient-search')).status).toBe(403)
  })

  it('lets the doctor flip availability without touching the server', async () => {
    asRole('doctor')
    const off = await get('/api/doctors/availability', 'POST', { is_available: false })
    expect(off.body.data.is_available).toBe(false)
    expect((await get('/api/doctors/availability')).body.data.is_available).toBe(false)
    await get('/api/doctors/availability', 'POST', { is_available: true })
  })

  it('rejects dashboard writes the real routes would reject (details in demo-writes-dashboard.test.ts)', async () => {
    asRole('nurse')
    expect((await get('/api/nurse/walk-in', 'POST', {})).status).toBe(404)
    expect((await get('/api/nurse/patients', 'POST', {})).status).toBe(400)
  })
})
