import { getDemoRole, type DemoRequest, type DemoRoute } from '@/lib/demo/demo-mode'
import { added, addDemoRow, applyChanges, nextDemoId, patch, patchDemoRow, removeDemoRow } from '@/lib/demo/store'
import type { AmendmentNoteRow } from '@/lib/soap/amendment-notes'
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
  DEMO_ROLE_STAFF_UID,
  DEMO_SERVICES,
  DEMO_STAFF,
  demoDate,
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
    ...(patch('patient_info', p.id) as Record<string, string | null> | undefined),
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
  /**
   * The status the sample record was written for. Generated notes, vitals and
   * prescriptions follow this, not the current status, so moving a visit forward
   * in demo mode does not make content appear that nobody entered.
   */
  baseStatus: EncounterStatus
  /** Created in demo mode: starts empty and holds only what was saved. */
  created: boolean
  /** Fields changed in demo mode (status, rooming checks, service, …). */
  edits: EncounterEdits
}

/** What demo-mode writes change on an encounter row ('encounters' in the store). */
type EncounterEdits = {
  status?: EncounterStatus
  doctor_id?: number | null
  service_id?: number
  pharmacy_id?: number | null
  identity_verified_at?: string | null
  prescribing_location_ack_at?: string | null
  ma_supervision_ack_at?: string | null
  ready_for_doctor_at?: string | null
  ma_exam_findings?: string | null
  consent_ack?: Record<string, string>
  program_type?: string | null
  rx_released?: boolean
  updated_at?: string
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
    baseStatus: v.status!,
    created: false,
    edits: {},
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
      baseStatus: 'completed',
      created: false,
      edits: {},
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

/**
 * An encounter created in demo mode (by the walk-in / add-encounter / move-to-
 * flowboard fixtures), stored as 'encounters' rows in lib/demo/store.ts.
 */
type StoredEncounter = {
  id: number
  patient_id: number
  appointment_id?: number | null
  location_id?: number | null
  doctor_id?: number | null
  service_id?: number | null
  status?: EncounterStatus | null
  chief_complaint?: string | null
  reason?: string | null
  appointment_date?: string | null
  appointment_time?: string | null
  created_at?: string | null
  updated_at?: string | null
}

function createdEncounter(id: number): DemoEncounter | undefined {
  const row = added<StoredEncounter>('encounters').find((r) => Number(r.id) === id)
  if (!row) return undefined
  const patient = findPatient(Number(row.patient_id))
  if (!patient) return undefined
  const bookedAt = row.created_at ?? new Date().toISOString()
  // Stored timestamps are UTC; the clinic runs on Central time (see demoTimestamp).
  const local = new Date(new Date(bookedAt).getTime() - 6 * 3600000).toISOString()
  return {
    id,
    appointmentId: Number(row.appointment_id ?? 800000 + id),
    patient: row.location_id ? { ...patient, location_id: Number(row.location_id) } : patient,
    provider: row.doctor_id != null ? DEMO_STAFF.find((s) => s.doctor_id === Number(row.doctor_id)) ?? null : null,
    nurse: nurseFor(Number(row.location_id ?? patient.location_id)),
    status: row.status ?? 'appointment_initiated',
    date: row.appointment_date ?? (row.created_at ? local.slice(0, 10) : demoDate()),
    time: row.appointment_time ?? `${local.slice(11, 16)}:00`,
    serviceId: Number(row.service_id ?? 9202),
    bookedAt,
    updatedAt: row.updated_at ?? bookedAt,
    complaint: row.chief_complaint?.trim() || row.reason?.trim() || 'Office visit',
    queue: [],
    listed: true,
    baseStatus: 'appointment_initiated',
    created: true,
    edits: {},
  }
}

/** Applies demo-mode edits (status, doctor, service, patient details) to an encounter. */
function withEdits(e: DemoEncounter): DemoEncounter {
  const edits = (patch('encounters', e.id) ?? {}) as EncounterEdits
  const patient = findPatient(e.patient.id)
  const provider =
    edits.doctor_id !== undefined ? (edits.doctor_id == null ? null : DEMO_STAFF.find((s) => s.doctor_id === edits.doctor_id) ?? e.provider) : e.provider
  return {
    ...e,
    patient: patient ? { ...patient, location_id: e.patient.location_id } : e.patient,
    provider,
    status: edits.status ?? e.status,
    serviceId: edits.service_id ?? e.serviceId,
    updatedAt: edits.updated_at ?? e.updatedAt,
    edits,
  }
}

function findEncounter(id: number): DemoEncounter | undefined {
  const e = encounters().byId.get(id) ?? createdEncounter(id)
  return e && withEdits(e)
}

/** Every encounter, sample and demo-created, with demo-mode edits applied. */
function allEncounters(): DemoEncounter[] {
  const created = added<StoredEncounter>('encounters')
    .map((r) => createdEncounter(Number(r.id)))
    .filter((e): e is DemoEncounter => e != null)
  return [...encounters().byId.values(), ...created].map(withEdits)
}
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

/** Vitals saved in demo mode win; otherwise the sample visit's own reading. */
function vitalsFor(e: DemoEncounter): EncounterVitalsRow | null {
  const saved = patch('vitals', e.id) as EncounterVitalsRow | undefined
  if (saved) return saved
  if (e.created || !reached(e.baseStatus, 'vitals_assessed')) return null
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
  const saved = patch('intake', e.id) as Record<string, unknown> | undefined
  const base = e.created ? blankIntake(e) : sampleIntake(e)
  return saved ? { ...base, ...saved } : base
}

/** Intake for a visit created in demo mode: only the reason for the visit is known. */
function blankIntake(e: DemoEncounter): ReturnType<typeof sampleIntake> {
  return {
    ...sampleIntake(e),
    chief_complaint: e.complaint,
    location: null,
    severity: null,
    symptoms_description: null,
    medical_conditions: [],
    surgeries: [],
    allergies: [],
    current_medications: [],
    fh_diabetes: false,
    fh_hypertension: false,
    fh_cancer: false,
    fh_heart_disease: false,
    tobacco_use: false,
    alcohol_use: false,
    onset: null,
    relieving_factors: [],
    updated_at: e.bookedAt,
  }
}

function sampleIntake(e: DemoEncounter) {
  const p = pattern(e)
  const prof = profileFor(e.patient)
  return {
    id: 200000 + e.id,
    appointment_id: e.appointmentId,
    chief_complaint: p.chief,
    location: p.bodyLocation,
    severity: p.severity as number | null,
    symptoms_description: p.history as string | null,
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
  if (e.created || !reached(e.baseStatus, 'in_consultation')) return null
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

type DoctorSoapRow = {
  id: number
  doctor_id: number | null
  subjective_text: string
  objective_text: string
  assessment_text: string
  plan_text: string
  created_at: string
  updated_at: string
}

/** The signed note saved in demo mode, or the sample visit's own. */
function doctorSoapFor(e: DemoEncounter): DoctorSoapRow | null {
  const saved = patch('soap', e.id) as DoctorSoapRow | undefined
  if (saved) return saved
  if (e.created || !reached(e.baseStatus, 'consultation_concluded')) return null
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

/** The visit's prescriptions with demo-mode adds, edits and removals (cancelled rows are hidden, as on the server). */
function prescriptionsFor(e: DemoEncounter): EncounterRxRow[] {
  return applyChanges('prescriptions', samplePrescriptions(e)).filter((r) => r.encounter_id === e.id && r.status !== 'cancelled')
}

function samplePrescriptions(e: DemoEncounter): EncounterRxRow[] {
  if (e.created) return []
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
  if (!reached(e.baseStatus, 'consultation_concluded')) return []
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

type DiagnosisRow = { id: number; encounter_id: number; diagnosis_id: number; created_at: string; updated_at: string; diagnosis: (typeof ICD_CATALOG)[number] }

function diagnosesFor(e: DemoEncounter): DiagnosisRow[] {
  return applyChanges('diagnoses', sampleDiagnoses(e)).filter((d) => d.encounter_id === e.id)
}

function sampleDiagnoses(e: DemoEncounter): DiagnosisRow[] {
  if (e.created || !reached(e.baseStatus, 'consultation_concluded')) return []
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

type ExamRecord = ReturnType<typeof sampleExam>

/** The exam saved in demo mode, or the sample visit's own. */
function examFor(e: DemoEncounter): ExamRecord {
  return (patch('exam', e.id) as ExamRecord | undefined) ?? sampleExam(e)
}

function sampleExam(e: DemoEncounter) {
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
  const sample = sampleCatalogOrders(e)
  return {
    labs: applyChanges('lab_orders', sample.labs).filter((o) => o.encounter_id === e.id),
    medications: applyChanges('medication_orders', sample.medications).filter((o) => o.encounter_id === e.id),
  }
}

type CatalogProduct = { id: number; category: string; product: string; price: number }
type LabOrderRow = { id: number; encounter_id: number; lab_product_id: number; qty: number; created_at: string; updated_at: string; product: CatalogProduct }
type MedicationOrderRow = { id: number; encounter_id: number; medication_product_id: number; qty: number; created_at: string; updated_at: string; product: CatalogProduct }

function sampleCatalogOrders(e: DemoEncounter): { labs: LabOrderRow[]; medications: MedicationOrderRow[] } {
  if (e.created || !reached(e.baseStatus, 'consultation_concluded')) return { labs: [], medications: [] }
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

type EncounterOrderRow = {
  id: number
  encounter_id: number
  patient_id: number
  order_type: string
  title: string
  instructions: string | null
  status: string
  ordered_by_doctor_id: number | null
  completed_at: string | null
  completed_by_uid: string | null
  created_at: string
  updated_at: string
}

function encounterOrdersFor(e: DemoEncounter): EncounterOrderRow[] {
  return applyChanges('orders', sampleEncounterOrders(e)).filter((o) => o.encounter_id === e.id)
}

function sampleEncounterOrders(e: DemoEncounter): EncounterOrderRow[] {
  if (e.created || !reached(e.baseStatus, 'consultation_concluded')) return []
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
    ...rowEdits(e.edits),
  }
}

/** The encounter-row fields a demo-mode save changed (rooming checks, consents, pharmacy). */
function rowEdits(edits: EncounterEdits) {
  const keys = [
    'identity_verified_at',
    'prescribing_location_ack_at',
    'ma_supervision_ack_at',
    'ready_for_doctor_at',
    'ma_exam_findings',
    'consent_ack',
    'program_type',
    'pharmacy_id',
    'doctor_id',
  ] as const
  return Object.fromEntries(keys.filter((k) => edits[k] !== undefined).map((k) => [k, edits[k]]))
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
  allEncounters().filter((e) => e.patient.id === patientId && isImmigration(e)).sort((a, b) => a.date.localeCompare(b.date))

function caseFor(e: DemoEncounter): ImmigrationCaseRow | null {
  const c = sampleCase(e)
  const edits = patch('i693_cases', e.id) as Partial<ImmigrationCaseRow> | undefined
  return c && edits ? { ...c, ...edits } : c
}

function sampleCase(e: DemoEncounter): ImmigrationCaseRow | null {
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
  const saved = patch('i693', e.patient.id) as { form_data?: I693FormData; status?: string; updated_at?: string } | undefined
  const form = saved?.form_data ?? mergeI693Form(partial)
  const c = caseFor(owner) ?? caseFor(e)
  const status = saved?.status ?? FORM_STATUS[c?.status ?? 'incomplete'] ?? 'draft'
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
    updated_at: saved?.updated_at ?? owner.updatedAt,
  }
  return { ...base, form_owner_encounter_id: owner.id, is_immigration: true, submission, form_data: form }
}

// ── Patient file ────────────────────────────────────────────────────────────

/** A sample patient or one created in demo mode ('patients'), with demo-mode edits. */
function findPatient(id: number): DemoPatient | undefined {
  const p = DEMO_PATIENTS.find((x) => x.id === id) ?? added<DemoPatient>('patients').find((x) => Number(x.id) === id)
  if (!p) return undefined
  const edits = patch('patients', id) as Partial<DemoPatient> | undefined
  return edits ? { ...p, ...edits, id: p.id } : p
}
const patientEncounters = (p: DemoPatient) =>
  allEncounters().filter((e) => e.listed && e.patient.id === p.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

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

type PatientDocument = {
  id: string
  patient_id: number
  document_name: string
  document_label: string
  file_url: string
  file_name: string
  file_size: number
  file_type: string
  uploaded_by: string
  uploaded_by_name: string
  created_at: string
}

/** Sample documents plus demo-mode uploads, minus demo-mode deletions. */
function documentsFor(p: DemoPatient): PatientDocument[] {
  return applyChanges('documents', sampleDocuments(p))
    .filter((d) => d.patient_id === p.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

function sampleDocuments(p: DemoPatient): PatientDocument[] {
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

// ── Saves (demo mode) ───────────────────────────────────────────────────────
//
// Each handler answers like the real route and records the change in
// lib/demo/store.ts, so the GET fixtures above show it on the next read.

type Body = Record<string, unknown>
const bodyOf = (req: DemoRequest): Body => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {})
const badRequest = (error: string) => json({ error }, 400)
const now = () => new Date().toISOString()
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null)

/** Who is saving: the demo doctor or nurse, or the admin. */
function actor() {
  const role = getDemoRole()
  const s = role === 'admin' ? null : DEMO_STAFF.find((x) => x.uid === DEMO_ROLE_STAFF_UID[role])
  return s
    ? { uid: s.uid, name: s.full_name, role: s.role as string, doctorId: s.doctor_id ?? null }
    : { uid: '00000000-0000-4000-8000-0000000000ad', name: 'Jordan Avery', role: 'admin', doctorId: null as number | null }
}

function setStatus(e: DemoEncounter, status: EncounterStatus) {
  patchDemoRow('encounters', e.id, { status, updated_at: now() })
}

const VITAL_FIELDS = ['bp_systolic', 'bp_diastolic', 'heart_rate', 'respiratory_rate', 'temperature', 'spo2', 'weight', 'height'] as const

function saveVitals(e: DemoEncounter, b: Body) {
  if (e.status === 'completed') return badRequest('Vitals cannot be changed after the encounter is completed')
  const prev = vitalsFor(e)
  const who = actor()
  const v = Object.fromEntries(VITAL_FIELDS.map((k) => [k, num(b[k])])) as Record<(typeof VITAL_FIELDS)[number], number | null>
  const weight = v.weight
  const height = v.height
  const weightUnit = str(b.weight_unit) ?? 'lbs'
  const heightUnit = str(b.height_unit) ?? 'in'
  const pounds = weight == null ? null : weightUnit === 'kg' ? weight * 2.20462 : weight
  const inches = height == null ? null : heightUnit === 'cm' ? height / 2.54 : height
  const bmi = num(b.bmi) ?? (pounds && inches ? round1((pounds / (inches * inches)) * 703) : null)
  const row: EncounterVitalsRow = {
    ...(prev ?? {}),
    id: prev?.id ?? nextDemoId(),
    encounter_id: e.id,
    ...v,
    temperature_unit: str(b.temperature_unit) ?? 'F',
    weight_unit: weightUnit,
    height_unit: heightUnit,
    bmi,
    notes: str(b.notes),
    created_at: prev?.created_at ?? now(),
    updated_at: now(),
    edited_by: who.uid,
    editor_role: who.role,
    editor_name: who.name,
  } as EncounterVitalsRow
  patchDemoRow('vitals', e.id, row as unknown as Record<string, unknown>)
  // Like the server: recording vitals moves an early visit to "vitals assessed".
  if (STATUS_ORDER.indexOf(e.status) < STATUS_ORDER.indexOf('vitals_assessed')) setStatus(e, 'vitals_assessed')
  return { row, last_audit: { editor_name: who.name, editor_role: who.role, updated_at: row.updated_at } }
}

function saveIntake(e: DemoEncounter, b: Body) {
  const who = actor()
  const fields = Object.fromEntries(Object.entries(b).filter(([k]) => !['id', 'appointment_id', 'created_at'].includes(k)))
  patchDemoRow('intake', e.id, { ...fields, updated_at: now(), edited_by: who.uid, editor_role: who.role, editor_name: who.name })
  const data = intakeFor(e)
  return { data, last_audit: { editor_name: who.name, editor_role: who.role, updated_at: data.updated_at } }
}

function savePatientInfo(e: DemoEncounter, b: Body) {
  const first = str(b.first_name)
  const last = str(b.last_name)
  if (!first) return badRequest('First name is required')
  if (!last) return badRequest('Last name is required')
  const gender = str(b.gender)?.toLowerCase()
  const info = {
    first_name: first,
    last_name: last,
    email: str(b.email),
    phone: str(b.phone),
    gender: gender === 'm' ? 'male' : gender === 'f' ? 'female' : gender ?? null,
    date_of_birth: str(b.date_of_birth),
    street_address: str(b.street_address),
    state: str(b.state),
    zip_code: str(b.zip_code),
  }
  patchDemoRow('patient_info', e.patient.id, info)
  // Names and contact details also change wherever else the patient appears.
  patchDemoRow('patients', e.patient.id, Object.fromEntries(Object.entries(info).filter(([k, v]) => ['first_name', 'last_name', 'email', 'phone', 'gender', 'date_of_birth'].includes(k) && v != null)))
  const who = actor()
  const patient = findPatient(e.patient.id) ?? e.patient
  return { success: true, patient: patientInfo(patient), last_audit: { editor_name: who.name, editor_role: who.role, action: 'update' as const, created_at: now() } }
}

const SOAP_FIELDS = ['subjective_text', 'objective_text', 'assessment_text', 'plan_text'] as const
const SOAP_LABEL: Record<(typeof SOAP_FIELDS)[number], string> = { subjective_text: 'Subjective', objective_text: 'Objective', assessment_text: 'Assessment', plan_text: 'Plan' }

function saveDoctorSoap(e: DemoEncounter, b: Body) {
  for (const k of SOAP_FIELDS) if (!str(b[k])) return badRequest(`${SOAP_LABEL[k]} is required`)
  const prev = doctorSoapFor(e)
  const who = actor()
  const row: DoctorSoapRow = {
    id: prev?.id ?? nextDemoId(),
    doctor_id: who.doctorId ?? e.provider?.doctor_id ?? null,
    subjective_text: str(b.subjective_text)!,
    objective_text: str(b.objective_text)!,
    assessment_text: str(b.assessment_text)!,
    plan_text: str(b.plan_text)!,
    created_at: prev?.created_at ?? now(),
    updated_at: now(),
  }
  patchDemoRow('soap', e.id, row)
  return {
    success: true,
    doctor_soap: row,
    last_audit: { editor_name: who.name, editor_role: who.role, action: prev ? 'update' : 'create', source: prev ? 'doctor_soap' : b.seeded_from_ai === true ? 'ai_seed' : 'manual', created_at: row.updated_at },
  }
}

function saveExam(e: DemoEncounter, b: Body) {
  const prev = patch('exam', e.id) as ExamRecord | undefined
  const who = actor()
  const record = {
    physical_examination: { ...(prev?.physical_examination ?? {}), ...((b.physical_examination as object | undefined) ?? {}) },
    ros_exam: (b.ros_exam as RosExamData | undefined) ?? prev?.ros_exam ?? sampleExam(e).ros_exam,
    last_audit: { editor_name: who.name, editor_role: who.role, updated_at: now(), recorded_at: prev?.last_audit?.recorded_at ?? now() },
  }
  patchDemoRow('exam', e.id, record)
  return { success: true, ...record }
}

function addDiagnoses(e: DemoEncounter, b: Body) {
  const batch = Array.isArray(b.diagnosis_ids)
  const ids = batch ? [...new Set((b.diagnosis_ids as unknown[]).map(Number))] : [Number(b.diagnosis_id)]
  if (!ids.length || ids.some((id) => !Number.isInteger(id) || id <= 0)) return badRequest('Invalid diagnosis')
  const catalog = ids.map((id) => ICD_CATALOG.find((d) => d.id === id))
  if (catalog.some((d) => !d)) return json({ error: 'One or more diagnoses were not found' }, 404)
  const existing = diagnosesFor(e)
  if (ids.some((id) => existing.some((d) => d.diagnosis_id === id))) return json({ error: 'One or more diagnoses are already added to this encounter' }, 409)
  const rows = catalog.map((diagnosis) =>
    addDemoRow('diagnoses', { id: nextDemoId(), encounter_id: e.id, diagnosis_id: diagnosis!.id, created_at: now(), updated_at: now(), diagnosis: diagnosis! })
  )
  return json({ success: true, data: batch ? rows : rows[0] }, 201)
}

function addOrder(e: DemoEncounter, b: Body) {
  const title = str(b.title)
  const type = str(b.order_type)
  if (!title || !type) return badRequest('Order type and title are required')
  const row: EncounterOrderRow = {
    id: nextDemoId(),
    encounter_id: e.id,
    patient_id: e.patient.id,
    order_type: type,
    title,
    instructions: str(b.instructions),
    status: 'pending',
    ordered_by_doctor_id: actor().doctorId,
    completed_at: null,
    completed_by_uid: null,
    created_at: now(),
    updated_at: now(),
  }
  addDemoRow('orders', row)
  return { success: true, data: row }
}

const CATALOG_KIND = { lab: { kind: 'lab_orders', column: 'lab_product_id', products: LAB_PRODUCTS }, medication: { kind: 'medication_orders', column: 'medication_product_id', products: MEDICATION_PRODUCTS } } as const

function addCatalogOrders(e: DemoEncounter, b: Body) {
  const config = CATALOG_KIND[b.kind as keyof typeof CATALOG_KIND]
  const rows = Array.isArray(b.rows) ? (b.rows as Array<{ product_id?: unknown; qty?: unknown }>) : []
  if (!config || !rows.length) return badRequest('Invalid order')
  const created = rows.map((r) => {
    const id = Number(r.product_id)
    const product = config.products.find((x) => x.id === id) ?? { id, category: 'Other', product: `Product #${id}`, price: 0 }
    return addDemoRow(config.kind, { id: nextDemoId(), encounter_id: e.id, [config.column]: id, qty: Number(r.qty) || 1, created_at: now(), updated_at: now(), product })
  })
  return { success: true, data: created }
}

function catalogOrderFor(e: DemoEncounter, kind: string, orderId: number) {
  const orders = catalogOrdersFor(e)
  return kind === 'lab' ? orders.labs.find((o) => o.id === orderId) : kind === 'medication' ? orders.medications.find((o) => o.id === orderId) : undefined
}

const rxLocked = (e: DemoEncounter) =>
  e.status === 'completed'
    ? 'Prescriptions cannot be changed after the encounter is completed'
    : e.queue.length > 0 || e.edits.rx_released
      ? 'Prescriptions were sent to the pharmacy and cannot be changed'
      : null

const RX_FIELDS = ['medication_name', 'dosage', 'dosage_instruction', 'instructions', 'strength', 'route', 'frequency', 'duration', 'quantity', 'notes'] as const

function rxFields(b: Body) {
  const out: Record<string, unknown> = {}
  for (const k of RX_FIELDS) if (k in b) out[k] = str(b[k])
  if ('refills' in b) out.refills = num(b.refills) ?? 0
  return out
}

function addPrescription(e: DemoEncounter, b: Body) {
  const locked = rxLocked(e)
  if (locked) return badRequest(locked)
  if (!str(b.medication_name)) return badRequest('Medication name is required')
  const prescriber = e.provider?.doctor_id ?? actor().doctorId
  if (prescriber == null) return badRequest('Assign a doctor to this encounter before adding prescriptions')
  const row: EncounterRxRow = {
    id: nextDemoId(),
    patient_id: e.patient.id,
    encounter_id: e.id,
    prescriber_doctor_id: prescriber,
    pharmacy_id: e.edits.pharmacy_id ?? pharmacyFor(e.patient.location_id).id,
    medication_name: '',
    dosage: null,
    dosage_instruction: null,
    instructions: null,
    strength: null,
    route: null,
    frequency: null,
    duration: null,
    quantity: null,
    refills: 0,
    status: 'recorded',
    notes: null,
    created_at: now(),
    updated_at: now(),
    ...(rxFields(b) as Partial<EncounterRxRow>),
  }
  addDemoRow('prescriptions', row)
  return { success: true, data: row }
}

function editPrescription(e: DemoEncounter, rxId: number, b: Body) {
  const locked = rxLocked(e)
  if (locked) return badRequest(locked)
  const fields = rxFields(b)
  if (!Object.keys(fields).length) return badRequest('No fields to update')
  if ('medication_name' in fields && !fields.medication_name) return badRequest('Medication name is required')
  const existing = prescriptionsFor(e).find((r) => r.id === rxId)
  if (!existing) return notFound('Prescription')
  patchDemoRow('prescriptions', rxId, { ...fields, updated_at: now() })
  return { success: true, data: prescriptionsFor(e).find((r) => r.id === rxId) }
}

function removePrescription(e: DemoEncounter, rxId: number) {
  const locked = rxLocked(e)
  if (locked) return badRequest(locked)
  const existing = prescriptionsFor(e).find((r) => r.id === rxId)
  if (!existing) return notFound('Prescription')
  // Soft delete, as on the server: the row stays, marked cancelled, and drops out of the list.
  const updated = { ...existing, status: 'cancelled', updated_at: now() }
  patchDemoRow('prescriptions', rxId, { status: 'cancelled', updated_at: updated.updated_at })
  return { success: true, data: updated }
}

function sendPrescriptions(e: DemoEncounter) {
  if (getDemoRole() !== 'doctor') return badRequest('Only physicians can send prescriptions to the pharmacy')
  if (e.queue.length > 0 || e.edits.rx_released) return badRequest('Prescriptions were already sent to the pharmacy for this encounter')
  const rows = prescriptionsFor(e)
  if (!rows.length) return badRequest('Add a prescription before sending to the pharmacy')
  patchDemoRow('encounters', e.id, { rx_released: true, updated_at: now() })
  // Put the prescriptions in the admin's pharmacy queue, as the real route does.
  const who = actor()
  const location = demoLocation(e.patient.location_id) as ReturnType<typeof demoLocation> | undefined
  const pharmacy = pharmacyFor(e.patient.location_id)
  const sentAt = now()
  for (const rx of rows) {
    addDemoRow('queue', {
      id: nextDemoId(),
      encounter_id: e.id,
      prescription_id: rx.id,
      patient_id: e.patient.id,
      pharmacy_id: rx.pharmacy_id ?? pharmacy.id,
      sender_role: who.role,
      sender_name: who.name,
      admin_status: 'pending',
      sent_to_admin_at: sentAt,
      admin_status_updated_at: null,
      admin_status_updated_by: null,
      admin_status_updated_by_name: null,
      medication_name: rx.medication_name,
      strength: rx.strength,
      dosage_instruction: rx.dosage_instruction,
      quantity: rx.quantity,
      refills: rx.refills,
      patient_first_name: e.patient.first_name,
      patient_last_name: e.patient.last_name,
      patient_gender: e.patient.gender,
      encounter_code: `ENC-${e.appointmentId}-${e.id}`,
      location_id: location?.id ?? null,
      location_title: location?.title ?? null,
      pharmacy_name: pharmacy.name,
      pharmacy_address: pharmacy.address,
      pharmacy_phone: pharmacy.phone,
      pharmacy_email: pharmacy.email,
    } satisfies AdminPrescriptionReadyRow)
  }
  return { success: true, data: rows, released: true }
}

function completeVisit(e: DemoEncounter) {
  if (!isImmigration(e) && getDemoRole() !== 'doctor') return json({ error: 'Only physicians can complete encounters' }, 403)
  setStatus(e, 'completed')
  if (isImmigration(e)) patchDemoRow('i693_cases', e.id, { status: 'completed', status_updated_at: now(), updated_at: now() })
  return { success: true, status: 'completed' as const }
}

function addAmendment(e: DemoEncounter, b: Body) {
  for (const k of SOAP_FIELDS) if (!str(b[k])) return badRequest(`${SOAP_LABEL[k]} is required`)
  const soap = doctorSoapFor(e)
  if (!soap) return badRequest('Save the original doctor SOAP note before adding amendments')
  const who = actor()
  const amendment: AmendmentNoteRow = {
    id: nextDemoId(),
    encounter_id: e.id,
    doctor_soapnote_id: soap.id,
    doctor_id: who.doctorId ?? soap.doctor_id ?? 0,
    subjective_text: str(b.subjective_text),
    objective_text: str(b.objective_text),
    assessment_text: str(b.assessment_text),
    plan_text: str(b.plan_text),
    amended_by: who.uid,
    amended_by_name: who.name,
    amended_by_role: who.role,
    created_at: now(),
  }
  addDemoRow('amendments', amendment)
  return json({ amendment }, 201)
}

const amendmentsFor = (e: DemoEncounter) => added<AmendmentNoteRow>('amendments').filter((a) => a.encounter_id === e.id)

function saveI693(e: DemoEncounter, b: Body) {
  if (!isImmigration(e)) return badRequest('Not an immigration encounter')
  const form_data = mergeI693Form((b.form_data as Partial<I693FormData> | undefined) ?? {})
  const status = str(b.status) ?? 'draft'
  patchDemoRow('i693', e.patient.id, { form_data, status, updated_at: now() })
  const submission = (i693Form(e) as { submission: I693SubmissionRow | null }).submission
  return { success: true, data: { id: submission?.id ?? nextDemoId(), encounter_id: e.id, patient_id: e.patient.id, form_data, status } }
}

function updateCase(e: DemoEncounter, b: Body) {
  const c = caseFor(e)
  if (!c) return badRequest('Not an immigration encounter')
  if (b.resync) return { data: c }
  const who = actor()
  const fields: Partial<ImmigrationCaseRow> = { updated_at: now() }
  if (typeof b.status === 'string') Object.assign(fields, { status: b.status, status_updated_by: who.uid, status_updated_by_name: who.name, status_updated_at: now() })
  for (const k of ['is_delivered', 'delivery_type', 'delivery_date', 'notes'] as const) if (k in b) Object.assign(fields, { [k]: b[k] })
  patchDemoRow('i693_cases', e.id, fields)
  return { data: caseFor(e) }
}

function saveRooming(e: DemoEncounter, b: Body) {
  const stamp = (checked: unknown) => (checked ? now() : null)
  const fields: EncounterEdits = { updated_at: now() }
  if (typeof b.identity_verified === 'boolean') fields.identity_verified_at = stamp(b.identity_verified)
  if (typeof b.prescribing_location_ack === 'boolean') fields.prescribing_location_ack_at = stamp(b.prescribing_location_ack)
  if (typeof b.ma_supervision_ack === 'boolean') fields.ma_supervision_ack_at = stamp(b.ma_supervision_ack)
  if (typeof b.ready_for_doctor === 'boolean') fields.ready_for_doctor_at = stamp(b.ready_for_doctor)
  if ('ma_exam_findings' in b) fields.ma_exam_findings = str(b.ma_exam_findings)
  if ('pharmacy_id' in b) fields.pharmacy_id = num(b.pharmacy_id)
  if (b.consent_ack && typeof b.consent_ack === 'object') {
    const signedAt = now()
    const consent = Object.fromEntries(
      Object.entries(b.consent_ack as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : v === true ? [[k, signedAt]] : []))
    )
    fields.consent_ack = consent
    fields.program_type = 'immigration' in consent ? IMMIGRATION_PROGRAM : isImmigration(e) ? null : e.edits.program_type ?? null
  }
  patchDemoRow('encounters', e.id, fields as Record<string, unknown>)
  return { success: true, data: encounterRow(findEncounter(e.id) ?? e) }
}

function changeService(e: DemoEncounter, b: Body) {
  const service = DEMO_SERVICES.find((x) => x.id === Number(b.service_id))
  if (!service) return badRequest('Valid service_id is required')
  patchDemoRow('encounters', e.id, { service_id: service.id, updated_at: now() })
  return { ok: true, service: { id: service.id, title_en: service.title, title_es: SERVICE_TITLE_ES[service.id] ?? null } }
}

function uploadDocument(p: DemoPatient, b: Body) {
  // Uploads are multipart, so the file itself never reaches the demo; store a labelled placeholder.
  const label = str(b.document_label) ?? 'other'
  const name = str(b.document_name) ?? 'Uploaded document'
  const who = actor()
  const file_url = placeholderImage(name, `${demoFullName(p)} · uploaded in demo mode`, '#475569')
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'document'
  const document = addDemoRow('documents', {
    id: `demo-upload-${nextDemoId()}`,
    patient_id: p.id,
    document_name: name,
    document_label: label,
    file_url,
    file_name: `${slug}.svg`,
    file_size: file_url.length,
    file_type: 'image/svg+xml',
    uploaded_by: who.uid,
    uploaded_by_name: who.name,
    created_at: now(),
  } satisfies PatientDocument)
  return json({ document }, 201)
}

function deleteDocument(p: DemoPatient, docId: string) {
  if (!documentsFor(p).some((d) => d.id === docId)) return json({ error: 'Document not found' }, 404)
  removeDemoRow('documents', docId)
  return { success: true }
}

/** Routes a save for one encounter, answering 404 for an unknown id. */
const onEncounter = (handle: (e: DemoEncounter, b: Body, req: DemoRequest) => unknown) => (req: DemoRequest) =>
  withEncounter(req.params, (e) => handle(e, bodyOf(req), req))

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
        amendments: amendmentsFor(e),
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
        if (!patch('exam', e.id) && (e.created || !reached(e.baseStatus, 'in_consultation'))) {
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
          released: e.queue.length > 0 || e.edits.rx_released === true,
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
      const e = allEncounters().find((x) => x.appointmentId === id)
      if (e) return { data: { id: e.id, status: e.status } }
      return FUTURE_VISITS.some((v) => v.appointmentId === id) ? { data: null } : notFound('Appointment')
    },
  },

  { path: /^\/api\/patients\/(\d+)$/, respond: ({ params }) => withPatient(params, (p) => ({ patient: patientFile(p) })) },
  { path: /^\/api\/patients\/(\d+)\/encounters$/, respond: ({ params }) => withPatient(params, (p) => ({ encounters: patientEncounters(p).map(encounterListRow) })) },
  { path: /^\/api\/patients\/(\d+)\/clinical-history$/, respond: ({ params }) => withPatient(params, clinicalHistory) },
  { path: /^\/api\/patients\/(\d+)\/documents$/, respond: ({ params }) => withPatient(params, (p) => ({ documents: documentsFor(p) })) },

  // ── Saves ──
  {
    method: 'PATCH',
    path: new RegExp(`^${E}\\/status$`),
    respond: onEncounter((e, b) => {
      const status = str(b.status) as EncounterStatus | null
      if (!status || !STATUS_ORDER.includes(status)) return badRequest('Invalid encounter status')
      setStatus(e, status)
      return { success: true, data: { id: e.id, status } }
    }),
  },
  {
    method: 'POST',
    path: new RegExp(`^${E}\\/vitals$`),
    respond: onEncounter((e, b) => {
      const out = saveVitals(e, b)
      return out instanceof Response ? out : { success: true, data: out.row, last_audit: out.last_audit }
    }),
  },
  {
    method: 'PUT',
    path: new RegExp(`^${E}\\/vitals$`),
    respond: onEncounter((e, b) => {
      const out = saveVitals(e, b)
      return out instanceof Response ? out : { data: out.row, last_audit: out.last_audit }
    }),
  },
  { method: 'PUT', path: new RegExp(`^${E}\\/intake$`), respond: onEncounter(saveIntake) },
  { method: 'PUT', path: new RegExp(`^${E}\\/patient-info$`), respond: onEncounter(savePatientInfo) },
  { method: 'PUT', path: new RegExp(`^${E}\\/doctor-soap$`), respond: onEncounter(saveDoctorSoap) },
  {
    method: 'POST',
    path: new RegExp(`^${E}\\/doctor-soap\\/email$`),
    respond: onEncounter((e) =>
      e.patient.email
        ? { success: true, data: { message_id: `demo-${nextDemoId()}`, patient_email: e.patient.email, sent_at: now() } }
        : badRequest('Patient has no email address on file')
    ),
  },
  { method: 'PATCH', path: new RegExp(`^${E}\\/physical-examination$`), respond: onEncounter(saveExam) },
  { method: 'POST', path: new RegExp(`^${E}\\/diagnoses$`), respond: onEncounter(addDiagnoses) },
  {
    method: 'DELETE',
    path: new RegExp(`^${E}\\/diagnoses\\/(\\d+)$`),
    respond: onEncounter((e, _b, req) => {
      const id = Number(req.params[1])
      if (!diagnosesFor(e).some((d) => d.id === id)) return notFound('Diagnosis')
      removeDemoRow('diagnoses', id)
      return { success: true }
    }),
  },
  { method: 'POST', path: new RegExp(`^${E}\\/orders$`), respond: onEncounter(addOrder) },
  { method: 'POST', path: new RegExp(`^${E}\\/catalog-orders$`), respond: onEncounter(addCatalogOrders) },
  {
    method: 'PATCH',
    path: new RegExp(`^${E}\\/catalog-orders\\/(lab|medication)\\/(\\d+)$`),
    respond: onEncounter((e, b, req) => {
      const [, kind, orderId] = req.params
      const qty = num(b.qty)
      if (!qty || qty < 1 || qty > 999) return badRequest('Invalid quantity')
      if (!catalogOrderFor(e, kind!, Number(orderId))) return notFound('Order')
      patchDemoRow(CATALOG_KIND[kind as keyof typeof CATALOG_KIND].kind, Number(orderId), { qty, updated_at: now() })
      return { success: true, data: catalogOrderFor(e, kind!, Number(orderId)) }
    }),
  },
  {
    method: 'DELETE',
    path: new RegExp(`^${E}\\/catalog-orders\\/(lab|medication)\\/(\\d+)$`),
    respond: onEncounter((e, _b, req) => {
      const [, kind, orderId] = req.params
      if (!catalogOrderFor(e, kind!, Number(orderId))) return notFound('Order')
      removeDemoRow(CATALOG_KIND[kind as keyof typeof CATALOG_KIND].kind, Number(orderId))
      return { success: true }
    }),
  },
  { method: 'POST', path: new RegExp(`^${E}\\/prescriptions$`), respond: onEncounter(addPrescription) },
  { method: 'POST', path: new RegExp(`^${E}\\/prescriptions\\/send-ready$`), respond: onEncounter(sendPrescriptions) },
  { method: 'PATCH', path: new RegExp(`^${E}\\/prescriptions\\/(\\d+)$`), respond: onEncounter((e, b, req) => editPrescription(e, Number(req.params[1]), b)) },
  { method: 'DELETE', path: new RegExp(`^${E}\\/prescriptions\\/(\\d+)$`), respond: onEncounter((e, _b, req) => removePrescription(e, Number(req.params[1]))) },
  { method: 'POST', path: new RegExp(`^${E}\\/complete$`), respond: onEncounter(completeVisit) },
  { method: 'POST', path: new RegExp(`^${E}\\/amendments$`), respond: onEncounter(addAmendment) },
  { method: 'PUT', path: new RegExp(`^${E}\\/i693$`), respond: onEncounter(saveI693) },
  { method: 'PATCH', path: /^\/api\/i693\/cases\/(\d+)$/, respond: onEncounter(updateCase) },
  { method: 'PATCH', path: new RegExp(`^${E}\\/rooming$`), respond: onEncounter(saveRooming) },
  { method: 'PATCH', path: new RegExp(`^${E}\\/service$`), respond: onEncounter(changeService) },
  { method: 'POST', path: new RegExp(`^${E}\\/icd-suggestions$`), respond: ({ params }) => withEncounter(params, icdSuggestions) },
  { method: 'POST', path: /^\/api\/patients\/(\d+)\/documents$/, respond: (req) => withPatient(req.params, (p) => uploadDocument(p, bodyOf(req))) },
  { method: 'DELETE', path: /^\/api\/patients\/(\d+)\/documents\/([^/]+)$/, respond: ({ params }) => withPatient(params, (p) => deleteDocument(p, decodeURIComponent(params[1]!))) },
]
