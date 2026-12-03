/**
 * @jest-environment node
 */
import { ENCOUNTER_DEMO_ROUTES } from '@/lib/demo/fixtures/encounters'
import { ACTIVE_VISITS, PAST_VISITS, REVIEW_ROWS, QUEUE_ROWS, FUTURE_VISITS, i693Cases } from '@/lib/demo/fixtures/clinical'
import { DEMO_PATIENTS } from '@/lib/demo/fixtures/base'

function call(path: string) {
  const url = new URL(path, 'http://localhost')
  for (const route of ENCOUNTER_DEMO_ROUTES) {
    if ((route.method ?? 'GET') !== 'GET') continue
    const m = route.path.exec(url.pathname)
    if (!m) continue
    const out = route.respond({ method: 'GET', url, params: m.slice(1), body: null })
    return out instanceof Response ? { status: out.status, body: null } : { status: 200, body: out as any }
  }
  return { status: -1, body: null }
}

const SUFFIXES = ['detail?pharmacy_registry=1', 'detail?prescriptions=1', 'status', 'vitals', 'intake', 'patient-info', 'doctor-soap', 'ai-soapnote', 'amendments', 'diagnoses', 'orders', 'catalog-orders', 'consent-forms', 'physical-examination', 'prescriptions', 'prescriptions/print-data', 'icd-suggestions', 'i693']

test('every demo encounter opens', () => {
  const ids = new Set<number>([
    ...[...ACTIVE_VISITS, ...PAST_VISITS].map((v) => v.encounterId!).filter(Boolean),
    ...REVIEW_ROWS.map((r) => r.encounterId),
    ...QUEUE_ROWS.map((q) => q.encounter_id),
    ...i693Cases(new URL('http://x/api/i693/cases')).data.map((c) => c.encounter_id),
  ])
  const failures: string[] = []
  for (const id of ids) {
    for (const s of SUFFIXES) {
      const r = call(`/api/encounters/${id}/${s}`)
      if (r.status !== 200) failures.push(`${id}/${s} → ${r.status}`)
    }
  }
  for (const c of i693Cases(new URL('http://x/api/i693/cases')).data) {
    const r = call(`/api/i693/cases/${c.encounter_id}`)
    if (r.status !== 200) failures.push(`case ${c.encounter_id} → ${r.status}`)
  }
  for (const v of [...ACTIVE_VISITS, ...PAST_VISITS, ...FUTURE_VISITS]) {
    const r = call(`/api/appointments/${v.appointmentId}/encounter`)
    if (r.status !== 200) failures.push(`appt ${v.appointmentId} → ${r.status}`)
  }
  for (const p of DEMO_PATIENTS) {
    for (const s of ['', '/encounters', '/clinical-history', '/documents']) {
      const r = call(`/api/patients/${p.id}${s}`)
      if (r.status !== 200) failures.push(`patient ${p.id}${s} → ${r.status}`)
    }
  }
  expect(failures).toEqual([])
  expect(call('/api/encounters/1/detail').status).toBe(404)
  expect(call('/api/patients/1').status).toBe(404)

  // Spot checks on content.
  const done = [...PAST_VISITS][0]!
  const d = call(`/api/encounters/${done.encounterId}/detail?prescriptions=1`).body
  expect(d.encounter.status).toBe('completed')
  expect(d.vitals.bp_systolic).toBeGreaterThan(90)
  expect(d.ai_soap.subjective_text).toContain(done.patient.first_name)
  expect(call(`/api/encounters/${done.encounterId}/diagnoses`).body.diagnoses.length).toBeGreaterThan(0)
  const q = QUEUE_ROWS[0]!
  const rx = call(`/api/encounters/${q.encounter_id}/prescriptions`).body
  expect(rx.released).toBe(true)
  expect(rx.data.map((r: any) => r.id)).toContain(q.prescription_id)
  const early = ACTIVE_VISITS.find((v) => v.status === 'appointment_initiated')!
  const e = call(`/api/encounters/${early.encounterId}/detail`).body
  expect(e.vitals).toBeNull()
  expect(e.ai_soap).toBeNull()
  const hist = call(`/api/patients/${DEMO_PATIENTS[1]!.id}/clinical-history`).body
  expect(hist.medical_history.vitals.length).toBeGreaterThan(0)
  const docs = call(`/api/patients/${DEMO_PATIENTS[0]!.id}/documents`).body.documents
  expect(docs[0].file_url.startsWith('data:image/svg+xml')).toBe(true)
  const imm = i693Cases(new URL('http://x/api/i693/cases')).data[0]!
  const form = call(`/api/encounters/${imm.encounter_id}/i693`).body
  expect(form.is_immigration).toBe(true)
  expect(form.form_data.applicant.family_name).toBe(form.form_data.applicant.family_name.toUpperCase())
  // eslint-disable-next-line no-console
})
