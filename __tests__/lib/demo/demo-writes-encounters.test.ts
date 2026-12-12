/**
 * @jest-environment node
 */
// Saves from the encounter and patient-file screens in demo mode: each one
// succeeds like the real route and shows up on the next read.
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
import { addDemoRow, reloadDemoStoreForTests } from '@/lib/demo/store'
import { ACTIVE_VISITS } from '@/lib/demo/fixtures/clinical'

type Result = { status: number; body: any }

async function call(method: string, path: string, body: unknown = null): Promise<Result> {
  const res = answerDemoRequest(method, new URL(path, 'http://localhost'), body)
  expect(res).not.toBeNull()
  return { status: res!.status, body: await res!.json() }
}

const asRole = (role: 'admin' | 'doctor' | 'nurse') => {
  storage.set('memr.admin-demo-mode', '1')
  storage.set('memr.demo-role', role)
}

/** A visit on today's board that has not been completed. */
const openVisit = (status?: string) => ACTIVE_VISITS.find((v) => v.encounterId && v.status !== 'completed' && (!status || v.status === status))!

beforeEach(() => {
  storage.clear()
  reloadDemoStoreForTests()
  asRole('nurse')
})

describe('demo saves on an encounter', () => {
  it('saved vitals come back on the next read and move an early visit forward', async () => {
    const v = ACTIVE_VISITS.find((x) => x.encounterId && (x.status === 'appointment_initiated' || x.status === 'provider_assigned')) ?? openVisit()
    const id = v.encounterId!
    const saved = await call('POST', `/api/encounters/${id}/vitals`, { bp_systolic: 128, bp_diastolic: 82, heart_rate: 71, weight: 180, height: 70, notes: 'Rechecked' })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ success: true, data: { bp_systolic: 128, heart_rate: 71, editor_name: 'Carmen Ortiz, RN' } })
    expect(saved.body.data.bmi).toBeCloseTo(25.8, 1)

    const read = await call('GET', `/api/encounters/${id}/vitals`)
    expect(read.body.data).toMatchObject({ bp_systolic: 128, bp_diastolic: 82, notes: 'Rechecked' })
    const detail = await call('GET', `/api/encounters/${id}/detail`)
    expect(detail.body.vitals.bp_systolic).toBe(128)
    const status = await call('GET', `/api/encounters/${id}/status`)
    expect(['vitals_assessed', 'in_consultation', 'consultation_concluded', 'final_review']).toContain(status.body.data.status)
  })

  it('a saved doctor SOAP note replaces the sample one', async () => {
    asRole('doctor')
    const id = openVisit().encounterId!
    const note = { subjective_text: 'Cough for a week.', objective_text: 'Lungs clear.', assessment_text: 'Viral bronchitis.', plan_text: 'Fluids and rest.' }
    const saved = await call('PUT', `/api/encounters/${id}/doctor-soap`, note)
    expect(saved.body).toMatchObject({ success: true, doctor_soap: note, last_audit: { editor_name: 'Dr. Elena Ruiz' } })
    const read = await call('GET', `/api/encounters/${id}/doctor-soap`)
    expect(read.body.doctor_soap).toMatchObject(note)

    const missing = await call('PUT', `/api/encounters/${id}/doctor-soap`, { ...note, plan_text: '' })
    expect(missing.status).toBe(400)
  })

  it('adds, edits and removes a prescription', async () => {
    asRole('doctor')
    const id = openVisit().encounterId!
    const before = (await call('GET', `/api/encounters/${id}/prescriptions`)).body.data.length

    const added = await call('POST', `/api/encounters/${id}/prescriptions`, { medication_name: 'Amoxicillin', strength: '500 mg', quantity: '30', refills: 0 })
    expect(added.body).toMatchObject({ success: true, data: { medication_name: 'Amoxicillin', status: 'recorded', encounter_id: id } })
    const rxId = added.body.data.id
    expect((await call('GET', `/api/encounters/${id}/prescriptions`)).body.data).toHaveLength(before + 1)

    const edited = await call('PATCH', `/api/encounters/${id}/prescriptions/${rxId}`, { quantity: '20' })
    expect(edited.body.data).toMatchObject({ id: rxId, quantity: '20', medication_name: 'Amoxicillin' })

    const removed = await call('DELETE', `/api/encounters/${id}/prescriptions/${rxId}`)
    expect(removed.body).toMatchObject({ success: true, data: { status: 'cancelled' } })
    const after = (await call('GET', `/api/encounters/${id}/prescriptions`)).body.data
    expect(after).toHaveLength(before)
    expect(after.some((r: { id: number }) => r.id === rxId)).toBe(false)
  })

  it('locks prescriptions once they are sent to the pharmacy', async () => {
    asRole('doctor')
    const id = openVisit().encounterId!
    await call('POST', `/api/encounters/${id}/prescriptions`, { medication_name: 'Cetirizine' })
    const sent = await call('POST', `/api/encounters/${id}/prescriptions/send-ready`)
    expect(sent.body).toMatchObject({ success: true, released: true })
    expect((await call('GET', `/api/encounters/${id}/prescriptions`)).body.released).toBe(true)
    expect((await call('POST', `/api/encounters/${id}/prescriptions`, { medication_name: 'Ibuprofen' })).status).toBe(400)
  })

  it('status changes and completion show in the detail', async () => {
    asRole('doctor')
    const id = openVisit().encounterId!
    const moved = await call('PATCH', `/api/encounters/${id}/status`, { status: 'final_review' })
    expect(moved.body).toMatchObject({ success: true, data: { id, status: 'final_review' } })
    expect((await call('GET', `/api/encounters/${id}/detail`)).body.encounter.status).toBe('final_review')
    expect((await call('PATCH', `/api/encounters/${id}/status`, { status: 'bogus' })).status).toBe(400)

    expect((await call('POST', `/api/encounters/${id}/complete`)).body).toMatchObject({ success: true, status: 'completed' })
    expect((await call('GET', `/api/encounters/${id}/status`)).body.data.status).toBe('completed')
  })

  it('adds and removes diagnoses and orders', async () => {
    asRole('doctor')
    const id = openVisit().encounterId!
    const dx = await call('POST', `/api/encounters/${id}/diagnoses`, { diagnosis_id: 93024 })
    expect(dx.status).toBe(201)
    expect((await call('POST', `/api/encounters/${id}/diagnoses`, { diagnosis_id: 93024 })).status).toBe(409)
    let list = (await call('GET', `/api/encounters/${id}/diagnoses`)).body.diagnoses
    expect(list.some((d: { diagnosis_id: number }) => d.diagnosis_id === 93024)).toBe(true)
    await call('DELETE', `/api/encounters/${id}/diagnoses/${dx.body.data.id}`)
    list = (await call('GET', `/api/encounters/${id}/diagnoses`)).body.diagnoses
    expect(list.some((d: { diagnosis_id: number }) => d.diagnosis_id === 93024)).toBe(false)

    await call('POST', `/api/encounters/${id}/orders`, { order_type: 'lab_draw', title: 'CBC' })
    expect((await call('GET', `/api/encounters/${id}/orders`)).body.data.some((o: { title: string }) => o.title === 'CBC')).toBe(true)

    const lab = await call('POST', `/api/encounters/${id}/catalog-orders`, { kind: 'lab', rows: [{ product_id: 9703, qty: 1 }] })
    const orderId = lab.body.data[0].id
    await call('PATCH', `/api/encounters/${id}/catalog-orders/lab/${orderId}`, { qty: 2 })
    let labs = (await call('GET', `/api/encounters/${id}/catalog-orders`)).body.labs
    expect(labs.find((o: { id: number }) => o.id === orderId)).toMatchObject({ qty: 2, product: { product: 'Lipid Panel' } })
    await call('DELETE', `/api/encounters/${id}/catalog-orders/lab/${orderId}`)
    labs = (await call('GET', `/api/encounters/${id}/catalog-orders`)).body.labs
    expect(labs.some((o: { id: number }) => o.id === orderId)).toBe(false)
  })

  it('saves intake, exam, rooming checks and patient details', async () => {
    const v = openVisit()
    const id = v.encounterId!
    await call('PUT', `/api/encounters/${id}/intake`, { chief_complaint: 'Sprained ankle', severity: 6 })
    expect((await call('GET', `/api/encounters/${id}/intake`)).body.data).toMatchObject({ chief_complaint: 'Sprained ankle', severity: 6 })

    await call('PATCH', `/api/encounters/${id}/physical-examination`, { physical_examination: { musculoskeletal: 'Swelling over the lateral ankle.' } })
    const exam = (await call('GET', `/api/encounters/${id}/physical-examination`)).body
    expect(exam.physical_examination.musculoskeletal).toBe('Swelling over the lateral ankle.')

    await call('PATCH', `/api/encounters/${id}/rooming`, { identity_verified: true, ready_for_doctor: true })
    const row = (await call('GET', `/api/encounters/${id}/detail`)).body.encounter
    expect(row.identity_verified_at).toEqual(expect.any(String))
    expect(row.ready_for_doctor_at).toEqual(expect.any(String))

    const saved = await call('PUT', `/api/encounters/${id}/patient-info`, { first_name: 'Anna', last_name: v.patient.last_name, phone: '(713) 555-0199' })
    expect(saved.body.patient).toMatchObject({ first_name: 'Anna', phone: '(713) 555-0199' })
    expect((await call('GET', `/api/patients/${v.patient.id}`)).body.patient).toMatchObject({ first_name: 'Anna' })
  })

  it('uploads and deletes a patient document', async () => {
    const patientId = openVisit().patient.id
    const before = (await call('GET', `/api/patients/${patientId}/documents`)).body.documents.length
    const up = await call('POST', `/api/patients/${patientId}/documents`, null)
    expect(up.status).toBe(201)
    expect((await call('GET', `/api/patients/${patientId}/documents`)).body.documents).toHaveLength(before + 1)
    await call('DELETE', `/api/patients/${patientId}/documents/${up.body.document.id}`)
    expect((await call('GET', `/api/patients/${patientId}/documents`)).body.documents).toHaveLength(before)
  })
})

describe('encounters created in demo mode', () => {
  it('open empty, then show what was saved', async () => {
    const patient = addDemoRow('patients', {
      id: 990001,
      patient_code: 'PAT-SFH-01-990001',
      first_name: 'Nora',
      last_name: 'Quinn',
      gender: 'female',
      date_of_birth: '1990-04-12',
      email: 'nora.quinn@example.com',
      phone: '(713) 555-0177',
      location_id: 9101,
    })
    addDemoRow('encounters', { id: 990002, patient_id: patient.id, appointment_id: 990003, location_id: 9101, doctor_id: 9301, status: 'appointment_initiated', chief_complaint: 'Rash on forearm', created_at: new Date().toISOString() })

    const detail = await call('GET', '/api/encounters/990002/detail')
    expect(detail.status).toBe(200)
    expect(detail.body).toMatchObject({ vitals: null, ai_soap: null, patient: { first_name: 'Nora' }, intake: { chief_complaint: 'Rash on forearm' } })
    expect((await call('GET', '/api/encounters/990002/prescriptions')).body.data).toEqual([])
    expect((await call('GET', '/api/encounters/990002/doctor-soap')).body.doctor_soap).toBeNull()
    expect((await call('GET', '/api/appointments/990003/encounter')).body.data).toEqual({ id: 990002, status: 'appointment_initiated' })

    await call('POST', '/api/encounters/990002/vitals', { bp_systolic: 118, bp_diastolic: 76 })
    expect((await call('GET', '/api/encounters/990002/vitals')).body.data.bp_systolic).toBe(118)
    expect((await call('GET', '/api/encounters/990002/status')).body.data.status).toBe('vitals_assessed')

    const file = await call('GET', '/api/patients/990001/encounters')
    expect(file.body.encounters.map((e: { id: number }) => e.id)).toContain(990002)
  })

  it('unknown encounters still answer 404', async () => {
    expect((await call('PUT', '/api/encounters/123/doctor-soap', {})).status).toBe(404)
  })
})

describe('prescriptions sent by the demo doctor', () => {
  it('appear in the admin pharmacy queue', async () => {
    const { answerDemoRequest } = require('@/lib/demo/answer') as typeof import('@/lib/demo/answer')
    const call = async (method: string, path: string, body: unknown = null) => {
      const res = answerDemoRequest(method, new URL(path, 'http://localhost'), body)!
      return { status: res.status, body: await res.json() }
    }
    const before = (await call('GET', '/api/admin/prescription-ready?status=pending')).body.rows.length

    window.localStorage.setItem('memr.demo-role', 'doctor')
    // A created walk-in has no prescriptions yet: add one, then send.
    const board = await call('GET', '/api/clinical/flowboard')
    const enc = board.body.data.find((r: { encounter_id?: number; id?: number }) => r.encounter_id ?? r.id)
    const encId = enc.encounter_id ?? enc.id
    await call('POST', `/api/encounters/${encId}/prescriptions`, {
      medication_name: 'Amoxicillin', strength: '500 mg', dosage_instruction: 'Take 1 capsule three times daily', quantity: '30', refills: 0,
    })
    const sent = await call('POST', `/api/encounters/${encId}/prescriptions/send-ready`)
    expect(sent).toMatchObject({ status: 200, body: { released: true } })

    window.localStorage.setItem('memr.demo-role', 'admin')
    const after = (await call('GET', '/api/admin/prescription-ready?status=pending')).body.rows
    expect(after.length).toBeGreaterThan(before)
    expect(after.some((r: { encounter_id: number }) => r.encounter_id === encId)).toBe(true)
  })
})
