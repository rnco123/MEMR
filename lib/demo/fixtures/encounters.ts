import { getDemoRole, type DemoRoute } from '@/lib/demo/demo-mode'
import type { EncounterStatus } from '@/lib/encounter-status'
import type { EncounterRxRow } from '@/lib/prescriptions/encounter-prescriptions'
import type { EncounterVitalsRow } from '@/lib/vitals/save-encounter-vitals'
import type { PhysicalExaminationData, RosExamData } from '@/lib/encounter/physical-examination'
import type { PrescriptionPrintContext } from '@/lib/prescriptions/load-prescription-print-context'
import type { AdminPrescriptionReadyRow } from '@/lib/prescriptions/load-admin-prescription-ready'
import type { I693SubmissionRow } from '@/lib/i693/patient-form'
import { mergeI693Form, type I693FormData } from '@/lib/i693/types'
import { IMMIGRATION_PROGRAM, type ImmigrationCaseRow } from '@/lib/immigration/types'
import {
  DEMO_PATIENTS,
  DEMO_SERVICES,
  DEMO_STAFF,
  demoFullName,
  demoLocation,
  demoTenant,
  type DemoPatient,
  type DemoStaff,
} from '@/lib/demo/fixtures/base'
import {
  ACTIVE_VISITS,
  COMPLAINTS,
  DEMO_PHARMACIES,
  FUTURE_VISITS,
  MEDICATIONS,
  PAST_VISITS,
  QUEUE_ROWS,
  REVIEW_ROWS,
  SERVICE_TITLE_ES,
  SOAP_BY_COMPLAINT,
  i693Cases,
  type Visit,
} from '@/lib/demo/fixtures/clinical'

/**
 * Demo fixtures for opening a single visit (the encounter modal, final review,
 * SOAP, prescriptions, I-693 intake) and a patient's file.
 *
 * Every encounter the list fixtures show can be opened: today's board and the
 * visit history (clinical.ts), the compliance review encounters and the I-693
 * cases. What a visit holds follows its status: intake from booking, vitals once
 * the nurse has seen the patient, an AI SOAP draft during the consultation, and
 * the signed note, diagnoses, orders and prescriptions after it.
 */

// ── Helpers ─────────────────────────────────────────────────────────────────

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const notFound = (what: string) => json({ error: `${what} not found` }, 404)
const pad = (n: number) => String(n).padStart(2, '0')
const round1 = (n: number) => Math.round(n * 10) / 10

/** ISO timestamp for a clinic-local date and HH:MM:SS time, shifted by `plus` minutes (CST is close enough). */
function clinicIso(date: string, time: string, plus = 0): string {
  const [h = 9, m = 0] = time.split(':').map(Number)
  const d = new Date(`${date}T00:00:00.000Z`)
  d.setUTCMinutes((h + 6) * 60 + m + plus)
  return d.toISOString()
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function shortDate(date: string, month: 'short' | 'long' = 'short'): string {
  return new Date(`${date}T12:00:00.000Z`).toLocaleDateString('en-US', { year: 'numeric', month, day: 'numeric', timeZone: 'UTC' })
}

function ageOn(dob: string, date: string): number {
  const [by = 0, bm = 1, bd = 1] = dob.split('-').map(Number)
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0)
}

const STATUS_ORDER: EncounterStatus[] = [
  'appointment_initiated',
  'provider_assigned',
  'vitals_assessed',
  'in_consultation',
  'consultation_concluded',
  'final_review',
  'completed',
]
const reached = (status: EncounterStatus, step: EncounterStatus) => STATUS_ORDER.indexOf(status) >= STATUS_ORDER.indexOf(step)

const staff = (suffix: string) => DEMO_STAFF.find((s) => s.uid.endsWith(suffix))!
/** The nurse who rooms patients at each clinic. */
const NURSE_BY_LOCATION: Record<number, DemoStaff> = { 9101: staff('a04'), 9102: staff('a06'), 9103: staff('a05'), 9104: staff('a05') }
const nurseFor = (locationId: number) => NURSE_BY_LOCATION[locationId] ?? staff('a04')

const pharmacyFor = (locationId: number) => DEMO_PHARMACIES[locationId === 9103 ? 2 : locationId === 9102 ? 1 : 0]!
const pharmacyRecord = (p: (typeof DEMO_PHARMACIES)[number]) => ({ id: p.id, name: p.name, address: p.address, phone: p.phone, email: p.email, distanceMiles: null })

// ── ICD-10 catalog (search and AI-match) ────────────────────────────────────

/**
 * Same codes and ids as the diagnosis search in dashboard.ts (93001+), so a
 * diagnosis already on a visit matches the search and AI-match results; codes
 * only these visits use follow on from 93025.
 */
const ICD_CATALOG: Array<{ id: number; icd_code: string; description: string }> = [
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
  ['J30.1', 'Allergic rhinitis due to pollen'],
  ['G44.209', 'Tension-type headache, unspecified'],
  ['J02.0', 'Streptococcal pharyngitis'],
  ['Z71.3', 'Dietary counseling and surveillance'],
].map(([icd_code, description], i) => ({ id: 93001 + i, icd_code: icd_code!, description: description! }))

const icd = (code: string) => ICD_CATALOG.find((d) => d.icd_code === code)!

// ── Order catalog ───────────────────────────────────────────────────────────

/** Same ids, names and prices as /api/catalog-products in dashboard.ts. */
const LAB_PRODUCTS = [
  { id: 9701, category: 'Chemistry', product: 'Comprehensive Metabolic Panel (CMP)', price: 35 },
  { id: 9702, category: 'Chemistry', product: 'Hemoglobin A1c', price: 28 },
  { id: 9703, category: 'Chemistry', product: 'Lipid Panel', price: 30 },
  { id: 9704, category: 'Hematology', product: 'Complete Blood Count (CBC) with Differential', price: 25 },
  { id: 9705, category: 'Infectious Disease', product: 'QuantiFERON-TB Gold Plus', price: 85 },
  { id: 9706, category: 'Infectious Disease', product: 'Syphilis (RPR) with Reflex', price: 22 },
  { id: 9707, category: 'Infectious Disease', product: 'Gonorrhea / Chlamydia NAAT', price: 60 },
  { id: 9708, category: 'Urinalysis', product: 'Urinalysis with Microscopy', price: 18 },
  { id: 9709, category: 'Endocrine', product: 'Thyroid Stimulating Hormone (TSH)', price: 32 },
]

const MEDICATION_PRODUCTS = [
  { id: 9751, category: 'Vaccines', product: 'MMR (Measles, Mumps, Rubella)', price: 95 },
  { id: 9752, category: 'Vaccines', product: 'Tdap', price: 65 },
  { id: 9753, category: 'Vaccines', product: 'Varicella', price: 140 },
  { id: 9754, category: 'Vaccines', product: 'Influenza (seasonal)', price: 35 },
  { id: 9755, category: 'Vaccines', product: 'COVID-19 (2026–2027 formula)', price: 120 },
  { id: 9756, category: 'Weight Management', product: 'Semaglutide 0.25 mg weekly', price: 299 },
  { id: 9757, category: 'Weight Management', product: 'Phentermine 37.5 mg', price: 45 },
  { id: 9758, category: 'Injections', product: 'Vitamin B12 (cyanocobalamin) 1000 mcg', price: 25 },
  { id: 9759, category: 'Injections', product: 'Ceftriaxone 500 mg IM', price: 40 },
]

// ── What each kind of visit looks like ──────────────────────────────────────

type Abnormal = { ros?: RosExamData['ros']; exam?: RosExamData['exam']; text?: Partial<PhysicalExaminationData> }

type ClinicalPattern = {
  chief: string
  bodyLocation: string | null
  severity: number
  onsetDays: number
  history: string
  assessment: string
  plan: string
  icd: string
  /** Second suggestion the AI offers alongside the main code. */
  altIcd: string
  meds: string[]
  labs: number[]
  injections: number[]
  orders: Array<{ order_type: 'lab_draw' | 'injection' | 'immunization' | 'poc_test' | 'referral' | 'other'; title: string; instructions: string | null }>
  fever?: boolean
  bpHigh?: boolean
  abnormal?: Abnormal
}

const fromCompliance = (complaint: string) => {
  const s = SOAP_BY_COMPLAINT[complaint]!
  return { assessment: s.assessment, plan: s.plan, icd: s.icd[0] }
}

const CLINICAL: Record<string, ClinicalPattern> = {
  'Persistent cough': {
    ...fromCompliance('Persistent cough'),
    chief: 'Persistent cough', bodyLocation: 'Chest', severity: 4, onsetDays: 9,
    history: 'Dry cough for about nine days after a cold, worse at night. No fever, chest pain or shortness of breath. Non-smoker household.',
    altIcd: 'R05.9', meds: [], labs: [], injections: [], orders: [],
    abnormal: { ros: { cv_resp: 'A' }, exam: { respir: 'A' }, text: { pulmonary: 'Scattered rhonchi that clear with coughing; no wheezes or crackles.' } },
  },
  'Follow-up blood pressure': {
    ...fromCompliance('Follow-up blood pressure'),
    chief: 'Blood pressure follow-up', bodyLocation: null, severity: 2, onsetDays: 90,
    history: 'Here for a three-month blood pressure check. Taking lisinopril daily, home readings 128–138/80–86. No headaches, chest pain or swelling.',
    altIcd: 'I10', meds: ['Lisinopril'], labs: [9701], injections: [], orders: [{ order_type: 'lab_draw', title: 'Basic metabolic panel', instructions: 'Check potassium and creatinine on ACE inhibitor.' }],
    bpHigh: true,
  },
  'Seasonal allergies': {
    ...fromCompliance('Seasonal allergies'),
    chief: 'Sneezing and itchy eyes', bodyLocation: 'Nose and eyes', severity: 3, onsetDays: 14,
    history: 'Sneezing, clear runny nose and itchy watery eyes for two weeks, worse outdoors. Similar symptoms last spring.',
    altIcd: 'J30.1', meds: ['Cetirizine'], labs: [], injections: [], orders: [],
    abnormal: { ros: { nose: 'A', eyes: 'A' }, exam: { nose: 'A' }, text: { eyes_ears_nose_throat: 'Pale, boggy nasal turbinates with clear rhinorrhea; mild conjunctival injection.' } },
  },
  'Lower back pain': {
    ...fromCompliance('Lower back pain'),
    chief: 'Lower back pain', bodyLocation: 'Lower back', severity: 6, onsetDays: 5,
    history: 'Aching lower back pain since lifting boxes five days ago. No radiation, numbness, weakness, or bowel or bladder changes.',
    altIcd: 'M54.50', meds: ['Ibuprofen'], labs: [], injections: [], orders: [{ order_type: 'injection', title: 'Ketorolac 60 mg IM', instructions: 'Single dose in clinic.' }],
    abnormal: { ros: { ms: 'A' }, exam: { ms: 'A', ms_sites: 'Lumbar paraspinal muscles' }, text: { musculoskeletal: 'Lumbar paraspinal tenderness; negative straight-leg raise bilaterally.' } },
  },
  'Annual physical': {
    ...fromCompliance('Annual physical'),
    chief: 'Annual physical', bodyLocation: null, severity: 1, onsetDays: 0,
    history: 'Routine annual exam. Feels well, exercises twice a week. Due for screening labs.',
    altIcd: 'Z00.00', meds: [], labs: [9701, 9704, 9703], injections: [9754],
    orders: [
      { order_type: 'lab_draw', title: 'Comprehensive metabolic panel', instructions: 'Fasting preferred.' },
      { order_type: 'lab_draw', title: 'Lipid panel', instructions: 'Fasting 9–12 hours.' },
      { order_type: 'immunization', title: 'Influenza vaccine', instructions: null },
    ],
  },
  'Sore throat': {
    ...fromCompliance('Sore throat'),
    chief: 'Sore throat', bodyLocation: 'Throat', severity: 5, onsetDays: 3,
    history: 'Sore throat for three days with mild congestion and cough. No known sick contacts with strep.',
    altIcd: 'J06.9', meds: [], labs: [], injections: [], orders: [{ order_type: 'poc_test', title: 'Rapid strep test', instructions: null }],
    fever: true,
    abnormal: { ros: { throat: 'A' }, exam: { throat: 'A' }, text: { eyes_ears_nose_throat: 'Mild pharyngeal erythema without exudate.' } },
  },
  'Medication refill': {
    ...fromCompliance('Medication refill'),
    chief: 'Medication refill', bodyLocation: null, severity: 1, onsetDays: 0,
    history: 'Needs metformin refilled. Checks glucose at home, fasting readings 110–135. No hypoglycemia.',
    altIcd: 'R73.03', meds: ['Metformin'], labs: [9702], injections: [], orders: [{ order_type: 'lab_draw', title: 'Hemoglobin A1c', instructions: null }],
  },
  'Headache for 3 days': {
    ...fromCompliance('Headache for 3 days'),
    chief: 'Headache', bodyLocation: 'Head', severity: 5, onsetDays: 3,
    history: 'Band-like headache for three days, worse at the end of the workday. No vision changes, fever, neck stiffness or weakness.',
    altIcd: 'R51.9', meds: ['Ibuprofen'], labs: [], injections: [], orders: [],
    abnormal: { ros: { neu: 'A' } },
  },
  'Strep throat': {
    chief: 'Sore throat and fever', bodyLocation: 'Throat', severity: 7, onsetDays: 2,
    history: 'Severe sore throat and fever for two days, painful swallowing. No cough. Sibling recently treated for strep.',
    assessment: 'Streptococcal pharyngitis; rapid strep positive.',
    plan: 'Amoxicillin 500 mg three times daily for 10 days. Salt-water gargles, fluids. Return if unable to swallow or breathing trouble.',
    icd: 'J02.0', altIcd: 'J02.9', meds: ['Amoxicillin'], labs: [], injections: [], orders: [{ order_type: 'poc_test', title: 'Rapid strep test', instructions: 'Positive.' }],
    fever: true,
    abnormal: { ros: { throat: 'A', cons: 'A' }, exam: { throat: 'A', neck: 'A' }, text: { eyes_ears_nose_throat: 'Tonsillar erythema with exudate.', lymphatic: 'Tender anterior cervical lymphadenopathy.' } },
  },
  'High cholesterol follow-up': {
    chief: 'Cholesterol follow-up', bodyLocation: null, severity: 1, onsetDays: 0,
    history: 'Follow-up of lipid panel; LDL 168 last month. Diet changes started. No chest pain or leg pain with walking.',
    assessment: 'Hyperlipidemia; 10-year ASCVD risk above 7.5%.',
    plan: 'Start atorvastatin 20 mg at bedtime. Repeat lipid panel and liver enzymes in 3 months.',
    icd: 'E78.5', altIcd: 'Z71.3', meds: ['Atorvastatin'], labs: [9703], injections: [], orders: [{ order_type: 'lab_draw', title: 'Lipid panel and ALT', instructions: 'In 3 months.' }],
  },
  'Latent TB follow-up': {
    chief: 'Positive TB blood test', bodyLocation: null, severity: 1, onsetDays: 7,
    history: 'Positive QuantiFERON on immigration screening. No cough, fever, night sweats or weight loss. Chest X-ray normal.',
    assessment: 'Latent tuberculosis infection; no evidence of active disease.',
    plan: 'Isoniazid 300 mg daily for 9 months with pyridoxine. Monthly symptom and liver checks.',
    icd: 'Z22.7', altIcd: 'Z11.1', meds: ['Isoniazid'], labs: [9701], injections: [], orders: [{ order_type: 'lab_draw', title: 'Baseline liver panel', instructions: null }],
  },
  'Immigration medical exam': {
    chief: 'Immigration medical exam (I-693)', bodyLocation: null, severity: 1, onsetDays: 0,
    history: 'Here for the USCIS I-693 medical examination. No current complaints. Brought vaccination records.',
    assessment: 'Civil surgeon examination for adjustment of status; no Class A or B conditions found pending lab results.',
    plan: 'QuantiFERON, syphilis and gonorrhea testing. Update vaccines per CDC technical instructions. Complete I-693 when results return.',
    icd: 'Z02.89', altIcd: 'Z11.1', meds: [], labs: [9705, 9706, 9707], injections: [9752, 9751],
    orders: [
      { order_type: 'lab_draw', title: 'QuantiFERON-TB Gold Plus', instructions: null },
      { order_type: 'lab_draw', title: 'Syphilis RPR and gonorrhea NAAT', instructions: null },
      { order_type: 'immunization', title: 'Tdap and MMR vaccines', instructions: 'Per I-693 requirements.' },
    ],
  },
  'Weight management follow-up': {
    chief: 'Weight management follow-up', bodyLocation: null, severity: 1, onsetDays: 0,
    history: 'Monthly weight program visit. Down 6 lbs since last visit. Following meal plan, walking 30 minutes most days.',
    assessment: 'Obesity, improving with lifestyle program.',
    plan: 'Continue nutrition plan and activity goals. Recheck weight in 4 weeks.',
    icd: 'E66.9', altIcd: 'Z71.3', meds: [], labs: [9709], injections: [9758], orders: [],
  },
}

const ROTATION = COMPLAINTS
const MED_COMPLAINT: Record<string, string> = {
  Amoxicillin: 'Strep throat',
  Lisinopril: 'Follow-up blood pressure',
  Metformin: 'Medication refill',
  Ibuprofen: 'Lower back pain',
  Cetirizine: 'Seasonal allergies',
  Isoniazid: 'Latent TB follow-up',
  Atorvastatin: 'High cholesterol follow-up',
}

const MED_DETAIL: Record<string, { route: string; frequency: string; duration: string }> = {
  Amoxicillin: { route: 'Oral', frequency: 'Three times daily', duration: '10 days' },
  Lisinopril: { route: 'Oral', frequency: 'Once daily', duration: '90 days' },
  Metformin: { route: 'Oral', frequency: 'Twice daily with meals', duration: '90 days' },
  Ibuprofen: { route: 'Oral', frequency: 'Every 8 hours as needed', duration: '7 days' },
  Cetirizine: { route: 'Oral', frequency: 'Once daily', duration: '30 days' },
  Isoniazid: { route: 'Oral', frequency: 'Once daily', duration: '9 months' },
  Atorvastatin: { route: 'Oral', frequency: 'Once daily at bedtime', duration: '90 days' },
}

// ── Patients ────────────────────────────────────────────────────────────────

const STREETS = ['Westheimer Rd', 'Montrose Blvd', 'Bissonnet St', 'Kirby Dr', 'Shepherd Dr', 'Bay Area Blvd', 'Telephone Rd', 'Fulton St']
const RELATIONS = ['Spouse', 'Mother', 'Brother', 'Daughter', 'Father', 'Sister']
const CONTACT_FIRST = ['Elena', 'Marco', 'Linh', 'David', 'Amara', 'Jose', 'Hana', 'Peter']
const COUNTRIES = ['Mexico', 'Vietnam', 'Philippines', 'Nigeria', 'India', 'El Salvador', 'Colombia', 'Ukraine']

const patientIndex = (p: DemoPatient) => p.id - DEMO_PATIENTS[0]!.id

/** Long-standing history every visit's intake repeats. */
function profileFor(p: DemoPatient) {
  const i = patientIndex(p)
  const conditions: string[] = []
  const meds: string[] = []
  if (i % 5 === 1) { conditions.push('Hypertension'); meds.push('Lisinopril 10 mg once daily') }
  if (i % 6 === 2) { conditions.push('Type 2 diabetes'); meds.push('Metformin 500 mg twice daily') }
  if (i % 7 === 3) { conditions.push('Hyperlipidemia'); meds.push('Atorvastatin 20 mg at bedtime') }
  if (i % 9 === 4) { conditions.push('Asthma'); meds.push('Albuterol inhaler as needed') }
  if (i % 8 === 6) { conditions.push('Seasonal allergies'); meds.push('Cetirizine 10 mg once daily') }
  const allergy = i % 4 === 2 ? 'Penicillin (hives)' : i % 11 === 5 ? 'Sulfa drugs (rash)' : null
  return {
    conditions,
    meds,
    allergy,
    allergies: allergy ? [`Yes - ${allergy}`] : ['None known'],
    surgeries: i % 5 === 3 ? ['Yes - Appendectomy (2015)'] : i % 8 === 6 ? ['Yes - Cholecystectomy (2019)'] : ['None'],
    fh: { diabetes: i % 3 === 1, hypertension: i % 2 === 0, cancer: i % 5 === 2, heart: i % 4 === 3 },
    tobacco: i % 6 === 1,
    alcohol: i % 3 === 0,
  }
}

function patientAddress(p: DemoPatient) {
  const i = patientIndex(p)
  const location = demoLocation(p.location_id)
  const zip = location.address.match(/(\d{5})$/)?.[1] ?? '77002'
  return { street_address: `${120 + ((i * 37) % 880)} ${STREETS[i % STREETS.length]}`, state: 'TX', zip_code: zip, city: location.address.includes('Pasadena') ? 'Pasadena' : 'Houston' }
}

function patientInfo(p: DemoPatient) {
  const i = patientIndex(p)
  const a = patientAddress(p)
  return {
    id: p.id,
    first_name: p.first_name,
    last_name: p.last_name,
    email: p.email,
    phone: p.phone,
    gender: p.gender,
    date_of_birth: p.date_of_birth,
    street_address: a.street_address,
    state: a.state,
    zip_code: a.zip_code,
    patient_code: p.patient_code,
    created_by_source: i % 3 === 0 ? 'Direct' : 'QR',
    emergency_contact_name: `${CONTACT_FIRST[i % CONTACT_FIRST.length]} ${p.last_name}`,
    emergency_contact_phone: `(713) 555-01${pad(60 + i)}`,
    emergency_contact_relationship: RELATIONS[i % RELATIONS.length],
  }
}

/** Patient row with registration date and clinic, as the patient file header reads it. */
function patientFile(p: DemoPatient) {
  const location = demoLocation(p.location_id)
  const first = [...ACTIVE_VISITS, ...PAST_VISITS].filter((v) => v.patient.id === p.id).map((v) => v.date).sort()[0]
  return {
    ...patientInfo(p),
    location_id: p.location_id,
    created_at: `${first ?? addDays(new Date().toISOString().slice(0, 10), -30)}T14:00:00.000Z`,
    locations: { title: location.title, location_code: location.location_code },
  }
}

// ── Encounters ──────────────────────────────────────────────────────────────

type DemoEncounter = {
  id: number
  appointmentId: number
  patient: DemoPatient
  provider: DemoStaff | null
  nurse: DemoStaff
  status: EncounterStatus
  date: string
  time: string
  serviceId: number
  bookedAt: string
  updatedAt: string
  complaint: string
  queue: AdminPrescriptionReadyRow[]
  /** Shown in the patient file's visit list (compliance-only encounters are not). */
  listed: boolean
}

const queueByEncounter = new Map<number, AdminPrescriptionReadyRow[]>()
for (const row of QUEUE_ROWS) queueByEncounter.set(row.encounter_id, [...(queueByEncounter.get(row.encounter_id) ?? []), row])

function complaintFor(id: number, serviceId: number, queue: AdminPrescriptionReadyRow[]): string {
  if (serviceId === 9201) return 'Immigration medical exam'
  const med = queue[0]?.medication_name
  if (med && MED_COMPLAINT[med]) return MED_COMPLAINT[med]!
  if (serviceId === 9204) return 'Weight management follow-up'
  return ROTATION[id % ROTATION.length]!
}

function fromVisit(v: Visit): DemoEncounter {
  const id = v.encounterId!
  const queue = queueByEncounter.get(id) ?? []
  return {
    id,
    appointmentId: v.appointmentId,
    patient: v.patient,
    provider: v.provider,
    nurse: nurseFor(v.patient.location_id),
    status: v.status!,
    date: v.date,
    time: v.time,
    serviceId: v.serviceId,
    bookedAt: v.createdAt,
    updatedAt: v.activityAt,
    complaint: complaintFor(id, v.serviceId, queue),
    queue,
    listed: true,
  }
}

let cache: { byId: Map<number, DemoEncounter>; byAppointment: Map<number, DemoEncounter> } | null = null

function encounters() {
  if (cache) return cache
  const byId = new Map<number, DemoEncounter>()
  for (const v of [...ACTIVE_VISITS, ...PAST_VISITS]) if (v.encounterId != null && v.status) byId.set(v.encounterId, fromVisit(v))

  for (const r of REVIEW_ROWS) {
    // Review rows were built with local clock times; read them back the same way.
    const date = `${r.at.getFullYear()}-${pad(r.at.getMonth() + 1)}-${pad(r.at.getDate())}`
    byId.set(r.encounterId, {
      id: r.encounterId,
      appointmentId: r.appointmentId,
      patient: r.patient,
      provider: r.provider,
      nurse: nurseFor(r.patient.location_id),
      status: 'completed',
      date,
      time: `${pad(r.at.getHours())}:${pad(r.at.getMinutes())}:00`,
      serviceId: 9202,
      bookedAt: new Date(r.at.getTime() - 2 * 86400000).toISOString(),
      updatedAt: new Date(r.at.getTime() + 60 * 60000).toISOString(),
      complaint: CLINICAL[r.complaint] ? r.complaint : ROTATION[0]!,
      queue: [],
      listed: false,
    })
  }

  // I-693 cases past the number of immigration visits point at copies of earlier ones.
  for (const row of i693Cases(new URL('http://demo/api/i693/cases')).data) {
    if (byId.has(row.encounter_id)) continue
    const base = byId.get(row.encounter_id - 500)
    if (base) byId.set(row.encounter_id, { ...base, id: row.encounter_id, appointmentId: base.appointmentId + 500, queue: [], listed: false })
  }

  const byAppointment = new Map<number, DemoEncounter>()
  for (const e of byId.values()) byAppointment.set(e.appointmentId, e)
  cache = { byId, byAppointment }
  return cache
}

const findEncounter = (id: number) => encounters().byId.get(id)
const isImmigration = (e: DemoEncounter) => e.serviceId === 9201
const encounterCode = (e: DemoEncounter) => `ENC-${e.appointmentId}-${e.id}`
const pattern = (e: DemoEncounter) => CLINICAL[e.complaint] ?? CLINICAL[ROTATION[0]!]!
/** Minutes after the appointment time each step was recorded. */
const at = (e: DemoEncounter, minutes: number) => clinicIso(e.date, e.time, minutes)

// ── Editing rights by demo role (saves are refused anyway) ─────────────────

function rights(e: DemoEncounter) {
  const role = getDemoRole()
  const open = e.status !== 'completed'
  return {
    role,
    clinical: role !== 'admin' && open,
    soap: role === 'doctor' && open && reached(e.status, 'in_consultation'),
    workflow: role !== 'admin' && open,
  }
}

// ── Sections ────────────────────────────────────────────────────────────────

function vitalsFor(e: DemoEncounter): EncounterVitalsRow | null {
  if (!reached(e.status, 'vitals_assessed')) return null
  const i = patientIndex(e.patient)
  const p = pattern(e)
  const s = e.id
  const hyper = p.bpHigh || profileFor(e.patient).conditions.includes('Hypertension')
  const height = e.patient.gender === 'female' ? 61 + (i % 6) : 66 + (i % 7)
  const weight = (e.patient.gender === 'female' ? 128 : 162) + ((i * 13) % 55) + (e.complaint === 'Weight management follow-up' ? 48 : 0)
  return {
    id: 100000 + s,
    encounter_id: s,
    bp_systolic: hyper ? 134 + (s % 14) : 110 + ((s * 3) % 18),
    bp_diastolic: hyper ? 84 + (s % 8) : 68 + ((s * 5) % 12),
    heart_rate: 64 + ((s * 7) % 22) + (p.fever ? 12 : 0),
    respiratory_rate: 14 + (s % 4),
    temperature: p.fever ? round1(100.2 + (s % 6) / 10) : round1(97.8 + (s % 9) / 10),
    temperature_unit: 'F',
    spo2: 97 + (s % 3),
    weight,
    weight_unit: 'lbs',
    height,
    height_unit: 'in',
    bmi: round1((weight / (height * height)) * 703),
    notes: p.fever ? 'Febrile on arrival; fluids offered.' : null,
    created_at: at(e, 5),
    updated_at: at(e, 8),
    edited_by: e.nurse.uid,
    editor_role: 'nurse',
    editor_name: e.nurse.full_name,
  }
}

function intakeFor(e: DemoEncounter) {
  const p = pattern(e)
  const prof = profileFor(e.patient)
  return {
    id: 200000 + e.id,
    appointment_id: e.appointmentId,
    chief_complaint: p.chief,
    location: p.bodyLocation,
    severity: p.severity,
    symptoms_description: p.history,
    medical_conditions: prof.conditions,
    surgeries: prof.surgeries,
    allergies: prof.allergies,
    current_medications: prof.meds,
    fh_diabetes: prof.fh.diabetes,
    fh_hypertension: prof.fh.hypertension,
    fh_cancer: prof.fh.cancer,
    fh_heart_disease: prof.fh.heart,
    tobacco_use: prof.tobacco,
    alcohol_use: prof.alcohol,
    drug_use: false,
    onset: p.onsetDays > 0 ? addDays(e.date, -p.onsetDays) : null,
    relieving_factors: p.severity > 3 ? ['Rest', 'Medication'] : [],
    cancer_type: null,
    number_of_pregnancies: null,
    birth_control: null,
    last_pap_smear_status: null,
    last_pap_smear_month_year: null,
    mammography_status: null,
    mammography_month_year: null,
    last_prostate_exam_status: null,
    last_prostate_exam_month_year: null,
    occupation: null,
    created_at: e.bookedAt,
    updated_at: at(e, -5),
    edited_by: e.nurse.uid,
    editor_role: 'nurse',
    editor_name: e.nurse.full_name,
  }
}

function soapText(e: DemoEncounter) {
  const p = pattern(e)
  const v = vitalsFor(e)
  const prof = profileFor(e.patient)
  const age = ageOn(e.patient.date_of_birth, e.date)
  const subjective = [
    `${e.patient.first_name} is a ${age}-year-old ${e.patient.gender} presenting with ${p.chief.toLowerCase()}.`,
    p.history,
    prof.conditions.length ? `History of ${prof.conditions.join(', ').toLowerCase()}.` : 'No chronic medical problems.',
    prof.allergy ? `Allergic to ${prof.allergy.toLowerCase()}.` : 'No known drug allergies.',
  ].join(' ')
  const objective = v
    ? `BP ${v.bp_systolic}/${v.bp_diastolic}, HR ${v.heart_rate}, RR ${v.respiratory_rate}, Temp ${v.temperature} °F, SpO2 ${v.spo2}% on room air, BMI ${v.bmi}. ${examFor(e).physical_examination.general_appearance} ${Object.values(p.abnormal?.text ?? {}).join(' ')}`.trim()
    : 'Vitals pending.'
  return { subjective, objective, assessment: `${p.assessment} (${p.icd})`, plan: p.plan }
}

function aiSoapFor(e: DemoEncounter) {
  if (!reached(e.status, 'in_consultation')) return null
  const s = soapText(e)
  return {
    id: 300000 + e.id,
    encounter_id: e.id,
    subjective_text: s.subjective,
    objective_text: s.objective,
    assessment_text: s.assessment,
    plan_text: s.plan,
    created_at: at(e, 22),
    updated_at: at(e, 22),
    priority: null,
  }
}

function doctorSoapFor(e: DemoEncounter) {
  if (!reached(e.status, 'consultation_concluded')) return null
  const s = soapText(e)
  return {
    id: 310000 + e.id,
    doctor_id: e.provider?.doctor_id ?? null,
    subjective_text: s.subjective,
    objective_text: s.objective,
    assessment_text: s.assessment,
    plan_text: s.plan,
    created_at: at(e, 30),
    updated_at: at(e, 38),
  }
}

function prescriptionsFor(e: DemoEncounter): EncounterRxRow[] {
  const prescriber = e.provider?.doctor_id ?? 9301
  const pharmacy = pharmacyFor(e.patient.location_id)
  if (e.queue.length) {
    return e.queue.map((q) => {
      const name = q.medication_name ?? 'Medication'
      return {
      id: q.prescription_id,
      patient_id: e.patient.id,
      encounter_id: e.id,
      prescriber_doctor_id: prescriber,
      pharmacy_id: q.pharmacy_id ?? pharmacy.id,
      medication_name: name,
      dosage: q.dosage_instruction,
      dosage_instruction: q.dosage_instruction,
      instructions: q.dosage_instruction,
      strength: q.strength,
      route: MED_DETAIL[name]?.route ?? 'Oral',
      frequency: MED_DETAIL[name]?.frequency ?? null,
      duration: MED_DETAIL[name]?.duration ?? null,
      quantity: q.quantity,
      refills: q.refills ?? 0,
      status: 'recorded',
      notes: null,
      created_at: at(e, 40),
      updated_at: at(e, 40),
      }
    })
  }
  if (!reached(e.status, 'consultation_concluded')) return []
  return pattern(e).meds.flatMap((name, n) => {
    const med = MEDICATIONS.find((m) => m.name === name)
    if (!med) return []
    return [{
      id: 400000 + e.id * 4 + n,
      patient_id: e.patient.id,
      encounter_id: e.id,
      prescriber_doctor_id: prescriber,
      pharmacy_id: pharmacy.id,
      medication_name: med.name,
      dosage: med.sig,
      dosage_instruction: med.sig,
      instructions: med.sig,
      strength: med.strength,
      route: MED_DETAIL[name]?.route ?? 'Oral',
      frequency: MED_DETAIL[name]?.frequency ?? null,
      duration: MED_DETAIL[name]?.duration ?? null,
      quantity: med.qty,
      refills: med.refills,
      status: 'recorded',
      notes: null,
      created_at: at(e, 40),
      updated_at: at(e, 40),
    }]
  })
}

function diagnosesFor(e: DemoEncounter) {
  if (!reached(e.status, 'consultation_concluded')) return []
  const p = pattern(e)
  const codes = [p.icd]
  const prof = profileFor(e.patient)
  if (prof.conditions.includes('Hypertension') && p.icd !== 'I10') codes.push('I10')
  else if (prof.conditions.includes('Type 2 diabetes') && p.icd !== 'E11.9') codes.push('E11.9')
  return codes.map((code, n) => {
    const d = icd(code)
    return { id: e.id * 10 + n, encounter_id: e.id, diagnosis_id: d.id, created_at: at(e, 35 + n), updated_at: at(e, 35 + n), diagnosis: d }
  })
}

function examFor(e: DemoEncounter) {
  const p = pattern(e)
  const ab = p.abnormal ?? {}
  const physical_examination: PhysicalExaminationData = {
    general_appearance: p.fever ? 'Mildly ill-appearing, in no acute distress.' : 'Well-developed, well-nourished, in no acute distress.',
    eyes_ears_nose_throat: 'Normocephalic. PERRL. TMs clear. Oropharynx clear.',
    cardiovascular: 'Regular rate and rhythm; no murmurs.',
    pulmonary: 'Clear to auscultation bilaterally.',
    abdomen: 'Soft, non-tender, non-distended.',
    musculoskeletal: 'Full range of motion; no deformities.',
    neurologic: 'Alert and oriented x3; no focal deficits.',
    psychiatric: 'Normal mood and affect.',
    skin: 'Warm and dry; no rashes.',
    lymphatic: 'No lymphadenopathy.',
    remarks: null,
    ...ab.text,
  }
  const N = 'N' as const
  const ros_exam: RosExamData = {
    ros: { cons: N, skin: N, eyes: N, ears: N, nose: N, throat: N, cv_resp: N, gi: N, gu: N, ms: N, neu: N, psych: N, hemat_lymph: N, ...ab.ros },
    exam: { general: N, skin: N, head: N, eyes: N, ears: N, nose: N, throat: N, neck: N, cv: N, respir: N, abdomen: N, ms: N, neuro: N, ...ab.exam },
    ros_findings: {},
    exam_findings: {},
    remarks: null,
  }
  const editor = isImmigration(e) || !e.provider ? e.nurse : e.provider
  return {
    physical_examination,
    ros_exam,
    last_audit: { editor_name: editor.full_name, editor_role: editor.role, updated_at: at(e, 28), recorded_at: at(e, 26) },
  }
}

function catalogOrdersFor(e: DemoEncounter) {
  if (!reached(e.status, 'consultation_concluded')) return { labs: [], medications: [] }
  const p = pattern(e)
  const labs = p.labs.map((pid, n) => {
    const product = LAB_PRODUCTS.find((x) => x.id === pid)!
    return { id: 500000 + e.id * 10 + n, encounter_id: e.id, lab_product_id: pid, qty: 1, created_at: at(e, 42), updated_at: at(e, 42), product }
  })
  const medications = p.injections.map((pid, n) => {
    const product = MEDICATION_PRODUCTS.find((x) => x.id === pid)!
    return { id: 510000 + e.id * 10 + n, encounter_id: e.id, medication_product_id: pid, qty: 1, created_at: at(e, 43), updated_at: at(e, 43), product }
  })
  return { labs, medications }
}

function encounterOrdersFor(e: DemoEncounter) {
  if (!reached(e.status, 'consultation_concluded')) return []
  const done = e.status === 'completed'
  return pattern(e).orders.map((o, n) => ({
    id: 520000 + e.id * 10 + n,
    encounter_id: e.id,
    patient_id: e.patient.id,
    order_type: o.order_type,
    title: o.title,
    instructions: o.instructions,
    status: done ? 'completed' : 'pending',
    ordered_by_doctor_id: e.provider?.doctor_id ?? null,
    completed_at: done ? at(e, 55) : null,
    completed_by_uid: done ? e.nurse.uid : null,
    created_at: at(e, 41 + n),
    updated_at: done ? at(e, 55) : at(e, 41 + n),
  }))
}

function encounterRow(e: DemoEncounter) {
  const immigration = isImmigration(e)
  const ack: Record<string, string> = { treatment: e.bookedAt, privacy: e.bookedAt }
  if (immigration) ack.immigration = e.bookedAt
  return {
    id: e.id,
    appointment_id: e.appointmentId,
    patient_id: e.patient.id,
    intake_id: 200000 + e.id,
    pharmacy_id: pharmacyFor(e.patient.location_id).id,
    doctor_id: e.provider?.doctor_id ?? null,
    status: e.status,
    encounter_code: encounterCode(e),
    created_at: at(e, -10),
    identity_verified_at: reached(e.status, 'provider_assigned') ? at(e, 0) : null,
    prescribing_location_ack_at: reached(e.status, 'in_consultation') ? at(e, 15) : null,
    ma_supervision_ack_at: reached(e.status, 'vitals_assessed') ? at(e, 5) : null,
    ready_for_doctor_at: reached(e.status, 'vitals_assessed') ? at(e, 9) : null,
    consent_ack: ack,
    program_type: immigration ? IMMIGRATION_PROGRAM : null,
    risk_level: null,
    risk_rationale: null,
    risk_factors: null,
    risk_assessed_at: null,
    ma_exam_findings: null,
    updated_at: e.updatedAt,
  }
}

function appointmentRow(e: DemoEncounter) {
  const location = demoLocation(e.patient.location_id)
  const service = DEMO_SERVICES.find((s) => s.id === e.serviceId) ?? DEMO_SERVICES[1]!
  return {
    id: e.appointmentId,
    appointment_date: e.date,
    appointment_time: e.time,
    onsite_type: e.serviceId === 9203 ? 'telemedicine' : 'onsite',
    patient_id: e.patient.id,
    service_id: service.id,
    location_id: location.id,
    services: { id: service.id, title_en: service.title, title_es: SERVICE_TITLE_ES[service.id] ?? null },
    locations: { title: location.title, location_code: location.location_code, tenant_id: location.tenant_id },
  }
}

// ── Responses ───────────────────────────────────────────────────────────────

function withEncounter(params: string[], build: (e: DemoEncounter) => unknown) {
  const e = findEncounter(Number(params[0]))
  return e ? build(e) : notFound('Encounter')
}

function detail(e: DemoEncounter, url: URL) {
  const r = rights(e)
  const patient = { ...patientInfo(e.patient), location_id: e.patient.location_id, created_at: patientFile(e.patient).created_at }
  return {
    encounter: encounterRow(e),
    appointment: { ...appointmentRow(e), patients: patient },
    patient,
    intake: intakeFor(e),
    vitals: vitalsFor(e),
    ai_soap: aiSoapFor(e),
    pharmacy: pharmacyRecord(pharmacyFor(e.patient.location_id)),
    pharmacy_registry: url.searchParams.get('pharmacy_registry') === '1' ? DEMO_PHARMACIES.map(pharmacyRecord) : [],
    prescriptions: url.searchParams.get('prescriptions') === '1' ? prescriptionsFor(e) : [],
    permissions: { can_edit_workflow: r.workflow, can_edit_intake: r.clinical, can_edit_vitals: r.clinical },
  }
}

function consentForms(e: DemoEncounter) {
  const name = demoFullName(e.patient)
  const dateDisplay = shortDate(e.date)
  const dob = shortDate(e.patient.date_of_birth, 'long')
  const location = demoLocation(e.patient.location_id)
  const tenant = demoTenant(location.tenant_id)
  const page = (title: string, body: string) =>
    `<div style="font-family:system-ui,sans-serif;line-height:1.5;color:#0f172a"><h2 style="margin:0 0 12px">${title}</h2>${body}` +
    `<p style="margin-top:24px">Patient: <strong>${name}</strong> &middot; Date of birth: ${dob} &middot; Date: ${dateDisplay}</p>` +
    `<p>Signed electronically by the patient at ${location.title}.</p><p style="color:#b45309;font-size:12px">Sample form &mdash; demo data.</p></div>`
  const forms = [
    { title: 'Consent to Treatment', body: `<p>I consent to examination, testing and treatment by the providers of ${tenant.name}. I understand I may ask questions and refuse any part of my care.</p>` },
    { title: 'Notice of Privacy Practices Acknowledgment', body: `<p>I acknowledge that I received ${tenant.name}'s Notice of Privacy Practices describing how my health information may be used and disclosed.</p>` },
    { title: 'Financial Responsibility', body: '<p>I agree to pay for services not covered by insurance, and I authorize payment of benefits directly to the clinic.</p>' },
    ...(e.serviceId === 9203 ? [{ title: 'Telemedicine Consent', body: '<p>I agree to receive care by secure video and understand its limits compared with an in-person visit.</p>' }] : []),
    ...(isImmigration(e) ? [{ title: 'Immigration Medical Exam Authorization', body: '<p>I authorize the civil surgeon to perform the I-693 examination, order the required tests and release the sealed results to me for USCIS.</p>' }] : []),
  ]
  return {
    patientName: name,
    dateDisplay,
    dateOfBirthDisplay: dob,
    tenantId: tenant.id,
    signaturePaths: { patient: null, physician: null },
    forms: forms.map((f, n) => ({ id: 9901 + n + (location.tenant_id === 902 ? 10 : 0), name: f.title, html: page(f.title, f.body), updated_at: e.bookedAt })),
  }
}

function printData(e: DemoEncounter, url: URL): { data: PrescriptionPrintContext } {
  const ids = new Set((url.searchParams.get('prescription_ids') ?? '').split(',').map(Number).filter((n) => n > 0))
  const rx = prescriptionsFor(e).filter((r) => !ids.size || ids.has(r.id))
  const location = demoLocation(e.patient.location_id)
  const a = patientAddress(e.patient)
  const pharmacy = pharmacyFor(e.patient.location_id)
  const doctor = e.provider ?? staff('a01')
  return {
    data: {
      encounterId: e.id,
      appointmentDate: e.date,
      patient: {
        name: `${e.patient.last_name}, ${e.patient.first_name}`,
        date_of_birth: e.patient.date_of_birth,
        phone: e.patient.phone,
        address: `${a.street_address}, ${a.state}, ${a.zip_code}`,
      },
      doctor: { id: doctor.doctor_id ?? null, name: doctor.full_name, phone: location.phone, email: doctor.email, specialty: 'Family Medicine', npi: doctor.npi ?? null },
      clinic: { locationId: location.id, name: location.title, address: location.address, phone: location.phone, email: location.email },
      pharmacy: { name: pharmacy.name, address: pharmacy.address, phone: pharmacy.phone, email: pharmacy.email },
      prescriptions: rx,
      printedAt: new Date().toISOString(),
    },
  }
}

function icdSuggestions(e: DemoEncounter) {
  const p = pattern(e)
  const main = icd(p.icd)
  const alt = icd(p.altIcd)
  return {
    ok: true,
    icd_suggestions: [
      { code: main.icd_code, description: main.description, confidence: 0.91, reasoning: `Matches the chief complaint (${p.chief.toLowerCase()}) and the history in the intake.` },
      ...(alt.icd_code !== main.icd_code
        ? [{ code: alt.icd_code, description: alt.description, confidence: 0.64, reasoning: 'Reasonable alternative if the working diagnosis is not confirmed.' }]
        : []),
    ],
  }
}

// ── I-693 ───────────────────────────────────────────────────────────────────

const immigrationEncountersFor = (patientId: number) =>
  [...encounters().byId.values()].filter((e) => e.patient.id === patientId && isImmigration(e)).sort((a, b) => a.date.localeCompare(b.date))

function caseFor(e: DemoEncounter): ImmigrationCaseRow | null {
  const listed = i693Cases(new URL('http://demo/api/i693/cases')).data.find((row) => row.encounter_id === e.id)
  if (listed) return listed.case
  if (!isImmigration(e)) return null
  const done = e.status === 'completed'
  return {
    id: 9700 + (e.id % 300),
    patient_id: e.patient.id,
    encounter_id: e.id,
    status: 'incomplete',
    status_color: 'red',
    missing_items: done ? ['tb_lab', 'vaccine_record'] : ['intake', 'tb_lab', 'xray', 'vaccine_record'],
    is_lab_complete: false,
    is_vaccine_complete: false,
    is_intake_complete: done,
    is_md_signed: false,
    is_delivered: false,
    delivery_type: null,
    delivery_date: null,
    notes: null,
    status_updated_by: e.nurse.uid,
    status_updated_by_name: e.nurse.full_name,
    status_updated_at: e.updatedAt,
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    created_at: at(e, 0),
    updated_at: e.updatedAt,
  }
}

const FORM_STATUS: Record<string, string> = { incomplete: 'draft', ready_review: 'ai_filled', completed: 'reviewed', doctor_reviewed: 'reviewed', delivered: 'exported' }

function i693Form(e: DemoEncounter) {
  const immigration = isImmigration(e)
  const base = { encounter_id: e.id, patient_id: e.patient.id, appointment_date: e.date }
  if (!immigration) return { ...base, form_owner_encounter_id: null, is_immigration: false, submission: null, form_data: mergeI693Form(null) }

  const i = patientIndex(e.patient)
  const owner = immigrationEncountersFor(e.patient.id)[0] ?? e
  const v = vitalsFor(owner) ?? vitalsFor(e)
  const exam = examFor(owner).physical_examination
  const a = patientAddress(e.patient)
  const prof = profileFor(e.patient)
  const [y, m, d] = e.patient.date_of_birth.split('-')
  const country = COUNTRIES[i % COUNTRIES.length]!
  const vaccinated = (key: string, years: number[]) => ({ key, haveRecord: 'yes', dates: years.join(', '), notSure: false })
  const partial = {
    applicant: {
      family_name: e.patient.last_name.toUpperCase(),
      given_name: e.patient.first_name.toUpperCase(),
      street: a.street_address,
      city: a.city,
      state: 'TX',
      zip: a.zip_code,
      country: 'United States',
      date_of_birth: `${m}/${d}/${y}`,
      city_of_birth: '',
      country_of_birth: country,
      country_of_citizenship: country,
      a_number: `A${String(201000000 + i * 7919).padStart(9, '0')}`,
      sex: e.patient.gender,
    },
    applicant_contact: { day_phone: e.patient.phone, mobile_phone: e.patient.phone, email: e.patient.email, can_read_english: true },
    medical_history: {
      height: v ? `${Math.floor((v.height ?? 66) / 12)} ft ${(v.height ?? 66) % 12} in` : '',
      weight: v ? `${v.weight} lbs` : '',
      bmi: v ? String(v.bmi) : '',
      blood_pressure: v ? `${v.bp_systolic}/${v.bp_diastolic}` : '',
      pulse: v ? String(v.heart_rate) : '',
      temperature: v ? `${v.temperature} °F` : '',
      ...Object.fromEntries(Object.entries(exam).filter(([k]) => k !== 'remarks')),
    },
    intake_screening: {
      tb_diagnosed: 'no', tb_positive_test: 'no', tb_close_contact: 'no', tb_symptoms: 'no', abnormal_chest_xray: 'no',
      sti_or_hansens: 'no', psychiatric_diagnosis: 'no', hospitalized_or_treated: 'no', harm_thoughts: 'no', dui_dwi: 'no',
      has_allergies: prof.allergy ? 'yes' : 'no',
      allergies: prof.allergy ?? '',
      pregnant: e.patient.gender === 'female' ? 'no' : '',
      pregnancy_weeks: '',
      last_menstrual_period: '',
      country_of_birth: country,
      country_of_citizenship: country,
      passport_number: `${country.slice(0, 1)}${String(48213077 + i * 131).slice(0, 8)}`,
      a_number: `A${String(201000000 + i * 7919).padStart(9, '0')}`,
      vaccinations: [vaccinated('td_tdap', [2016]), vaccinated('mmr', [1998, 2002]), vaccinated('varicella', [2003]), vaccinated('hep_b', [2001, 2001, 2002])],
    },
  } as unknown as Partial<I693FormData>
  const form = mergeI693Form(partial)
  const c = caseFor(owner) ?? caseFor(e)
  const status = FORM_STATUS[c?.status ?? 'incomplete'] ?? 'draft'
  const submission: I693SubmissionRow = {
    id: 9900 + i,
    encounter_id: owner.id,
    patient_id: e.patient.id,
    form_data: form,
    status,
    ai_filled_at: status === 'draft' ? null : at(owner, 70),
    ai_model: null,
    reviewed_at: status === 'reviewed' || status === 'exported' ? at(owner, 24 * 60) : null,
    reviewed_by_uid: status === 'reviewed' || status === 'exported' ? (owner.provider ?? staff('a01')).uid : null,
    pdf_storage_path: null,
    annotations: null,
    created_at: at(owner, 0),
    updated_at: owner.updatedAt,
  }
  return { ...base, form_owner_encounter_id: owner.id, is_immigration: true, submission, form_data: form }
}

// ── Patient file ────────────────────────────────────────────────────────────

const findPatient = (id: number) => DEMO_PATIENTS.find((p) => p.id === id)
const patientEncounters = (p: DemoPatient) =>
  [...encounters().byId.values()].filter((e) => e.listed && e.patient.id === p.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

function encounterListRow(e: DemoEncounter) {
  const doctor = e.provider
  return {
    ...encounterRow(e),
    appointments: appointmentRow(e),
    doctors: doctor
      ? { id: doctor.doctor_id, user_id: doctor.uid, full_name: doctor.full_name, email: doctor.email, npi: doctor.npi ?? null, specialty: 'Family Medicine', role: doctor.role }
      : null,
    vitals: vitalsFor(e),
  }
}

function clinicalHistory(p: DemoPatient) {
  const list = patientEncounters(p)
  if (!list.length) return { medical_history: null, medications: [], pharmacy: null }
  const intakes = list.map(intakeFor)
  const vitals = list.map(vitalsFor).filter((v): v is EncounterVitalsRow => v != null)
  const prof = profileFor(p)
  const unique = (rows: string[][]) => [...new Set(rows.flat())]
  const latest = list[0]!
  return {
    medical_history: {
      medical_conditions: unique(intakes.map((x) => x.medical_conditions)),
      surgeries: unique(intakes.map((x) => x.surgeries)),
      allergies: unique(intakes.map((x) => x.allergies)),
      current_medications: unique(intakes.map((x) => x.current_medications)),
      family_history: { diabetes: prof.fh.diabetes, hypertension: prof.fh.hypertension, cancer: prof.fh.cancer, heart_disease: prof.fh.heart },
      lifestyle: { tobacco_use: prof.tobacco, alcohol_use: prof.alcohol, drug_use: false },
      vitals,
      latest_intake: intakes[0] ?? null,
      latest_vitals: vitals[0] ?? null,
    },
    medications: intakes.flatMap((x) => x.current_medications.map((name) => ({ name, added_date: x.created_at, appointment_id: x.appointment_id }))),
    pharmacy: (() => {
      const ph = pharmacyFor(latest.patient.location_id)
      const city = ph.address.split(',').slice(-2)
      return { id: ph.id, name: ph.name, address: ph.address, city: city[0]?.trim() ?? 'Houston', state: 'TX', zip_code: ph.address.match(/(\d{5})$/)?.[1] ?? null, phone: ph.phone, phone_number: ph.phone, email: ph.email, is_active: true }
    })(),
  }
}

function placeholderImage(title: string, subtitle: string, accent: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">` +
    `<rect width="640" height="400" rx="24" fill="#f8fafc" stroke="#cbd5e1" stroke-width="4"/>` +
    `<rect x="0" y="0" width="640" height="72" rx="24" fill="${accent}"/><rect x="0" y="48" width="640" height="24" fill="${accent}"/>` +
    `<text x="32" y="46" font-family="Arial, sans-serif" font-size="26" font-weight="700" fill="#ffffff">${title}</text>` +
    `<text x="32" y="140" font-family="Arial, sans-serif" font-size="24" fill="#0f172a">${subtitle}</text>` +
    `<rect x="32" y="170" width="400" height="14" rx="7" fill="#e2e8f0"/><rect x="32" y="200" width="320" height="14" rx="7" fill="#e2e8f0"/>` +
    `<rect x="32" y="230" width="360" height="14" rx="7" fill="#e2e8f0"/>` +
    `<text x="32" y="360" font-family="Arial, sans-serif" font-size="20" font-weight="700" fill="#b45309">SAMPLE — DEMO DATA</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function documentsFor(p: DemoPatient) {
  const list = patientEncounters(p)
  const name = demoFullName(p)
  const first = list[list.length - 1]
  const nurse = nurseFor(p.location_id)
  const created = (e: DemoEncounter | undefined, minutes: number) => (e ? at(e, minutes) : patientFile(p).created_at)
  const docs: Array<{ label: string; title: string; subtitle: string; accent: string; e: DemoEncounter | undefined; minutes: number }> = [
    { label: 'id_document', title: 'Texas Driver License', subtitle: name, accent: '#1e3a8a', e: first, minutes: -12 },
    { label: 'other', title: 'Insurance Card', subtitle: `${name} · Member ID DEMO${p.id}`, accent: '#0f766e', e: first, minutes: -11 },
  ]
  const annual = list.find((e) => e.complaint === 'Annual physical' && e.status === 'completed')
  if (annual) docs.push({ label: 'lab_result', title: 'Lipid Panel Results', subtitle: `${name} · collected ${shortDate(annual.date)}`, accent: '#7c3aed', e: annual, minutes: 3 * 24 * 60 })
  const immigration = list.find(isImmigration)
  if (immigration) {
    docs.push({ label: 'immigration', title: 'Vaccination Record', subtitle: name, accent: '#b91c1c', e: immigration, minutes: -8 })
    docs.push({ label: 'xray', title: 'Chest X-ray Report', subtitle: `${name} · no active TB`, accent: '#334155', e: immigration, minutes: 2 * 24 * 60 })
  }
  return docs
    .map((d, n) => {
      const file_url = placeholderImage(d.title, d.subtitle, d.accent)
      const slug = d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
      return {
        id: `demo-doc-${p.id}-${n + 1}`,
        patient_id: p.id,
        document_name: `${slug}.svg`,
        document_label: d.label,
        file_url,
        file_name: `${slug}.svg`,
        file_size: file_url.length,
        file_type: 'image/svg+xml',
        uploaded_by: nurse.uid,
        uploaded_by_name: nurse.full_name,
        created_at: created(d.e, d.minutes),
      }
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function withPatient(params: string[], build: (p: DemoPatient) => unknown) {
  const p = findPatient(Number(params[0]))
  return p ? build(p) : json({ error: 'Patient not found' }, 404)
}

// ── Routes ──────────────────────────────────────────────────────────────────

const E = String.raw`\/api\/encounters\/(\d+)`

export const ENCOUNTER_DEMO_ROUTES: DemoRoute[] = [
  { path: new RegExp(`^${E}\\/detail$`), respond: ({ params, url }) => withEncounter(params, (e) => detail(e, url)) },
  { path: new RegExp(`^${E}\\/status$`), respond: ({ params }) => withEncounter(params, (e) => ({ data: { id: e.id, status: e.status } })) },
  {
    path: new RegExp(`^${E}\\/vitals$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const data = vitalsFor(e)
        return { data, last_audit: data ? { editor_name: data.editor_name, editor_role: data.editor_role, updated_at: data.updated_at ?? data.created_at } : null }
      }),
  },
  {
    path: new RegExp(`^${E}\\/intake$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const data = intakeFor(e)
        return { data, prefill: null, last_audit: { editor_name: data.editor_name, editor_role: data.editor_role, updated_at: data.updated_at } }
      }),
  },
  {
    path: new RegExp(`^${E}\\/patient-info$`),
    respond: ({ params }) => withEncounter(params, (e) => ({ patient: patientInfo(e.patient), last_audit: null, editable: rights(e).clinical })),
  },
  {
    path: new RegExp(`^${E}\\/doctor-soap$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const doctor_soap = doctorSoapFor(e)
        const ai_soap = aiSoapFor(e)
        const editor = e.provider
        return {
          ai_soap: ai_soap && { id: ai_soap.id, subjective_text: ai_soap.subjective_text, objective_text: ai_soap.objective_text, assessment_text: ai_soap.assessment_text, plan_text: ai_soap.plan_text, created_at: ai_soap.created_at, updated_at: ai_soap.updated_at },
          doctor_soap,
          last_audit: doctor_soap && editor
            ? { editor_name: editor.full_name, editor_role: editor.role, action: 'update', source: 'doctor_soap', created_at: doctor_soap.updated_at }
            : ai_soap
              ? { editor_name: 'AI scribe', editor_role: null, action: 'create', source: 'ai_seed', created_at: ai_soap.created_at }
              : null,
          editable: rights(e).soap,
        }
      }),
  },
  { path: new RegExp(`^${E}\\/ai-soapnote$`), respond: ({ params }) => withEncounter(params, (e) => ({ encounterId: e.id, soap: aiSoapFor(e) })) },
  {
    path: new RegExp(`^${E}\\/amendments$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => ({
        amendments: [],
        can_amend: getDemoRole() === 'doctor' && e.status === 'completed' && e.provider?.uid === staff('a01').uid,
        encounter_status: e.status,
      })),
  },
  { path: new RegExp(`^${E}\\/diagnoses$`), respond: ({ params }) => withEncounter(params, (e) => ({ diagnoses: diagnosesFor(e) })) },
  { path: new RegExp(`^${E}\\/orders$`), respond: ({ params }) => withEncounter(params, (e) => ({ data: encounterOrdersFor(e) })) },
  { path: new RegExp(`^${E}\\/catalog-orders$`), respond: ({ params }) => withEncounter(params, catalogOrdersFor) },
  { path: new RegExp(`^${E}\\/consent-forms$`), respond: ({ params }) => withEncounter(params, consentForms) },
  {
    path: new RegExp(`^${E}\\/physical-examination$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const editable = rights(e).clinical
        if (!reached(e.status, 'in_consultation')) {
          return { success: true, physical_examination: {}, ros_exam: {}, last_audit: null, editable }
        }
        return { success: true, ...examFor(e), editable }
      }),
  },
  {
    path: new RegExp(`^${E}\\/prescriptions$`),
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const data = prescriptionsFor(e)
        const last = data[data.length - 1]
        const editor = e.provider
        return {
          data,
          last_audit: last && editor ? { editor_name: editor.full_name, editor_role: editor.role, action: 'create', medication_name: last.medication_name, created_at: last.created_at } : null,
          released: e.queue.length > 0,
        }
      }),
  },
  { path: new RegExp(`^${E}\\/prescriptions\\/print-data$`), respond: ({ params, url }) => withEncounter(params, (e) => printData(e, url)) },
  { path: new RegExp(`^${E}\\/icd-suggestions$`), respond: ({ params }) => withEncounter(params, icdSuggestions) },
  { path: new RegExp(`^${E}\\/i693$`), respond: ({ params }) => withEncounter(params, i693Form) },
  {
    path: /^\/api\/i693\/cases\/(\d+)$/,
    respond: ({ params }) =>
      withEncounter(params, (e) => {
        const c = caseFor(e)
        return c ? { data: c } : json({ error: 'Not an immigration encounter' }, 400)
      }),
  },
  {
    path: /^\/api\/appointments\/(\d+)\/encounter$/,
    respond: ({ params }) => {
      const id = Number(params[0])
      const e = encounters().byAppointment.get(id)
      if (e) return { data: { id: e.id, status: e.status } }
      return FUTURE_VISITS.some((v) => v.appointmentId === id) ? { data: null } : notFound('Appointment')
    },
  },

  { path: /^\/api\/patients\/(\d+)$/, respond: ({ params }) => withPatient(params, (p) => ({ patient: patientFile(p) })) },
  { path: /^\/api\/patients\/(\d+)\/encounters$/, respond: ({ params }) => withPatient(params, (p) => ({ encounters: patientEncounters(p).map(encounterListRow) })) },
  { path: /^\/api\/patients\/(\d+)\/clinical-history$/, respond: ({ params }) => withPatient(params, clinicalHistory) },
  { path: /^\/api\/patients\/(\d+)\/documents$/, respond: ({ params }) => withPatient(params, (p) => ({ documents: documentsFor(p) })) },
]
