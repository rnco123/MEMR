import type { DemoRoute } from '@/lib/demo/demo-mode'
import type { EncounterStatus } from '@/lib/encounter-status'
import type { FlowboardRow } from '@/lib/locations/flowboard-data'
import type { AdminPrescriptionReadyRow } from '@/lib/prescriptions/load-admin-prescription-ready'
import type { ImmigrationCaseRow, ImmigrationStatusColor, ImmigrationWorkflowStatus } from '@/lib/immigration/types'
import type {
  ComplianceDashboardResponse,
  CompliancePendingReview,
  ComplianceProviderSummary,
  ComplianceReviewDetail,
} from '@/lib/compliance/types'
import { complianceDateRange, formatTrendDate, type ComplianceDatePreset } from '@/lib/compliance/date-presets'
import { remainingReviewCount, requiredReviewCount, reviewPercentage } from '@/lib/compliance/physician-review'
import {
  DEMO_LOCATIONS,
  DEMO_PATIENTS,
  DEMO_SERVICES,
  DEMO_STAFF,
  demoDate,
  demoFullName,
  demoLocation,
  demoTimestamp,
  type DemoPatient,
  type DemoStaff,
} from '@/lib/demo/fixtures/base'
import { added, patch, patchDemoRow } from '@/lib/demo/store'

export const SERVICE_TITLE_ES: Record<number, string> = {
  9201: 'Examen médico de inmigración (I-693)',
  9202: 'Consulta de atención primaria',
  9203: 'Consulta por telemedicina',
  9204: 'Programa de pérdida de peso',
  9205: 'Análisis de laboratorio',
}

const staff = (uid: string) => DEMO_STAFF.find((s) => s.uid.endsWith(uid))!
const DR_RUIZ = staff('a01')
const DR_BELL = staff('a02')
const NP_PRIYA = staff('a03')
const PA_RAVI = staff('a07')

/** Who sees a patient at each location; alternates physician and NP/PA. */
function providerFor(patient: DemoPatient, n: number): DemoStaff {
  if (patient.location_id === 9103) return n % 2 === 0 ? DR_BELL : PA_RAVI
  if (patient.location_id === 9101) return n % 2 === 0 ? NP_PRIYA : DR_RUIZ
  return DR_RUIZ
}

function serviceFor(patient: DemoPatient, n: number) {
  const index = patient.id - DEMO_PATIENTS[0]!.id
  if (index % 4 === 0) return DEMO_SERVICES[0]!
  return DEMO_SERVICES[1 + ((index + n) % 3)]!
}

export type Visit = {
  appointmentId: number
  encounterId: number | null
  patient: DemoPatient
  date: string
  time: string
  createdAt: string
  activityAt: string
  serviceId: number
  status: EncounterStatus | null
  provider: DemoStaff | null
}

const time = (hour: number, minute: number) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`

let nextAppointmentId = 96001
let nextEncounterId = 97001

function visit(patient: DemoPatient, days: number, hour: number, minute: number, status: EncounterStatus | null, n: number): Visit {
  const service = serviceFor(patient, n)
  return {
    appointmentId: nextAppointmentId++,
    encounterId: status ? nextEncounterId++ : null,
    patient,
    date: demoDate(days),
    time: time(hour, minute),
    createdAt: demoTimestamp(days > 0 ? -3 : days, Math.max(8, hour - 1), minute),
    activityAt: demoTimestamp(Math.min(days, 0), hour, Math.min(59, minute + 20)),
    serviceId: service.id,
    status,
    provider: status && status !== 'appointment_initiated' ? providerFor(patient, n) : null,
  }
}

const TODAY_STATUSES: EncounterStatus[] = [
  'appointment_initiated',
  'provider_assigned',
  'vitals_assessed',
  'in_consultation',
  'consultation_concluded',
  'final_review',
  'provider_assigned',
  'vitals_assessed',
  'appointment_initiated',
  'in_consultation',
]

/** Today's board plus two visits left open from yesterday. */
export const ACTIVE_VISITS: Visit[] = [
  ...TODAY_STATUSES.map((status, i) => visit(DEMO_PATIENTS[i]!, 0, 8 + Math.floor(i / 2), (i % 2) * 30, status, i)),
  visit(DEMO_PATIENTS[10]!, -1, 15, 30, 'final_review', 1),
  visit(DEMO_PATIENTS[11]!, -1, 16, 0, 'consultation_concluded', 0),
]

/** Completed history: one to four visits per patient over the last four months. */
export const PAST_VISITS: Visit[] = DEMO_PATIENTS.flatMap((patient, i) =>
  Array.from({ length: (i % 4) + 1 }, (_, n) =>
    visit(patient, -(2 + ((i * 3 + n * 29) % 118)), 8 + ((i + n) % 9), ((i + n) % 4) * 15, 'completed', n)
  )
)

/** Booked ahead: appear on the Appointments page, not on the board. */
export const FUTURE_VISITS: Visit[] = DEMO_PATIENTS.slice(12, 20).map((patient, i) =>
  visit(patient, 1 + ((i * 3) % 21), 9 + (i % 7), (i % 2) * 30, null, i)
)

// ── Demo-mode changes (lib/demo/store.ts) ───────────────────────────────────

/**
 * A visit created in demo mode (nurse walk-in, patient registration, assigning a
 * provider to a booked-ahead appointment), stored under kind 'encounters'. The
 * encounter detail fixtures read the same rows, so a created visit opens too.
 */
export type DemoEncounterRow = {
  id: number
  appointment_id: number
  patient_id: number
  location_id: number
  doctor_id: number | null
  status: EncounterStatus
  service_id: number
  appointment_date: string
  appointment_time: string
  onsite_type: 'onsite' | 'telemedicine'
  pharmacy_id: number | null
  chief_complaint: string | null
  /** The walk-in intake form as sent, if any. */
  intake: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

/** Fixture patients plus patients registered in demo mode (kind 'patients'). */
export function livePatients(): DemoPatient[] {
  return [...DEMO_PATIENTS, ...added<DemoPatient>('patients')]
}

export const providerByDoctorId = (doctorId: number | null | undefined): DemoStaff | null =>
  doctorId == null ? null : DEMO_STAFF.find((s) => s.doctor_id === doctorId) ?? null

/**
 * A fixture visit with demo-mode edits applied: date/time changes on its
 * appointment (kind 'appointments', keyed by appointment id) and status or
 * provider changes on its encounter (kind 'encounters', keyed by encounter id).
 */
function withChanges(v: Visit): Visit {
  const appt = patch('appointments', v.appointmentId)
  const enc = v.encounterId != null ? patch('encounters', v.encounterId) : undefined
  if (!appt && !enc) return v
  const next = { ...v }
  if (typeof appt?.appointment_date === 'string') next.date = appt.appointment_date
  if (typeof appt?.appointment_time === 'string') next.time = appt.appointment_time
  if (typeof enc?.status === 'string') next.status = enc.status as EncounterStatus
  if (enc && 'doctor_id' in enc) next.provider = providerByDoctorId(enc.doctor_id as number | null)
  const touched = [enc?.updated_at, appt?.updated_at].filter((t): t is string => typeof t === 'string').sort().pop()
  if (touched) next.activityAt = touched
  return next
}

function visitFromRow(row: DemoEncounterRow, patients: DemoPatient[]): Visit | null {
  const patient = patients.find((p) => p.id === row.patient_id)
  if (!patient) return null
  return {
    appointmentId: row.appointment_id,
    encounterId: row.id,
    patient,
    date: row.appointment_date,
    time: row.appointment_time,
    createdAt: row.created_at,
    activityAt: row.updated_at,
    serviceId: row.service_id,
    status: row.status,
    provider: providerByDoctorId(row.doctor_id),
  }
}

/**
 * Every visit as demo mode currently sees it: fixture visits with their edits,
 * minus appointments that a created encounter now stands for, plus created visits.
 */
export function liveVisits(): Visit[] {
  const created = added<DemoEncounterRow>('encounters')
  const replaced = new Set(created.map((r) => r.appointment_id))
  const patients = livePatients()
  return [
    ...[...ACTIVE_VISITS, ...PAST_VISITS, ...FUTURE_VISITS].filter((v) => !replaced.has(v.appointmentId)).map(withChanges),
    ...created.map((r) => visitFromRow(r, patients)).filter((v): v is Visit => v != null),
  ]
}

/** Today's board, as `isFlowboardActiveRow`: dated today or earlier and not completed. */
export const liveActiveVisits = () => {
  const today = demoDate(0)
  return liveVisits().filter((v) => v.date <= today && v.status !== 'completed')
}

/** Booked ahead (Appointments tab), as `isFutureFlowboardRow`: dated after today. */
export const liveFutureVisits = () => {
  const today = demoDate(0)
  return liveVisits().filter((v) => v.date > today)
}

/** Everything up to today: the visit history lists and counts draw from these. */
export const liveVisitsToDate = () => {
  const today = demoDate(0)
  return liveVisits().filter((v) => v.date <= today)
}

export function flowboardRow(v: Visit): FlowboardRow {
  const location = demoLocation(v.patient.location_id)
  const service = DEMO_SERVICES.find((s) => s.id === v.serviceId)!
  return {
    id: v.appointmentId,
    patient_id: v.patient.id,
    appointment_date: v.date,
    appointment_time: v.time,
    onsite_type: v.serviceId === 9203 ? 'telemedicine' : 'onsite',
    service_id: v.serviceId,
    service_title_en: service.title,
    service_title_es: SERVICE_TITLE_ES[v.serviceId] ?? null,
    location_tenant_id: location.tenant_id,
    created_at: v.createdAt,
    activity_at: v.activityAt,
    location_id: location.id,
    location_title: location.title,
    encounter_status: v.status,
    encounter_id: v.encounterId,
    ready_for_doctor_at: v.status === 'vitals_assessed' && v.serviceId === 9203 ? v.activityAt : null,
    assigned_doctor: v.provider
      ? { id: v.provider.doctor_id!, full_name: v.provider.full_name, email: v.provider.email }
      : undefined,
    patient: {
      id: v.patient.id,
      first_name: v.patient.first_name,
      last_name: v.patient.last_name,
      email: v.patient.email,
      phone: v.patient.phone,
      date_of_birth: v.patient.date_of_birth,
      location_id: v.patient.location_id,
      created_by_source: v.patient.id % 3 === 0 ? 'Direct' : 'QR',
    },
  }
}

export const byActivityDesc = (a: { activity_at: string }, b: { activity_at: string }) => b.activity_at.localeCompare(a.activity_at)

function locationFilter(url: URL): Set<number> | null {
  const ids = [...url.searchParams.getAll('location_id'), ...(url.searchParams.get('location_ids')?.split(',') ?? [])]
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0)
  return ids.length ? new Set(ids) : null
}

// ── Prescription queue ──────────────────────────────────────────────────────

/** Same IDs and names as the Pharmacies page fixture in administration.ts. */
export const DEMO_PHARMACIES = [
  { id: 9601, name: 'Midtown Community Pharmacy', address: '1310 Elm St, Houston, TX 77002', phone: '(713) 555-0141', email: 'rx@midtownpharmacy.example.com' },
  { id: 9602, name: 'Heights Family Drug', address: '601 W 19th St, Houston, TX 77008', phone: '(713) 555-0142', email: 'orders@heightsdrug.example.com' },
  { id: 9604, name: 'Clear Lake Apothecary', address: '1020 NASA Pkwy, Houston, TX 77058', phone: '(281) 555-0144', email: 'refills@clearlakerx.example.com' },
]

export const MEDICATIONS = [
  { name: 'Amoxicillin', strength: '500 mg', sig: 'Take 1 capsule by mouth three times daily for 10 days', qty: '30', refills: 0 },
  { name: 'Lisinopril', strength: '10 mg', sig: 'Take 1 tablet by mouth once daily', qty: '90', refills: 3 },
  { name: 'Metformin', strength: '500 mg', sig: 'Take 1 tablet by mouth twice daily with meals', qty: '180', refills: 3 },
  { name: 'Ibuprofen', strength: '600 mg', sig: 'Take 1 tablet by mouth every 8 hours as needed for pain', qty: '20', refills: 0 },
  { name: 'Cetirizine', strength: '10 mg', sig: 'Take 1 tablet by mouth once daily', qty: '30', refills: 2 },
  { name: 'Isoniazid', strength: '300 mg', sig: 'Take 1 tablet by mouth once daily for 9 months', qty: '30', refills: 8 },
  { name: 'Atorvastatin', strength: '20 mg', sig: 'Take 1 tablet by mouth at bedtime', qty: '90', refills: 3 },
]

const pharmacyFor = (locationId: number) =>
  DEMO_PHARMACIES[locationId === 9103 ? 2 : locationId === 9102 ? 1 : 0]!

/** The 14 most recent finished visits were released to the queue; the 8 newest are still pending. */
export const QUEUE_ROWS: AdminPrescriptionReadyRow[] = (() => {
  const released = [...PAST_VISITS].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14)
  let id = 98001
  let rxId = 99001
  return released.flatMap((v, i) => {
    const location = demoLocation(v.patient.location_id)
    const pharmacy = pharmacyFor(location.id)
    const pending = i < 8
    const sentAt = `${v.date}T${String(Number(v.time.slice(0, 2)) + 7).padStart(2, '0')}:${v.time.slice(3, 5)}:00.000Z`
    const meds = [MEDICATIONS[i % MEDICATIONS.length]!, ...(i % 3 === 0 ? [MEDICATIONS[(i + 3) % MEDICATIONS.length]!] : [])]
    return meds.map((med) => ({
      id: id++,
      encounter_id: v.encounterId!,
      prescription_id: rxId++,
      patient_id: v.patient.id,
      pharmacy_id: pharmacy.id,
      sender_role: v.provider!.role,
      sender_name: v.provider!.full_name,
      admin_status: (pending ? 'pending' : 'sent_to_pharmacy') as AdminPrescriptionReadyRow['admin_status'],
      sent_to_admin_at: sentAt,
      admin_status_updated_at: pending ? null : sentAt.replace(/T(\d\d)/, (_, h: string) => `T${String(Math.min(23, Number(h) + 2)).padStart(2, '0')}`),
      admin_status_updated_by: pending ? null : '00000000-0000-4000-8000-0000000000ad',
      admin_status_updated_by_name: pending ? null : 'Jordan Avery',
      medication_name: med.name,
      strength: med.strength,
      dosage_instruction: med.sig,
      quantity: med.qty,
      refills: med.refills,
      patient_first_name: v.patient.first_name,
      patient_last_name: v.patient.last_name,
      patient_gender: v.patient.gender,
      encounter_code: `ENC-${v.appointmentId}-${v.encounterId}`,
      location_id: location.id,
      location_title: location.title,
      pharmacy_name: pharmacy.name,
      pharmacy_address: pharmacy.address,
      pharmacy_phone: pharmacy.phone,
      pharmacy_email: pharmacy.email,
    }))
  })
})()

/**
 * Queue rows with demo-mode changes: rows other demo writes add under kind 'queue'
 * (a prescription sent to the admin), and "send to pharmacy" status changes kept
 * per encounter under kind 'queue_status'.
 */
const queueRows = (): AdminPrescriptionReadyRow[] =>
  [...QUEUE_ROWS, ...added<AdminPrescriptionReadyRow>('queue')].map((r) => {
    const changed = patch('queue_status', r.encounter_id)
    return changed ? { ...r, ...changed } : r
  })

/** PATCH /api/admin/prescription-ready/encounter/:id — moves every row of the encounter. */
function setQueueStatus(encounterId: number, body: unknown) {
  const status = (body as { admin_status?: unknown } | null)?.admin_status
  if (status !== 'pending' && status !== 'sent_to_pharmacy') {
    return new Response(JSON.stringify({ error: 'Invalid admin status' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  }
  const rows = queueRows().filter((r) => r.encounter_id === encounterId)
  if (!rows.length) {
    return new Response(JSON.stringify({ error: 'No prescriptions in queue for this encounter' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  }
  const at = new Date().toISOString()
  const sent = status === 'sent_to_pharmacy'
  patchDemoRow('queue_status', encounterId, {
    admin_status: status,
    admin_status_updated_at: at,
    admin_status_updated_by: sent ? '00000000-0000-4000-8000-0000000000ad' : null,
    admin_status_updated_by_name: sent ? ADMIN_NAME : null,
  })
  return { success: true, encounter_id: encounterId, admin_status: status, updated_count: rows.length, admin_status_updated_at: at }
}

function prescriptionQueue(url: URL) {
  const sp = url.searchParams
  const status = sp.get('status')
  const date = sp.get('prescription_date')
  const gender = sp.get('gender')
  const pharmacyIds = new Set((sp.get('pharmacy_ids') ?? sp.get('pharmacy_id') ?? '').split(',').filter(Boolean).map(Number))
  const locationIds = new Set((sp.get('location_ids') ?? sp.get('location_id') ?? '').split(',').filter(Boolean).map(Number))
  const today = demoDate(0)

  const base = queueRows().filter((r) => {
    if ((status === 'pending' || status === 'sent_to_pharmacy') && r.admin_status !== status) return false
    if (date === 'today' && r.sent_to_admin_at.slice(0, 10) !== today) return false
    if (date === 'this_month' && r.sent_to_admin_at.slice(0, 7) !== today.slice(0, 7)) return false
    return true
  })
  const rows = base.filter((r) => {
    if ((gender === 'male' || gender === 'female') && r.patient_gender !== gender) return false
    if (pharmacyIds.size && !pharmacyIds.has(r.pharmacy_id!)) return false
    if (locationIds.size && !locationIds.has(r.location_id!)) return false
    return true
  })

  const pharmacies = DEMO_PHARMACIES.filter((p) => base.some((r) => r.pharmacy_id === p.id)).map(({ id, name }) => ({ id, name }))
  const locations = DEMO_LOCATIONS.filter((l) => base.some((r) => r.location_id === l.id)).map(({ id, title }) => ({ id, title }))
  return { rows, pharmacies, locations, totalCount: rows.length }
}

// ── Overview stats ──────────────────────────────────────────────────────────

export const ADMIN_NAME = 'Jordan Avery'

function adminStats() {
  const physicians = DEMO_STAFF.filter((s) => s.role !== 'nurse').length
  const logins = DEMO_STAFF.map((s, i) => ({
    user_name: s.full_name,
    user_email: s.email,
    user_role: s.role,
    created_at: demoTimestamp(-(i > 4 ? 1 : 0), 7 + (i % 5), (i * 13) % 60),
  }))
  const activity = [
    ['prescription_created', NP_PRIYA, 'prescription'],
    ['vitals_recorded', staff('a04'), 'encounter'],
    ['encounter_updated', DR_RUIZ, 'encounter'],
    ['patient_created', staff('a06'), 'patient'],
    ['appointment_created', staff('a05'), 'appointment'],
    ['encounter_viewed', DR_BELL, 'encounter'],
    ['document_uploaded', staff('a04'), 'patient_document'],
    ['prescription_updated', PA_RAVI, 'prescription'],
    ['patient_viewed', DR_RUIZ, 'patient'],
    ['vitals_recorded', staff('a05'), 'encounter'],
    ['user_updated', null, 'user'],
    ['encounter_created', staff('a06'), 'encounter'],
  ] as const
  return {
    totalUsers: DEMO_STAFF.length,
    doctors: physicians,
    nurses: DEMO_STAFF.length - physicians,
    totalAuditEvents: 18432,
    todayEvents: 214,
    totalLocations: DEMO_LOCATIONS.length,
    totalPatients: livePatients().length,
    patientsWithLocation: livePatients().length,
    patientsUnassigned: 0,
    totalAppointments: liveVisits().length,
    activeEncounters: liveActiveVisits().filter((v) => v.encounterId != null).length,
    totalPharmacies: DEMO_PHARMACIES.length,
    locationBreakdown: DEMO_LOCATIONS.map((l) => ({
      id: l.id,
      title: l.title,
      location_code: l.location_code,
      address: l.address,
      patientCount: livePatients().filter((p) => p.location_id === l.id).length,
      staffCount: DEMO_STAFF.filter((s) => s.location_ids.includes(l.id)).length,
    })),
    recentLogins: logins.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    recentActivity: activity.map(([action, who, resource], i) => ({
      action,
      user_name: who?.full_name ?? ADMIN_NAME,
      user_email: who?.email ?? 'jordan.avery@sunrise.example.com',
      resource_type: resource,
      created_at: demoTimestamp(0, 16 - Math.floor(i / 2), 50 - (i % 2) * 25),
    })),
  }
}

// ── Patient history ─────────────────────────────────────────────────────────

function patientsHistory() {
  const visits = liveVisitsToDate()
  const rows = livePatients().map((p, i) => {
    const mine = visits.filter((v) => v.patient.id === p.id)
    const last = mine.map((v) => `${v.date}T${v.time}`).sort().pop() ?? null
    const first = mine.map((v) => v.date).sort()[0] ?? demoDate(-30)
    return {
      id: p.id,
      first_name: p.first_name,
      last_name: p.last_name,
      email: p.email,
      phone: p.phone,
      date_of_birth: p.date_of_birth,
      gender: p.gender,
      created_at: `${first}T14:00:00.000Z`,
      created_by_source: i % 3 === 0 ? 'Direct' : 'QR',
      encounter_count: mine.filter((v) => v.encounterId != null).length,
      last_visit: last ? `${last}.000Z` : null,
    }
  })
  rows.sort((a, b) => (b.last_visit ?? b.created_at).localeCompare(a.last_visit ?? a.created_at))
  return { rows, total: rows.length }
}

// ── I-693 workflow ──────────────────────────────────────────────────────────

const I693_COLOR: Record<ImmigrationWorkflowStatus, ImmigrationStatusColor> = {
  incomplete: 'red',
  ready_review: 'yellow',
  completed: 'green',
  doctor_reviewed: 'purple',
  delivered: 'blue',
}

const I693_PLAN: Array<{ status: ImmigrationWorkflowStatus; missing: string[]; form: string | null }> = [
  { status: 'incomplete', missing: ['tb_lab', 'xray'], form: 'draft' },
  { status: 'incomplete', missing: ['vaccine_record'], form: 'ai_filled' },
  { status: 'incomplete', missing: ['intake', 'tb_lab', 'vaccine_record'], form: null },
  { status: 'ready_review', missing: ['md_signature'], form: 'ai_filled' },
  { status: 'ready_review', missing: ['md_signature'], form: 'reviewed' },
  { status: 'completed', missing: ['delivery'], form: 'reviewed' },
  { status: 'doctor_reviewed', missing: ['delivery'], form: 'reviewed' },
  { status: 'doctor_reviewed', missing: ['delivery'], form: 'exported' },
  { status: 'delivered', missing: [], form: 'exported' },
  { status: 'delivered', missing: [], form: 'exported' },
]

export function i693Cases(url: URL) {
  const immigrationVisits = [...ACTIVE_VISITS, ...PAST_VISITS]
    .filter((v) => v.serviceId === 9201 && v.encounterId != null)
    .sort((a, b) => b.date.localeCompare(a.date))
  const filter = locationFilter(url)
  const data = I693_PLAN.flatMap((plan, i) => {
    const v = immigrationVisits[i % immigrationVisits.length]
    if (!v) return []
    const location = demoLocation(v.patient.location_id)
    if (filter && !filter.has(location.id)) return []
    const updatedAt = demoTimestamp(-Math.min(i, 9), 11 + (i % 5), (i * 7) % 60)
    const signer = v.provider?.role === 'doctor' ? v.provider : DR_RUIZ
    const c: ImmigrationCaseRow = {
      id: 9501 + i,
      patient_id: v.patient.id,
      encounter_id: v.encounterId! + (i >= immigrationVisits.length ? 500 : 0),
      status: plan.status,
      status_color: I693_COLOR[plan.status],
      missing_items: plan.missing,
      is_lab_complete: !plan.missing.includes('tb_lab') && !plan.missing.includes('xray'),
      is_vaccine_complete: !plan.missing.includes('vaccine_record'),
      is_intake_complete: !plan.missing.includes('intake'),
      is_md_signed: !plan.missing.includes('md_signature') && plan.status !== 'incomplete',
      is_delivered: plan.status === 'delivered',
      delivery_type: plan.status === 'delivered' ? (i % 2 ? 'sealed_envelope' : 'mail') : null,
      delivery_date: plan.status === 'delivered' ? demoDate(-i) : null,
      notes: null,
      status_updated_by: signer.uid,
      status_updated_by_name: plan.status === 'incomplete' ? staff('a04').full_name : signer.full_name,
      status_updated_at: updatedAt,
      closed_at: null,
      closed_by: null,
      closed_by_name: null,
      created_at: `${v.date}T14:00:00.000Z`,
      updated_at: updatedAt,
    }
    return [{
      encounter_id: c.encounter_id,
      patient_id: v.patient.id,
      patient_name: demoFullName(v.patient),
      appointment_date: v.date,
      appointment_time: v.time,
      location_id: location.id,
      location_title: location.title,
      i693_status: plan.form,
      case: c,
    }]
  })
  return { data, count: data.length }
}

// ── Compliance (NP/PA physician review) ─────────────────────────────────────

export const COMPLAINTS = ['Persistent cough', 'Follow-up blood pressure', 'Seasonal allergies', 'Lower back pain', 'Annual physical', 'Sore throat', 'Medication refill', 'Headache for 3 days']

export type ReviewRow = {
  id: number
  encounterId: number
  appointmentId: number
  patient: DemoPatient
  provider: DemoStaff
  at: Date
  status: 'pending' | 'physician_signed'
  reviewedAt: Date | null
  complaint: string
}

/** Every NP/PA encounter over the last ~70 days; 10% must be signed off by a physician. */
export const REVIEW_ROWS: ReviewRow[] = (() => {
  const rows: ReviewRow[] = []
  const now = new Date()
  let id = 9601
  for (let day = 0; day < 70; day++) {
    const date = new Date(now)
    date.setDate(now.getDate() - day)
    if (date.getDay() === 0) continue
    for (const [provider, perDay, signEvery] of [[NP_PRIYA, 3, 9], [PA_RAVI, 2, 13]] as const) {
      for (let n = 0; n < perDay; n++) {
        const patients = DEMO_PATIENTS.filter((p) => provider.location_ids.includes(p.location_id))
        const patient = patients[(day * perDay + n) % patients.length]!
        const at = new Date(date)
        at.setHours(9 + n * 2, (day * 7) % 60, 0, 0)
        const signed = day > 0 && (day * perDay + n) % signEvery === 0
        const reviewedAt = signed ? new Date(at.getTime() + 26 * 3600 * 1000) : null
        rows.push({
          id: id++,
          encounterId: 97800 + rows.length,
          appointmentId: 96800 + rows.length,
          patient,
          provider,
          at,
          status: signed ? 'physician_signed' : 'pending',
          reviewedAt,
          complaint: COMPLAINTS[(day + n) % COMPLAINTS.length]!,
        })
      }
    }
  }
  return rows
})()

const PRESETS: ComplianceDatePreset[] = ['today', 'last7', 'last30', 'thisMonth', 'lastMonth']
const roleLabel = (role: string) => (role === 'fnp' ? 'NP' : role === 'pa' ? 'PA' : 'MD')
const clinicOf = (r: ReviewRow) => demoLocation(r.patient.location_id).title
const daysSince = (d: Date) => Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000))
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
const spark = (values: number[]) => (values.length <= 7 ? (values.length ? values : [0]) : values.slice(-7))

function complianceDashboard(url: URL): ComplianceDashboardResponse | Response {
  const sp = url.searchParams
  const preset = sp.get('preset') as ComplianceDatePreset | null
  if (!preset || !PRESETS.includes(preset)) {
    return new Response(JSON.stringify({ error: 'Invalid preset' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
  }
  const provider = sp.get('provider') ?? '__all__'
  const clinic = sp.get('clinic') ?? '__all__'
  const status = sp.get('status') ?? 'all'
  const { start, end } = complianceDateRange(preset)
  const rows = REVIEW_ROWS.filter((r) => r.at >= start && r.at <= end)

  const allProviders: ComplianceProviderSummary[] = [NP_PRIYA, PA_RAVI]
    .map((p) => {
      const mine = rows.filter((r) => r.provider.uid === p.uid)
      const required = requiredReviewCount(mine.length)
      const reviewed = mine.filter((r) => r.status === 'physician_signed').length
      const pending = mine.filter((r) => r.status === 'pending')
      return {
        id: p.uid,
        name: p.full_name,
        role: roleLabel(p.role),
        clinic: demoLocation(p.location_ids[0]!).title,
        total: mine.length,
        required,
        reviewed,
        pending: pending.length,
        overdue: pending.filter((r) => daysSince(r.at) > 7).length,
        compliance: reviewPercentage(reviewed, required),
        avatar: initials(p.full_name),
      }
    })
    .filter((p) => p.total > 0)
    .sort((a, b) => a.name.localeCompare(b.name))

  const providers = allProviders.filter((p) => {
    if (provider !== '__all__' && p.name !== provider) return false
    if (clinic !== '__all__' && p.clinic !== clinic) return false
    if (status === 'compliant') return p.compliance >= 90
    if (status === 'warning') return p.compliance >= 70 && p.compliance < 90
    if (status === 'critical') return p.compliance < 70
    return true
  })

  const sum = (key: 'total' | 'required' | 'reviewed' | 'pending' | 'overdue') => providers.reduce((s, p) => s + p[key], 0)
  const kpi = {
    total: sum('total'),
    required: sum('required'),
    reviewed: sum('reviewed'),
    remaining: remainingReviewCount(sum('required'), sum('reviewed')),
    compliance: reviewPercentage(sum('reviewed'), sum('required')),
    pending: sum('pending'),
    overdue: sum('overdue'),
  }

  const trend: ComplianceDashboardResponse['trend'] = []
  const cursor = new Date(start)
  cursor.setHours(0, 0, 0, 0)
  while (cursor <= end) {
    const dayEnd = new Date(cursor)
    dayEnd.setHours(23, 59, 59, 999)
    const dayRows = rows.filter((r) => r.at >= cursor && r.at <= dayEnd)
    const reviewed = dayRows.filter((r) => r.reviewedAt && r.reviewedAt >= cursor && r.reviewedAt <= dayEnd).length
    const required = requiredReviewCount(dayRows.length)
    trend.push({ date: formatTrendDate(cursor.toISOString()), reviewed, required, compliance: reviewPercentage(reviewed, required) })
    cursor.setDate(cursor.getDate() + 1)
  }

  const weeks = new Map<string, number>()
  for (const r of rows) {
    if (!r.reviewedAt) continue
    const weekStart = new Date(r.reviewedAt)
    weekStart.setDate(weekStart.getDate() - weekStart.getDay())
    const key = weekStart.toISOString().slice(0, 10)
    weeks.set(key, (weeks.get(key) ?? 0) + 1)
  }
  const velocity = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-8).map(([, reviews], i) => ({ week: `Wk ${i + 1}`, reviews }))

  const pending: CompliancePendingReview[] = rows
    .filter((r) => r.status === 'pending')
    .filter((r) => (provider === '__all__' || r.provider.full_name === provider) && (clinic === '__all__' || clinicOf(r) === clinic))
    .map((r): CompliancePendingReview => {
      const days = daysSince(r.at)
      return {
        id: String(r.id),
        reviewId: r.id,
        encounterId: `ENC-${r.appointmentId}-${r.encounterId}`,
        encounterIdNum: r.encounterId,
        patientIdNum: r.patient.id,
        patient: demoFullName(r.patient),
        patientId: r.patient.patient_code,
        provider: r.provider.full_name,
        clinic: clinicOf(r),
        encounterDate: r.at.toISOString().slice(0, 10),
        daysPending: days,
        status: days > 7 ? 'overdue' : 'pending',
        riskScore: Math.min(10, parseFloat((days * 1.15).toFixed(1))),
        dob: r.patient.date_of_birth,
        chiefComplaint: r.complaint,
        soap: { subjective: '', objective: '', assessment: '', plan: '' },
        diagnoses: [],
        medications: [],
        orders: [],
      }
    })
    .sort((a, b) => b.daysPending - a.daysPending)

  return {
    kpi,
    providers,
    pending,
    trend,
    velocity,
    filterOptions: {
      providers: allProviders.map((p) => p.name).sort(),
      clinics: [...new Set(allProviders.map((p) => p.clinic))].sort(),
    },
    sparklines: {
      total: spark(trend.map((t) => t.reviewed + t.required)),
      required: spark(trend.map((t) => t.required)),
      reviewed: spark(trend.map((t) => t.reviewed)),
      remaining: spark(trend.map((t) => Math.max(0, t.required - t.reviewed))),
      compliance: spark(trend.map((t) => t.compliance)),
      overdue: spark([kpi.overdue]),
    },
  }
}

export const SOAP_BY_COMPLAINT: Record<string, { assessment: string; plan: string; icd: [string, string] }> = {
  'Persistent cough': { assessment: 'Acute bronchitis, likely viral.', plan: 'Supportive care, fluids, honey for cough. Return if fever or shortness of breath.', icd: ['J20.9', 'Acute bronchitis, unspecified'] },
  'Follow-up blood pressure': { assessment: 'Essential hypertension, improving on current regimen.', plan: 'Continue lisinopril 10 mg daily. Home BP log. Recheck in 3 months.', icd: ['I10', 'Essential (primary) hypertension'] },
  'Seasonal allergies': { assessment: 'Allergic rhinitis due to pollen.', plan: 'Cetirizine 10 mg daily. Saline rinses.', icd: ['J30.1', 'Allergic rhinitis due to pollen'] },
  'Lower back pain': { assessment: 'Mechanical low back pain without red flags.', plan: 'Ibuprofen 600 mg as needed, stretching program, heat.', icd: ['M54.50', 'Low back pain, unspecified'] },
  'Annual physical': { assessment: 'Healthy adult, routine exam.', plan: 'Age-appropriate screening labs. Return in 12 months.', icd: ['Z00.00', 'Encounter for general adult medical examination'] },
  'Sore throat': { assessment: 'Viral pharyngitis; rapid strep negative.', plan: 'Salt-water gargles, analgesics as needed.', icd: ['J02.9', 'Acute pharyngitis, unspecified'] },
  'Medication refill': { assessment: 'Type 2 diabetes, stable.', plan: 'Refill metformin 500 mg twice daily. A1c next visit.', icd: ['E11.9', 'Type 2 diabetes mellitus without complications'] },
  'Headache for 3 days': { assessment: 'Tension-type headache.', plan: 'Hydration, sleep hygiene, ibuprofen as needed. Return if worsening.', icd: ['G44.209', 'Tension-type headache, unspecified'] },
}

function complianceReview(encounterId: number): ComplianceReviewDetail | Response {
  const r = REVIEW_ROWS.find((row) => row.encounterId === encounterId)
  if (!r) return new Response(JSON.stringify({ error: 'Review not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  const soap = SOAP_BY_COMPLAINT[r.complaint]!
  return {
    reviewId: r.id,
    encounterId: r.encounterId,
    encounterCode: `ENC-${r.appointmentId}-${r.encounterId}`,
    reviewStatus: r.status,
    notes: null,
    findings: null,
    patient: {
      name: demoFullName(r.patient),
      patientCode: r.patient.patient_code,
      dob: r.patient.date_of_birth,
      chiefComplaint: r.complaint,
    },
    provider: r.provider.full_name,
    clinic: clinicOf(r),
    encounterDate: r.at.toISOString().slice(0, 10),
    soap: {
      subjective: `${r.patient.first_name} presents with ${r.complaint.toLowerCase()}. No known drug allergies.`,
      objective: 'BP 128/82, HR 76, Temp 98.4 °F, SpO2 98% RA. Alert and oriented, no acute distress.',
      assessment: soap.assessment,
      plan: soap.plan,
    },
    diagnoses: [{ id: r.id, icdCode: soap.icd[0], description: soap.icd[1], addedBy: r.provider.full_name }],
    medications: [],
    orders: r.complaint === 'Annual physical' ? [{ product: 'Comprehensive metabolic panel', qty: 1, addedBy: r.provider.full_name }] : [],
  }
}

// ── Routes ──────────────────────────────────────────────────────────────────

export const CLINICAL_DEMO_ROUTES: DemoRoute[] = [
  { path: /^\/api\/admin\/stats$/, respond: () => adminStats() },
  { path: /^\/api\/admin\/prescription-ready$/, respond: ({ url }) => prescriptionQueue(url) },
  {
    method: 'PATCH',
    path: /^\/api\/admin\/prescription-ready\/encounter\/(\d+)$/,
    respond: ({ params, body }) => setQueueStatus(Number(params[0]), body),
  },
  {
    path: /^\/api\/admin\/flowboard$/,
    respond: () => ({
      data: liveActiveVisits().map(flowboardRow).sort(byActivityDesc),
      locations: DEMO_LOCATIONS.filter((l) => l.is_active).map(({ id, title }) => ({ id, title })),
    }),
  },
  { path: /^\/api\/admin\/patients-history$/, respond: () => patientsHistory() },
  {
    path: /^\/api\/clinical\/flowboard$/,
    respond: ({ url }) => {
      const filter = locationFilter(url)
      const visits = url.searchParams.get('scope') === 'future' ? liveFutureVisits() : liveActiveVisits()
      return { data: visits.map(flowboardRow).filter((r) => !filter || filter.has(r.location_id!)).sort(byActivityDesc) }
    },
  },
  { path: /^\/api\/i693\/cases$/, respond: ({ url }) => i693Cases(url) },
  { path: /^\/api\/compliance$/, respond: ({ url }) => complianceDashboard(url) },
  { path: /^\/api\/compliance\/reviews\/(\d+)$/, respond: ({ params }) => complianceReview(Number(params[0])) },
]
