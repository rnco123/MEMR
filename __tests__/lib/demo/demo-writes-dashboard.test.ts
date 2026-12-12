/**
 * @jest-environment node
 */
// Node provides Request/Response; `window` is a stub whose localStorage holds the
// demo role and the demo store.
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
import { reloadDemoStoreForTests, resetDemoStore } from '@/lib/demo/store'
import { demoDate } from '@/lib/demo/fixtures/base'

type Role = 'admin' | 'doctor' | 'nurse'

/** Switches the demo role, keeping the store, as the banner's role buttons do (they reload the page). */
function asRole(role: Role) {
  storage.set('memr.admin-demo-mode', '1')
  storage.set('memr.demo-role', role)
  reloadDemoStoreForTests()
}

async function call(method: string, path: string, body: unknown = null) {
  const res = answerDemoRequest(method, new URL(path, 'http://localhost'), body)
  expect(res).not.toBeNull()
  return { status: res!.status, body: await res!.json() }
}

type Row = { encounter_id: number | null; id: number; encounter_status: string | null; assigned_doctor?: { full_name: string } }
const board = async (query: string) => ((await call('GET', `/api/clinical/flowboard?${query}`)).body.data as Row[])

beforeEach(() => {
  storage.clear()
  resetDemoStore()
  reloadDemoStoreForTests()
})

describe('demo writes from the doctor and nurse lists', () => {
  it('a nurse walk-in shows on the nurse board, then on the doctor board once Dr. Ruiz is assigned', async () => {
    asRole('nurse')
    const created = await call('POST', '/api/nurse/walk-in', {
      patient_id: 95002,
      appointment_date: demoDate(0),
      appointment_time: '07:15', // before Dr. Ruiz's other visits, so it is in her next five
      service_id: 9202,
      location_id: 9102,
      onsite_type: 'onsite',
      intake: { chief_complaint: 'Ankle sprain' },
    })
    expect(created.status).toBe(200)
    const { encounter_id, appointment_id } = created.body.data
    expect(created.body).toMatchObject({ success: true, data: { patient_id: 95002, intake_id: expect.any(Number) } })

    const nurseRow = (await board('mode=nurse')).find((r) => r.encounter_id === encounter_id)
    expect(nurseRow).toMatchObject({ id: appointment_id, encounter_status: 'appointment_initiated' })

    const assign = await call('POST', '/api/nurse/batch-assign-provider', { appointment_ids: [appointment_id], doctor_id: 9301 })
    expect(assign.body).toMatchObject({ success: true, assigned: 1, results: [{ appointmentId: appointment_id, success: true, encounterId: encounter_id }] })

    // The doctor sees it after switching roles (the store survives the reload).
    asRole('doctor')
    const doctorRow = (await board('mode=doctor')).find((r) => r.encounter_id === encounter_id)
    expect(doctorRow).toMatchObject({ encounter_status: 'provider_assigned', assigned_doctor: { full_name: 'Dr. Elena Ruiz' } })
    const upcoming = (await call('GET', '/api/clinical/upcoming-appointments')).body.data as Array<{ encounter_id: number }>
    expect(upcoming.some((a) => a.encounter_id === encounter_id)).toBe(true)

    // The admin board shows it too.
    asRole('admin')
    const adminBoard = (await call('GET', '/api/admin/flowboard')).body.data as Row[]
    expect(adminBoard.some((r) => r.encounter_id === encounter_id)).toBe(true)
  })

  it('a future-dated walk-in goes to Appointments, and moving it brings it to today', async () => {
    asRole('nurse')
    const { body } = await call('POST', '/api/nurse/walk-in', { patient_id: 95002, appointment_date: demoDate(5), service_id: 9202, location_id: 9102 })
    const { appointment_id, encounter_id } = body.data
    expect((await board('mode=nurse')).some((r) => r.encounter_id === encounter_id)).toBe(false)
    expect((await board('scope=future')).some((r) => r.id === appointment_id)).toBe(true)

    const moved = await call('POST', `/api/appointments/${appointment_id}/move-to-flowboard`)
    expect(moved.body.data).toMatchObject({ appointment_id, appointment_date: demoDate(0), previous_appointment_date: demoDate(5) })
    expect((await board('mode=nurse')).some((r) => r.encounter_id === encounter_id)).toBe(true)
    expect((await board('scope=future')).some((r) => r.id === appointment_id)).toBe(false)
  })

  it('a status change sticks, and completing a visit takes it off the board', async () => {
    asRole('doctor')
    const mine = (await board('mode=doctor')).find((r) => r.encounter_status === 'provider_assigned' || r.encounter_status === 'vitals_assessed')!
    expect(mine).toBeDefined()
    const patched = await call('PATCH', `/api/encounters/${mine.encounter_id}/status`, { status: 'in_consultation' })
    expect(patched.body).toEqual({ success: true, data: { id: mine.encounter_id, status: 'in_consultation' } })

    reloadDemoStoreForTests() // read back from localStorage, as after a page reload
    expect((await board('mode=doctor')).find((r) => r.encounter_id === mine.encounter_id)?.encounter_status).toBe('in_consultation')

    const done = await call('POST', '/api/encounters/batch-complete', { encounter_ids: [mine.encounter_id] })
    expect(done.body).toMatchObject({ success: true, completed: 1 })
    expect((await board('mode=doctor')).some((r) => r.encounter_id === mine.encounter_id)).toBe(false)
    expect(await call('PATCH', `/api/encounters/${mine.encounter_id}/status`, { status: 'teleported' })).toMatchObject({ status: 400 })
  })

  it('a registered patient appears in patient search and the patient list, with today\'s visit', async () => {
    asRole('nurse')
    const created = await call('POST', '/api/nurse/patients', {
      first_name: 'Zoe',
      last_name: 'Demotest',
      email: 'zoe.demotest@example.com',
      phone: '(713) 555-0199',
      gender: 'female',
      date_of_birth: '1991-04-12',
      location_id: 9101,
      service_id: 9202,
    })
    expect(created.status).toBe(201)
    const { patient, encounter_id } = created.body
    expect(patient).toMatchObject({ first_name: 'Zoe', last_name: 'Demotest', created_by_source: 'Direct', patient_code: expect.stringMatching(/^PAT-SFH-01-/) })

    const search = await call('GET', '/api/nurse/patient-search?search=demotest')
    expect(search.body.patients).toEqual([expect.objectContaining({ id: patient.id, location_id: 9101 })])
    const list = await call('GET', '/api/clinical/patients-history?page=1&search=Zoe&sort=recent')
    expect(list.body.rows).toEqual([expect.objectContaining({ id: patient.id, encounter_count: 1 })])
    expect((await board('mode=nurse')).some((r) => r.encounter_id === encounter_id)).toBe(true)

    asRole('admin')
    const adminList = (await call('GET', '/api/admin/patients-history')).body.rows as Array<{ id: number }>
    expect(adminList.some((r) => r.id === patient.id)).toBe(true)
  })

  it('rejects writes the real routes reject', async () => {
    asRole('nurse')
    expect((await call('POST', '/api/nurse/walk-in', { patient_id: 95003, appointment_date: demoDate(0), location_id: 9103 })).status).toBe(403)
    expect((await call('POST', '/api/nurse/patients', { first_name: 'A', last_name: 'B', location_id: 9101, service_id: 1 })).status).toBe(400)
    expect((await call('POST', '/api/encounters/batch-complete', { encounter_ids: [97001] })).status).toBe(403)
    asRole('doctor')
    expect((await call('POST', '/api/nurse/walk-in', { patient_id: 95002 })).status).toBe(403)
  })

  it('a doctor-recorded prescription lists first on the prescriptions page', async () => {
    asRole('doctor')
    const saved = await call('POST', '/api/prescriptions', { patient_id: 95001, medication_name: 'Azithromycin', dosage: '250 mg', refills: 0 })
    expect(saved.body).toMatchObject({ success: true, data: { medication_name: 'Azithromycin', status: 'recorded', prescriber_doctor_id: 9301 } })
    const list = (await call('GET', '/api/prescriptions')).body.data as Array<{ id: number; patients: { first_name: string } }>
    expect(list[0]).toMatchObject({ id: saved.body.data.id, patients: { first_name: 'Ana' } })
  })

  it('the availability switch survives a reload', async () => {
    asRole('doctor')
    await call('POST', '/api/doctors/availability', { is_available: false })
    reloadDemoStoreForTests()
    expect((await call('GET', '/api/doctors/availability')).body.data.is_available).toBe(false)
  })

  it('staff support tickets: create, reply, and see them listed', async () => {
    asRole('nurse')
    const created = await call('POST', '/api/support/tickets', { subject: 'Printer offline', content: 'The front desk printer is offline.', priority: 'high' })
    expect(created.status).toBe(201)
    const { ticket } = created.body
    expect(ticket).toMatchObject({ subject: 'Printer offline', priority: 'high', status: 'open', created_by_name: 'Carmen Ortiz, RN' })

    const reply = await call('POST', `/api/support/tickets/${ticket.id}/messages`, { content: 'It is back now.' })
    expect(reply.status).toBe(201)

    const list = (await call('GET', '/api/support/tickets')).body.tickets as Array<{ id: string }>
    // Sample tickets can be stamped later today than "now", so check membership, not position.
    expect(list.map((t) => t.id)).toContain(ticket.id)
    const thread = (await call('GET', `/api/support/tickets/${ticket.id}`)).body.ticket
    expect(thread.messages.map((m: { content: string }) => m.content)).toEqual(['The front desk printer is offline.', 'It is back now.'])
  })
})
