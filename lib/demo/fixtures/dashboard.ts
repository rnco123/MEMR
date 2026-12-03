import { getDemoRole, type DemoRequest, type DemoRoute } from '@/lib/demo/demo-mode'
import type { UpcomingAppointmentRow } from '@/lib/clinical/load-upcoming-appointments'
import type { AvailableDoctorRow } from '@/lib/doctors/load-available-doctors'
import type { PharmacyRecord } from '@/lib/pharmacies/normalize'
import {
  DEMO_LOCATIONS,
  DEMO_ROLE_STAFF_UID,
  DEMO_SERVICES,
  DEMO_STAFF,
  demoDate,
  demoTimestamp,
  type DemoPatient,
} from '@/lib/demo/fixtures/base'
import {
  CLINICAL_DEMO_ROUTES,
  MEDICATIONS,
  byActivityDesc,
  flowboardRow,
  liveActiveVisits,
  liveFutureVisits,
  livePatients,
  liveVisits,
  liveVisitsToDate,
  type DemoEncounterRow,
  type Visit,
} from '@/lib/demo/fixtures/clinical'
import { addDemoRow, added, nextDemoId, patch, patchDemoRow } from '@/lib/demo/store'
import type { SupportTicket, TicketMessage, TicketPriority } from '@/lib/support/types'
import { ADMINISTRATION_DEMO_ROUTES, PHARMACIES } from '@/lib/demo/fixtures/administration'

/**
 * Fixtures for the doctor and nurse dashboard (/dashboard/**). The demo doctor is
 * Dr. Elena Ruiz and the demo nurse is Carmen Ortiz, RN; both work at Sunrise
 * Midtown and Heights, so lists are scoped to those clinics the way the real
 * routes scope them. Patients, appointments and encounters are the same ones the
 * admin fixtures use, so IDs match across every page.
 *
 * Routes shared with the admin pages (/api/clinical/flowboard, /api/support/tickets)
 * answer exactly as the admin fixtures do while the demo role is admin.
 */

// ── Who the demo user is ─────────────────────────────────────────────────────

const DEMO_DOCTOR = DEMO_STAFF.find((s) => s.uid === DEMO_ROLE_STAFF_UID.doctor)!
const DEMO_NURSE = DEMO_STAFF.find((s) => s.uid === DEMO_ROLE_STAFF_UID.nurse)!

function currentStaff() {
  const role = getDemoRole()
  return role === 'doctor' ? DEMO_DOCTOR : role === 'nurse' ? DEMO_NURSE : null
}

/**
 * Locations the request may see: the staff member's clinics, narrowed by
 * `location_id`. Null means unrestricted (admin); an empty set means the
 * requested clinic is outside the user's scope, as `parseLocationFilter` does.
 */
function scopeLocations(url: URL): Set<number> | null {
  const staff = currentStaff()
  const requested = Number(url.searchParams.get('location_id'))
  const hasFilter = Number.isInteger(requested) && requested > 0
  if (!staff) return hasFilter ? new Set([requested]) : null
  if (hasFilter) return new Set(staff.location_ids.includes(requested) ? [requested] : [])
  return new Set(staff.location_ids)
}

const inScope = (scope: Set<number> | null, locationId: number) => !scope || scope.has(locationId)

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Answers with the first route in `routes` that matches, as if this route did not exist. */
function delegate(routes: DemoRoute[], req: DemoRequest): unknown {
  for (const route of routes) {
    if ((route.method ?? 'GET') !== req.method) continue
    const match = route.path.exec(req.url.pathname)
    if (match) return route.respond({ ...req, params: match.slice(1) })
  }
  return json({ error: 'Not found' }, 404)
}

// ── Patient search (name, email, phone digits, date of birth, id) ────────────

function matchesSearch(p: DemoPatient, raw: string): boolean {
  const tokens = raw.toLowerCase().split(/[\s,]+/).filter(Boolean)
  const digits = p.phone.replace(/\D/g, '')
  const [y, m, d] = p.date_of_birth.split('-')
  const dobForms = [p.date_of_birth, `${m}/${d}/${y}`, `${Number(m)}/${Number(d)}/${y}`]
  return tokens.every((tok) => {
    const tokDigits = tok.replace(/\D/g, '')
    return (
      p.first_name.toLowerCase().includes(tok) ||
      p.last_name.toLowerCase().includes(tok) ||
      p.email.toLowerCase().includes(tok) ||
      String(p.id) === tok ||
      p.patient_code.toLowerCase() === tok ||
      dobForms.some((f) => f === tok) ||
      (tokDigits.length >= 3 && tokDigits === tok.replace(/[-()\s.]/g, '') && digits.includes(tokDigits))
    )
  })
}

// ── Flowboard (doctor, nurse and future scopes) ──────────────────────────────

/**
 * Mirrors `buildFlowboardRows`: doctors see only their own encounters on the live
 * board; nurses see every visit at their clinics; booked-ahead visits (scope=future)
 * are listed for the whole clinic.
 */
function clinicalFlowboard(req: DemoRequest) {
  const staff = currentStaff()
  if (!staff) return delegate(CLINICAL_DEMO_ROUTES, req)

  const { url } = req
  const scope = scopeLocations(url)
  const future = url.searchParams.get('scope') === 'future'
  const modeParam = url.searchParams.get('mode')
  const mode = modeParam === 'nurse' || modeParam === 'doctor' ? modeParam : getDemoRole()
  if (mode === 'doctor' && staff !== DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  if (mode === 'nurse' && staff !== DEMO_NURSE) return json({ error: 'Forbidden' }, 403)

  const visits = (future ? liveFutureVisits() : liveActiveVisits()).filter((v) => {
    if (!inScope(scope, v.patient.location_id)) return false
    if (!future && mode === 'doctor') return v.provider?.doctor_id === staff.doctor_id
    return true
  })
  return { data: visits.map(flowboardRow).sort(byActivityDesc) }
}

// ── Home page ────────────────────────────────────────────────────────────────

const CONSULTATION_DONE = new Set(['consultation_concluded', 'final_review', 'completed'])

function clinicalStats(url: URL) {
  const staff = currentStaff()
  const scope = scopeLocations(url)
  if (scope && scope.size === 0) return { totalPatients: 0, totalConsultations: 0 }
  const patientIds = new Set(livePatients().filter((p) => inScope(scope, p.location_id)).map((p) => p.id))
  const encounters = liveVisitsToDate().filter((v) => v.encounterId != null && patientIds.has(v.patient.id))
  const totalConsultations =
    staff === DEMO_DOCTOR
      ? encounters.filter((v) => v.provider?.doctor_id === staff.doctor_id && CONSULTATION_DONE.has(v.status!)).length
      : staff === DEMO_NURSE
        ? encounters.length
        : 0
  return { totalPatients: patientIds.size, totalConsultations }
}

/** Mirrors `loadUpcomingAppointmentsForDoctor`: the doctor's next five visits from today. */
function upcomingAppointments() {
  const staff = currentStaff()
  if (staff !== DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const today = demoDate(0)
  const data: UpcomingAppointmentRow[] = liveVisits()
    .filter((v) => v.provider?.doctor_id === staff.doctor_id && v.date >= today && v.status !== 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
    .slice(0, 5)
    .map((v) => ({
      id: String(v.appointmentId),
      appointment_date: v.date,
      appointment_time: v.time,
      onsite_type: v.serviceId === 9203 ? 'telemedicine' : 'onsite',
      encounter_id: v.encounterId,
      status: v.status ?? 'scheduled',
      patient: { first_name: v.patient.first_name, last_name: v.patient.last_name },
    }))
  return { data }
}

/** The availability switch on the doctor home page, kept in the demo store (kind 'doctor_availability'). */
function myAvailability() {
  const saved = patch('doctor_availability', DEMO_DOCTOR.doctor_id!)
  return {
    is_available: typeof saved?.is_available === 'boolean' ? saved.is_available : true,
    updated_at: typeof saved?.updated_at === 'string' ? saved.updated_at : demoTimestamp(0, 8, 0),
  }
}

function availability(url: URL) {
  const requested = url.searchParams.get('doctor_id')
  const doctor = requested ? DEMO_STAFF.find((s) => s.uid === requested && s.doctor_id != null) : currentStaff() === DEMO_DOCTOR ? DEMO_DOCTOR : null
  if (!doctor) return { data: { doctor_id: null, is_available: false, updated_at: null } }
  const isMe = doctor === DEMO_DOCTOR
  return {
    data: {
      doctor_id: doctor.doctor_id,
      is_available: isMe ? myAvailability().is_available : doctor.uid !== DEMO_STAFF[1]!.uid,
      updated_at: isMe ? myAvailability().updated_at : demoTimestamp(0, 8, 30),
    },
  }
}

function toggleAvailability(body: unknown) {
  if (currentStaff() !== DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const next = (body as { is_available?: unknown } | null)?.is_available
  const is_available = typeof next === 'boolean' ? next : !myAvailability().is_available
  const updated_at = new Date().toISOString()
  patchDemoRow('doctor_availability', DEMO_DOCTOR.doctor_id!, { is_available, updated_at })
  return { success: true, data: { doctor_id: DEMO_DOCTOR.doctor_id, is_available, updated_at } }
}

// ── Nurse flowboard: providers to assign ─────────────────────────────────────

const SPECIALTY: Record<string, string> = { doctor: 'Family Medicine', fnp: 'Family Nurse Practitioner', pa: 'Physician Assistant' }

/** Mirrors `loadAvailableDoctors`: available providers who share one of the nurse's clinics. */
function availableDoctors() {
  const staff = currentStaff()
  if (staff === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const data: AvailableDoctorRow[] = DEMO_STAFF.filter((s) => s.doctor_id != null)
    .filter((s) => !staff || s.location_ids.some((id) => staff.location_ids.includes(id)))
    .map((s) => ({
      id: s.doctor_id!,
      user_id: s.uid,
      full_name: s.full_name,
      email: s.email,
      specialty: SPECIALTY[s.role] ?? null,
      is_available: s === DEMO_DOCTOR ? myAvailability().is_available : true,
    }))
    .filter((d) => d.is_available)
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
  return { data }
}

// ── Patients ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 10
const createdAt = (p: DemoPatient) => `${demoDate(-140 + ((p.id * 7) % 60))}T15:00:00.000Z`
const source = (p: DemoPatient) => (p.id % 3 === 0 ? 'Direct' : 'QR')
const ALL_VISITS = (): Visit[] => liveVisitsToDate()

/** Mirrors /api/clinical/patients-history: 10 per page, search, gender and sort. */
function clinicalPatientsHistory(url: URL) {
  const sp = url.searchParams
  const page = Math.max(1, Number(sp.get('page') || '1'))
  const search = (sp.get('search') || '').trim()
  const gender = sp.get('gender') || 'all'
  const sort = sp.get('sort') || 'recent'
  const scope = scopeLocations(url)
  if (scope && scope.size === 0) return { rows: [], total: 0, page }

  const visits = ALL_VISITS()
  const rows = livePatients().filter((p) => inScope(scope, p.location_id))
    .filter((p) => !search || matchesSearch(p, search))
    .filter((p) => gender === 'all' || p.gender === gender)
    .map((p) => {
      const mine = visits.filter((v) => v.patient.id === p.id)
      const last = mine.map((v) => `${v.date}T${v.time}`).sort().pop()
      const location = DEMO_LOCATIONS.find((l) => l.id === p.location_id)!
      return {
        id: p.id,
        first_name: p.first_name,
        last_name: p.last_name,
        email: p.email,
        phone: p.phone,
        date_of_birth: p.date_of_birth,
        gender: p.gender,
        created_at: createdAt(p),
        location_id: p.location_id,
        location_title: location.title,
        created_by_source: source(p),
        encounter_count: mine.filter((v) => v.encounterId != null).length,
        last_visit: last ? `${last}.000Z` : null,
      }
    })

  if (sort === 'visits') rows.sort((a, b) => b.encounter_count - a.encounter_count)
  else if (sort === 'recent') rows.sort((a, b) => (b.last_visit ?? b.created_at).localeCompare(a.last_visit ?? a.created_at))
  else rows.sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))

  const from = (page - 1) * PAGE_SIZE
  return { rows: rows.slice(from, from + PAGE_SIZE), total: rows.length, page, searchParse: search ? 'local' : null }
}

const STREETS = ['Elm St', 'Yale St', 'Westheimer Rd', 'Montrose Blvd', 'Shepherd Dr', 'Washington Ave']

/** Mirrors /api/nurse/patient-search: patients at the nurse's clinics, up to 50. */
function nursePatientSearch(url: URL) {
  if (currentStaff() === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const sp = url.searchParams
  const search = (sp.get('search') || '').trim()
  const dob = [sp.get('dob_year'), sp.get('dob_month'), sp.get('dob_day')].map((v) => (v || '').trim())
  const hasDob = dob.some(Boolean)
  const showAll = !search && !hasDob
  const scope = scopeLocations(url)
  if (scope && scope.size === 0) return { patients: [], showAll }

  const patients = livePatients().filter((p) => inScope(scope, p.location_id))
    .filter((p) => !search || matchesSearch(p, search))
    .filter((p) => {
      if (!hasDob) return true
      const [y, m, d] = p.date_of_birth.split('-').map(Number)
      return (!dob[0] || Number(dob[0]) === y) && (!dob[1] || Number(dob[1]) === m) && (!dob[2] || Number(dob[2]) === d)
    })
    .sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name))
    .slice(0, 50)
    .map((p) => ({
      id: p.id,
      first_name: p.first_name,
      last_name: p.last_name,
      email: p.email,
      phone: p.phone,
      date_of_birth: p.date_of_birth,
      gender: p.gender,
      street_address: `${100 + ((p.id * 37) % 8900)} ${STREETS[p.id % STREETS.length]}`,
      state: 'TX',
      zip_code: p.location_id === 9103 ? '77058' : p.location_id === 9102 ? '77007' : '77002',
      location_id: p.location_id,
      location_title: DEMO_LOCATIONS.find((l) => l.id === p.location_id)!.title,
      created_by_source: source(p),
    }))
  return { patients, searchParse: search ? 'local' : null, showAll }
}

// ── Lookups used by the nurse walk-in form and the encounter panels ──────────

const SERVICE_TITLE_ES: Record<number, string> = {
  9201: 'Examen médico de inmigración (I-693)',
  9202: 'Consulta de atención primaria',
  9203: 'Consulta por telemedicina',
  9204: 'Programa de pérdida de peso',
  9205: 'Análisis de laboratorio',
}

/** Raw pharmacy rows, as the `pharmacy` table stores them (street, city, state, zip). */
const PHARMACY_ROWS = PHARMACIES.map(([name, address, phone, email], i) => {
  const [street, city, stateZip] = address.split(',').map((s) => s.trim())
  const [state, zip] = (stateZip ?? '').split(/\s+/)
  return { id: 9601 + i, name, address: street!, city: city ?? null, state: state ?? null, zip_code: zip ?? null, phone, phone_number: phone, email, is_active: true }
})

function nurseWalkInOptions() {
  if (currentStaff() === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  return {
    services: DEMO_SERVICES.map((s) => ({ id: s.id, title_en: s.title, title_es: SERVICE_TITLE_ES[s.id] ?? null })).sort((a, b) =>
      a.title_en.localeCompare(b.title_en)
    ),
    pharmacies: [...PHARMACY_ROWS].sort((a, b) => a.name.localeCompare(b.name)),
  }
}

const zipMiles = (from: string | null, to: string | null) =>
  from && to ? Math.round(Math.abs(Number(from) - Number(to)) * 0.9 * 10) / 10 : null

/** Mirrors `loadActivePharmacyRegistry`: search, then nearest-first to the patient's ZIP. */
function pharmacyRegistry(url: URL) {
  const search = (url.searchParams.get('search') || '').trim().toLowerCase()
  const encounterId = Number(url.searchParams.get('encounter_id'))
  const visit = Number.isInteger(encounterId) ? ALL_VISITS().find((v) => v.encounterId === encounterId) : undefined
  const anchorZip = visit ? (visit.patient.location_id === 9103 ? '77058' : visit.patient.location_id === 9102 ? '77007' : '77002') : null

  const data: PharmacyRecord[] = PHARMACY_ROWS.filter(
    (p) =>
      !search ||
      [p.name, p.address, p.phone ?? '', p.email ?? ''].some((v) => v.toLowerCase().includes(search)) ||
      String(p.id) === search
  )
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({
      id: p.id,
      name: p.name,
      address: [p.address, p.city, p.state, p.zip_code].filter(Boolean).join(', '),
      phone: p.phone,
      email: p.email,
      distanceMiles: anchorZip ? zipMiles(anchorZip, p.zip_code) : null,
    }))
  if (anchorZip) data.sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity))
  return { data }
}

const DIAGNOSES: Array<{ id: number; icd_code: string; description: string }> = [
  ['E11.9', 'Type 2 diabetes mellitus without complications'],
  ['E78.5', 'Hyperlipidemia, unspecified'],
  ['E66.9', 'Obesity, unspecified'],
  ['I10', 'Essential (primary) hypertension'],
  ['J02.9', 'Acute pharyngitis, unspecified'],
  ['J06.9', 'Acute upper respiratory infection, unspecified'],
  ['J20.9', 'Acute bronchitis, unspecified'],
  ['J30.2', 'Other seasonal allergic rhinitis'],
  ['J45.909', 'Unspecified asthma, uncomplicated'],
  ['K21.9', 'Gastro-esophageal reflux disease without esophagitis'],
  ['M54.50', 'Low back pain, unspecified'],
  ['N39.0', 'Urinary tract infection, site not specified'],
  ['R05.9', 'Cough, unspecified'],
  ['R51.9', 'Headache, unspecified'],
  ['R50.9', 'Fever, unspecified'],
  ['R73.03', 'Prediabetes'],
  ['Z00.00', 'Encounter for general adult medical examination without abnormal findings'],
  ['Z02.89', 'Encounter for other administrative examinations'],
  ['Z11.1', 'Encounter for screening for respiratory tuberculosis'],
  ['Z23', 'Encounter for immunization'],
  ['Z22.7', 'Latent tuberculosis'],
  ['R76.11', 'Nonspecific reaction to tuberculin skin test without active tuberculosis'],
  ['F41.1', 'Generalized anxiety disorder'],
  ['G43.909', 'Migraine, unspecified, not intractable, without status migrainosus'],
].map(([icd_code, description], i) => ({ id: 93001 + i, icd_code: icd_code!, description: description! }))

function searchDiagnoses(url: URL) {
  const q = (url.searchParams.get('q') ?? '').replace(/[,()]/g, ' ').trim().toLowerCase()
  if (!q) return { diagnoses: [] }
  return {
    diagnoses: DIAGNOSES.filter((d) => d.icd_code.toLowerCase().includes(q) || d.description.toLowerCase().includes(q))
      .sort((a, b) => a.icd_code.localeCompare(b.icd_code))
      .slice(0, 20),
  }
}

/** Matches AI-suggested codes to the catalog (a lookup, so it is allowed in demo mode). */
function matchDiagnoses(body: unknown) {
  const suggestions = ((body as { suggestions?: unknown } | null)?.suggestions ?? []) as Array<{ code?: string; description?: string }>
  const seen = new Set<number>()
  const matches = suggestions
    .map((s) => {
      const code = (s.code ?? '').trim().toUpperCase()
      const words = (s.description ?? '').toLowerCase().split(/\W+/).filter((w) => w.length > 3)
      return (
        DIAGNOSES.find((d) => d.icd_code.toUpperCase() === code) ??
        DIAGNOSES.find((d) => words.length > 0 && words.every((w) => d.description.toLowerCase().includes(w))) ??
        null
      )
    })
    .filter((row): row is (typeof DIAGNOSES)[number] => {
      if (!row || seen.has(row.id)) return false
      seen.add(row.id)
      return true
    })
  return { matches }
}

const LABS: Array<[string, string, number]> = [
  ['Chemistry', 'Comprehensive Metabolic Panel (CMP)', 35],
  ['Chemistry', 'Hemoglobin A1c', 28],
  ['Chemistry', 'Lipid Panel', 30],
  ['Hematology', 'Complete Blood Count (CBC) with Differential', 25],
  ['Infectious Disease', 'QuantiFERON-TB Gold Plus', 85],
  ['Infectious Disease', 'Syphilis (RPR) with Reflex', 22],
  ['Infectious Disease', 'Gonorrhea / Chlamydia NAAT', 60],
  ['Urinalysis', 'Urinalysis with Microscopy', 18],
  ['Endocrine', 'Thyroid Stimulating Hormone (TSH)', 32],
]

const MEDS: Array<[string, string, number]> = [
  ['Vaccines', 'MMR (Measles, Mumps, Rubella)', 95],
  ['Vaccines', 'Tdap', 65],
  ['Vaccines', 'Varicella', 140],
  ['Vaccines', 'Influenza (seasonal)', 35],
  ['Vaccines', 'COVID-19 (2026–2027 formula)', 120],
  ['Weight Management', 'Semaglutide 0.25 mg weekly', 299],
  ['Weight Management', 'Phentermine 37.5 mg', 45],
  ['Injections', 'Vitamin B12 (cyanocobalamin) 1000 mcg', 25],
  ['Injections', 'Ceftriaxone 500 mg IM', 40],
]

const catalogProducts = () => ({
  labs: LABS.map(([category, product, price], i) => ({ id: 9701 + i, category, product, price })),
  medications: MEDS.map(([category, product, price], i) => ({ id: 9751 + i, category, product, price })),
})

// ── Doctor's prescriptions page ─────────────────────────────────────────────

/** Mirrors GET /api/prescriptions: everything the demo doctor prescribed, newest first. */
function doctorPrescriptions() {
  const staff = currentStaff()
  if (staff !== DEMO_DOCTOR) return json({ error: 'Physicians only' }, 403)
  let id = 99501
  const data = ALL_VISITS()
    .filter((v) => v.provider?.doctor_id === staff.doctor_id && (v.status === 'completed' || v.status === 'final_review'))
    .sort((a, b) => `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`))
    .flatMap((v, i) => {
      const meds = [MEDICATIONS[(v.patient.id + i) % MEDICATIONS.length]!, ...(i % 3 === 0 ? [MEDICATIONS[(v.patient.id + i + 2) % MEDICATIONS.length]!] : [])]
      const created = `${v.date}T${String(Number(v.time.slice(0, 2)) + 6).padStart(2, '0')}:${v.time.slice(3, 5)}:00.000Z`
      return meds.map((med, j) => ({
        id: id++,
        patient_id: v.patient.id,
        encounter_id: v.encounterId,
        medication_name: med.name,
        dosage: med.strength,
        instructions: med.sig,
        quantity: med.qty,
        refills: med.refills,
        status: v.status === 'final_review' ? 'recorded' : (i + j) % 9 === 4 ? 'cancelled' : 'sent',
        external_rx_id: v.status === 'completed' && (i + j) % 9 !== 4 ? `ERX-${v.encounterId}-${j + 1}` : null,
        notes: j === 0 && i % 4 === 1 ? 'Patient counseled on side effects.' : null,
        created_at: created,
        updated_at: created,
        patients: { first_name: v.patient.first_name, last_name: v.patient.last_name },
      }))
    })
  const patients = livePatients()
  const recorded = added<DemoRxRow>('prescriptions')
    .filter((rx) => rx.prescriber_doctor_id === staff.doctor_id)
    .map((rx) => {
      const p = patients.find((pt) => pt.id === rx.patient_id)
      return { ...rx, external_rx_id: null, patients: p ? { first_name: p.first_name, last_name: p.last_name } : null }
    })
  return { data: [...recorded.reverse(), ...data] }
}

// ── Demo-mode writes from the list screens (kept in lib/demo/store.ts) ───────

type Body = Record<string, unknown>
const asBody = (body: unknown): Body => (body && typeof body === 'object' && !Array.isArray(body) ? (body as Body) : {})
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null)
const nowIso = () => new Date().toISOString()
/** HH:MM or HH:MM:SS → HH:MM:SS, like the routes' `normalizeTime`. */
const timeOf = (v: unknown, fallback: string) => {
  const t = str(v)
  if (!t) return fallback
  return /^\d{1,2}:\d{2}$/.test(t) ? `${t.padStart(5, '0')}:00` : t
}
const nowTime = () => {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`
}
const ZIP_BY_LOCATION: Record<number, string> = { 9101: '77002', 9102: '77007', 9103: '77058', 9104: '77503' }

/** Creates a visit (appointment + encounter) the way the walk-in and registration routes do. */
function createVisit(input: {
  patient: DemoPatient
  locationId: number
  serviceId: number
  date: string
  time: string
  onsite: 'onsite' | 'telemedicine'
  pharmacyId: number | null
  intake: Body | null
  doctorId?: number | null
  status?: DemoEncounterRow['status']
  appointmentId?: number
}): DemoEncounterRow {
  const at = nowIso()
  return addDemoRow<DemoEncounterRow>('encounters', {
    id: nextDemoId(),
    appointment_id: input.appointmentId ?? nextDemoId(),
    patient_id: input.patient.id,
    location_id: input.locationId,
    doctor_id: input.doctorId ?? null,
    status: input.status ?? 'appointment_initiated',
    service_id: input.serviceId,
    appointment_date: input.date,
    appointment_time: input.time,
    onsite_type: input.onsite,
    pharmacy_id: input.pharmacyId,
    chief_complaint: str(input.intake?.chief_complaint),
    intake: input.intake,
    created_at: at,
    updated_at: at,
  })
}

const createdEncounter = (encounterId: number) => added<DemoEncounterRow>('encounters').find((r) => r.id === encounterId)

/** POST /api/nurse/walk-in: a new visit for an existing patient. */
function nurseWalkIn(body: unknown) {
  if (currentStaff() === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const b = asBody(body)
  const patient = livePatients().find((p) => p.id === num(b.patient_id))
  if (!patient) return json({ error: 'Patient not found' }, 404)
  const locationId = num(b.location_id) ?? patient.location_id
  const staff = currentStaff()
  if (staff && !staff.location_ids.includes(locationId)) {
    return json({ error: 'Patient is outside your assigned locations' }, 403)
  }
  const date = str(b.appointment_date)
  if (!date) return json({ error: 'appointment_date is required' }, 400)
  const intake = b.intake && typeof b.intake === 'object' ? (b.intake as Body) : null
  const row = createVisit({
    patient,
    locationId,
    serviceId: num(b.service_id) ?? DEMO_SERVICES[0]!.id,
    date,
    time: timeOf(b.appointment_time, nowTime()),
    onsite: b.onsite_type === 'telemedicine' ? 'telemedicine' : 'onsite',
    pharmacyId: num(b.pharmacy_id),
    intake,
  })
  return {
    success: true,
    data: { patient_id: patient.id, appointment_id: row.appointment_id, encounter_id: row.id, intake_id: intake ? nextDemoId() : null },
  }
}

/** POST /api/nurse/patients: registers a patient and opens today's visit for them. */
function nurseRegisterPatient(body: unknown) {
  if (currentStaff() === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const b = asBody(body)
  const firstName = str(b.first_name)
  const lastName = str(b.last_name)
  if (!firstName || !lastName) return json({ error: 'First and last name are required' }, 400)
  const locationId = num(b.location_id)
  const staff = currentStaff()
  if (locationId == null || (staff && !staff.location_ids.includes(locationId))) {
    return json({ error: 'Location is outside your assigned clinics' }, 403)
  }
  const serviceId = num(b.service_id)
  if (!DEMO_SERVICES.some((sv) => sv.id === serviceId)) return json({ error: 'Selected treatment / service was not found' }, 400)
  const location = DEMO_LOCATIONS.find((l) => l.id === locationId)!
  const id = nextDemoId()
  const patient = addDemoRow<DemoPatient & Body>('patients', {
    id,
    patient_code: `PAT-${location.location_code}-${id}`,
    first_name: firstName,
    last_name: lastName,
    gender: b.gender === 'male' ? 'male' : 'female',
    date_of_birth: str(b.date_of_birth) ?? '1990-01-01',
    email: str(b.email) ?? '',
    phone: str(b.phone) ?? '',
    location_id: locationId,
    street_address: str(b.street_address),
    state: str(b.state),
    zip_code: str(b.zip_code) ?? ZIP_BY_LOCATION[locationId] ?? null,
    created_by_source: 'Direct',
    created_at: nowIso(),
  })
  const row = createVisit({
    patient,
    locationId,
    serviceId: serviceId!,
    date: demoDate(0),
    time: nowTime(),
    onsite: 'onsite',
    pharmacyId: num(b.pharmacy_id),
    intake: null,
  })
  return json({ patient, appointment_id: row.appointment_id, intake_id: null, encounter_id: row.id }, 201)
}

/** POST /api/nurse/batch-assign-provider: assigns a provider to visits that have none. */
function batchAssignProvider(body: unknown) {
  if (currentStaff() === DEMO_DOCTOR) return json({ error: 'Forbidden' }, 403)
  const b = asBody(body)
  const doctorId = num(b.doctor_id)
  if (!DEMO_STAFF.some((st) => st.doctor_id != null && st.doctor_id === doctorId)) return json({ error: 'Doctor not found' }, 400)
  const ids = Array.isArray(b.appointment_ids) ? [...new Set(b.appointment_ids.map(num).filter((n): n is number => n != null))] : []
  if (ids.length === 0) return json({ error: 'appointment_ids is required' }, 400)
  const date = str(b.appointment_date)
  const time = str(b.appointment_time) ? timeOf(b.appointment_time, nowTime()) : null
  const staff = currentStaff()
  const visits = liveVisits()
  const results = ids.map((appointmentId) => {
    const visit = visits.find((v) => v.appointmentId === appointmentId)
    if (!visit) return { appointmentId, success: false, error: 'Appointment not found' }
    if (staff && !staff.location_ids.includes(visit.patient.location_id)) {
      return { appointmentId, success: false, error: 'Appointment is outside your assigned locations' }
    }
    if (visit.provider) return { appointmentId, success: false, error: 'A provider is already assigned to this visit' }
    const at = nowIso()
    let encounterId = visit.encounterId
    if (encounterId == null) {
      // A booked-ahead appointment with no encounter yet: assigning creates one.
      encounterId = createVisit({
        patient: visit.patient,
        locationId: visit.patient.location_id,
        serviceId: visit.serviceId,
        date: date ?? visit.date,
        time: time ?? visit.time,
        onsite: visit.serviceId === 9203 ? 'telemedicine' : 'onsite',
        pharmacyId: null,
        intake: null,
        doctorId,
        status: 'provider_assigned',
        appointmentId,
      }).id
    } else {
      patchDemoRow('encounters', encounterId, { doctor_id: doctorId, status: 'provider_assigned', updated_at: at })
      if (date || time) moveAppointment(appointmentId, { ...(date && { appointment_date: date }), ...(time && { appointment_time: time }) })
    }
    return { appointmentId, success: true, encounterId }
  })
  const assigned = results.filter((r) => r.success).length
  return { success: assigned === results.length, assigned, failed: results.length - assigned, results }
}

/** Changes an appointment's date/time, on the created visit row or as a fixture patch. */
function moveAppointment(appointmentId: number, fields: { appointment_date?: string; appointment_time?: string }) {
  const updated_at = nowIso()
  const created = added<DemoEncounterRow>('encounters').find((r) => r.appointment_id === appointmentId)
  if (created) patchDemoRow('encounters', created.id, { ...fields, updated_at })
  else patchDemoRow('appointments', appointmentId, { ...fields, updated_at })
}

/** POST /api/appointments/:id/move-to-flowboard: brings a booked-ahead visit to today's board. */
function moveToFlowboard(appointmentId: number) {
  if (!Number.isFinite(appointmentId) || appointmentId <= 0) return json({ error: 'Invalid appointment id' }, 400)
  const visit = liveVisits().find((v) => v.appointmentId === appointmentId)
  if (!visit) return json({ error: 'Appointment not found' }, 404)
  const today = demoDate(0)
  if (!(visit.date > today)) return json({ error: 'Only future appointments can be moved to the waiting room' }, 400)
  const staff = currentStaff()
  if (staff && !staff.location_ids.includes(visit.patient.location_id)) return json({ error: 'Forbidden' }, 403)
  moveAppointment(appointmentId, { appointment_date: today })
  return { data: { appointment_id: appointmentId, appointment_date: today, previous_appointment_date: visit.date } }
}

const ENCOUNTER_STATUSES = new Set([
  'appointment_initiated',
  'provider_assigned',
  'vitals_assessed',
  'in_consultation',
  'consultation_concluded',
  'final_review',
  'completed',
])

/** PATCH /api/encounters/:id/status (start consultation, final review, …). */
function setEncounterStatus(encounterId: number, body: unknown) {
  const status = str(asBody(body).status)
  if (!status || !ENCOUNTER_STATUSES.has(status)) return json({ error: 'Invalid encounter status' }, 400)
  const visit = liveVisits().find((v) => v.encounterId === encounterId)
  if (!visit) return json({ error: 'Encounter not found' }, 404)
  patchDemoRow('encounters', encounterId, { status, updated_at: nowIso() })
  return { success: true, data: { id: encounterId, status } }
}

/** POST /api/encounters/batch-complete: physicians close finished visits from the board. */
function batchComplete(body: unknown) {
  const staff = currentStaff()
  if (staff && staff.doctor_id == null) return json({ error: 'Only physicians can complete encounters' }, 403)
  const ids = asBody(body).encounter_ids
  const encounterIds = Array.isArray(ids) ? [...new Set(ids.map(num).filter((n): n is number => n != null))] : []
  if (encounterIds.length === 0) return json({ error: 'encounter_ids is required' }, 400)
  const visits = liveVisits()
  const results = encounterIds.map((encounterId) => {
    const visit = visits.find((v) => v.encounterId === encounterId)
    if (!visit) return { encounterId, success: false, error: 'Encounter not found' }
    if (staff && visit.provider?.doctor_id !== staff.doctor_id) return { encounterId, success: false, error: 'Forbidden' }
    patchDemoRow('encounters', encounterId, { status: 'completed', updated_at: nowIso() })
    return { encounterId, success: true }
  })
  const completed = results.filter((r) => r.success).length
  return { success: completed === results.length, completed, failed: results.length - completed, results }
}

/** Prescriptions written in demo mode (kind 'prescriptions'), shaped like EncounterRxRow. */
type DemoRxRow = {
  id: number
  patient_id: number
  encounter_id: number | null
  prescriber_doctor_id: number
  medication_name: string
  dosage: string | null
  instructions: string | null
  quantity: string | null
  refills: number
  status: string
  notes: string | null
  created_at: string
  updated_at: string
}

/** POST /api/prescriptions (doctor's prescriptions page). */
function recordPrescription(body: unknown) {
  const staff = currentStaff()
  if (staff !== DEMO_DOCTOR) return json({ error: 'Physicians only' }, 403)
  const b = asBody(body)
  const patient = livePatients().find((p) => p.id === num(b.patient_id))
  if (!patient) return json({ error: 'Patient not found' }, 404)
  const medication = str(b.medication_name)
  if (!medication) return json({ error: 'medication_name is required' }, 400)
  const at = nowIso()
  const data = addDemoRow<DemoRxRow>('prescriptions', {
    id: nextDemoId(),
    patient_id: patient.id,
    encounter_id: num(b.encounter_id),
    prescriber_doctor_id: staff.doctor_id!,
    medication_name: medication,
    dosage: str(b.dosage),
    instructions: str(b.instructions),
    quantity: str(b.quantity),
    refills: num(b.refills) ?? 0,
    status: 'recorded',
    notes: str(b.notes),
    created_at: at,
    updated_at: at,
  })
  return { success: true, data }
}

// ── Demo-mode support tickets (kinds 'tickets' and 'ticket_messages') ─────────

type DemoTicketMessage = Omit<TicketMessage, 'attachments'>

function messagesFor(ticketId: string): TicketMessage[] {
  return added<DemoTicketMessage>('ticket_messages')
    .filter((m) => m.ticket_id === ticketId)
    .map((m) => ({ ...m, attachments: [] }))
}

/** A ticket with its demo-mode status change and replies applied. */
function withTicketChanges<T extends SupportTicket>(ticket: T): T {
  const changes = patch('tickets', ticket.id)
  const replies = messagesFor(ticket.id)
  const last = replies.map((m) => m.created_at).sort().pop()
  return {
    ...ticket,
    ...(changes ?? {}),
    ...(last && last > ticket.last_message_at ? { last_message_at: last, updated_at: last } : {}),
    ...(ticket.messages ? { messages: [...ticket.messages, ...replies.filter((r) => !ticket.messages!.some((m) => m.id === r.id))] } : {}),
  }
}

/** POST /api/support/tickets from the staff support page or the bug button. */
function createTicket(body: unknown) {
  const staff = currentStaff()
  if (!staff) return null
  const b = asBody(body)
  const at = nowIso()
  const id = `demo-ticket-${nextDemoId()}`
  const priority = (['low', 'normal', 'high', 'urgent'] as const).includes(b.priority as TicketPriority) ? (b.priority as TicketPriority) : 'normal'
  const ticket: SupportTicket = {
    id,
    subject: str(b.subject) ?? 'Support request',
    status: 'open',
    priority,
    source: b.source === 'floating_button' ? 'floating_button' : 'support_page',
    created_by: staff.uid,
    created_by_name: staff.full_name,
    created_by_email: staff.email,
    created_by_role: staff.role,
    page_url: str(b.page_url),
    device_type: 'desktop',
    browser: null,
    os: null,
    user_agent: null,
    assigned_to: null,
    assigned_to_name: null,
    last_message_at: at,
    created_at: at,
    updated_at: at,
  }
  addDemoRow('tickets', ticket as unknown as Body)
  const message = addDemoRow<DemoTicketMessage>('ticket_messages', {
    id: `demo-msg-${nextDemoId()}`,
    ticket_id: id,
    sender_id: staff.uid,
    sender_name: staff.full_name,
    sender_role: staff.role,
    content: str(b.content) ?? '',
    created_at: at,
  })
  return json({ ticket, message: { ...message, attachments: [] } }, 201)
}

function findStaffTicket(req: DemoRequest, id: string): SupportTicket | null {
  const own = added<SupportTicket>('tickets').find((t) => t.id === id)
  if (own) return own
  const result = delegate(ADMINISTRATION_DEMO_ROUTES, { ...req, method: 'GET', url: new URL(`/api/support/tickets/${id}`, req.url) })
  return result instanceof Response ? null : (result as { ticket: SupportTicket }).ticket
}

/** POST /api/support/tickets/:id/messages */
function replyToTicket(req: DemoRequest, id: string) {
  const staff = currentStaff()
  if (!staff) return null
  const ticket = findStaffTicket(req, id)
  if (!ticket) return json({ error: 'Ticket not found' }, 404)
  if (ticket.created_by !== staff.uid) return json({ error: 'Unauthorized' }, 403)
  if (withTicketChanges(ticket).status === 'closed') return json({ error: 'Cannot reply to a closed ticket' }, 400)
  const message = addDemoRow<DemoTicketMessage>('ticket_messages', {
    id: `demo-msg-${nextDemoId()}`,
    ticket_id: id,
    sender_id: staff.uid,
    sender_name: staff.full_name,
    sender_role: staff.role,
    content: str(asBody(req.body).content) ?? '',
    created_at: nowIso(),
  })
  return json({ message: { ...message, attachments: [] } }, 201)
}

/** PATCH /api/support/tickets/:id: the creator may close or reopen a resolved ticket. */
function updateTicket(req: DemoRequest, id: string) {
  const staff = currentStaff()
  if (!staff) return null
  const found = findStaffTicket(req, id)
  if (!found) return json({ error: 'Ticket not found' }, 404)
  if (found.created_by !== staff.uid) return json({ error: 'Unauthorized' }, 403)
  const ticket = withTicketChanges(found)
  const next = asBody(req.body).status
  if (ticket.status !== 'resolved' || (next !== 'closed' && next !== 'in_progress')) {
    return json({ error: 'Only admins can change ticket status' }, 403)
  }
  const updated_at = nowIso()
  patchDemoRow('tickets', id, { status: next, updated_at })
  return { ticket: { ...ticket, status: next, updated_at } }
}

/**
 * Staff-only write handlers. While viewing as the admin they step aside: an admin
 * fixture for the same write answers if there is one, otherwise the write is
 * accepted the way lib/demo/answer.ts accepts writes without a handler.
 */
function staffOnly(handler: (req: DemoRequest) => unknown) {
  return (req: DemoRequest) => {
    const answer = handler(req)
    if (answer != null) return answer
    const admin = ADMINISTRATION_DEMO_ROUTES.some((r) => (r.method ?? 'GET') === req.method && r.path.test(req.url.pathname))
    if (admin) return delegate(ADMINISTRATION_DEMO_ROUTES, req)
    const fields = asBody(req.body)
    const data = { ...fields, id: fields.id ?? nextDemoId() }
    return { success: true, data, ...data }
  }
}

// ── Support (staff see only their own tickets) ──────────────────────────────

function staffTickets(req: DemoRequest) {
  const result = delegate(ADMINISTRATION_DEMO_ROUTES, req)
  const staff = currentStaff()
  if (!staff || result instanceof Response) return result
  const { tickets } = result as { tickets: SupportTicket[] }
  const status = req.url.searchParams.get('status')
  const mine = [
    ...tickets.filter((t) => t.created_by === staff.uid),
    ...added<SupportTicket>('tickets').filter((t) => t.created_by === staff.uid && !tickets.some((x) => x.id === t.id)),
  ]
    .map(withTicketChanges)
    .filter((t) => !status || status === 'all' || t.status === status)
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
  return { tickets: mine }
}

function staffTicket(req: DemoRequest) {
  const staff = currentStaff()
  const own = added<SupportTicket>('tickets').find((t) => t.id === req.params[0])
  if (staff && own) {
    return own.created_by === staff.uid ? { ticket: withTicketChanges({ ...own, messages: [] }) } : json({ error: 'Ticket not found' }, 404)
  }
  const result = delegate(ADMINISTRATION_DEMO_ROUTES, req)
  if (!staff || result instanceof Response) return result
  const { ticket } = result as { ticket: SupportTicket }
  return ticket.created_by === staff.uid ? { ticket: withTicketChanges(ticket) } : json({ error: 'Ticket not found' }, 404)
}

// ── Routes ──────────────────────────────────────────────────────────────────

export const DASHBOARD_DEMO_ROUTES: DemoRoute[] = [
  { path: /^\/api\/clinical\/flowboard$/, respond: (req) => clinicalFlowboard(req) },
  { path: /^\/api\/clinical\/stats$/, respond: ({ url }) => clinicalStats(url) },
  { path: /^\/api\/clinical\/upcoming-appointments$/, respond: () => upcomingAppointments() },
  { path: /^\/api\/clinical\/patients-history$/, respond: ({ url }) => clinicalPatientsHistory(url) },
  { path: /^\/api\/doctors\/availability$/, respond: ({ url }) => availability(url) },
  { method: 'POST', path: /^\/api\/doctors\/availability$/, respond: ({ body }) => toggleAvailability(body) },
  { path: /^\/api\/doctors$/, respond: () => availableDoctors() },
  { path: /^\/api\/nurse\/patient-search$/, respond: ({ url }) => nursePatientSearch(url) },
  { path: /^\/api\/nurse\/walk-in$/, respond: () => nurseWalkInOptions() },
  { path: /^\/api\/pharmacies\/registry$/, respond: ({ url }) => pharmacyRegistry(url) },
  { path: /^\/api\/diagnoses$/, respond: ({ url }) => searchDiagnoses(url) },
  { method: 'POST', path: /^\/api\/diagnoses$/, respond: ({ body }) => matchDiagnoses(body) },
  { path: /^\/api\/catalog-products$/, respond: () => catalogProducts() },
  { path: /^\/api\/prescriptions$/, respond: () => doctorPrescriptions() },
  { path: /^\/api\/support\/tickets$/, respond: (req) => staffTickets(req) },
  { path: /^\/api\/support\/tickets\/([^/]+)$/, respond: (req) => staffTicket(req) },

  // Writes: applied to the demo store so the lists above show them.
  { method: 'POST', path: /^\/api\/nurse\/walk-in$/, respond: ({ body }) => nurseWalkIn(body) },
  { method: 'POST', path: /^\/api\/nurse\/patients$/, respond: ({ body }) => nurseRegisterPatient(body) },
  { method: 'POST', path: /^\/api\/nurse\/batch-assign-provider$/, respond: ({ body }) => batchAssignProvider(body) },
  { method: 'POST', path: /^\/api\/appointments\/(\d+)\/move-to-flowboard$/, respond: ({ params }) => moveToFlowboard(Number(params[0])) },
  { method: 'PATCH', path: /^\/api\/encounters\/(\d+)\/status$/, respond: ({ params, body }) => setEncounterStatus(Number(params[0]), body) },
  { method: 'POST', path: /^\/api\/encounters\/batch-complete$/, respond: ({ body }) => batchComplete(body) },
  { method: 'POST', path: /^\/api\/prescriptions$/, respond: ({ body }) => recordPrescription(body) },
  { method: 'POST', path: /^\/api\/support\/tickets$/, respond: staffOnly(({ body }) => createTicket(body)) },
  { method: 'POST', path: /^\/api\/support\/tickets\/([^/]+)\/messages$/, respond: staffOnly((req) => replyToTicket(req, req.params[0]!)) },
  { method: 'PATCH', path: /^\/api\/support\/tickets\/([^/]+)$/, respond: staffOnly((req) => updateTicket(req, req.params[0]!)) },
]
