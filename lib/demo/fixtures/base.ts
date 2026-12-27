import { getClinicTodayDateString } from '@/lib/datetime/clinic-timezone'

/**
 * The fictional organisation every demo fixture draws from, so the same clinics,
 * staff and patients show up on every admin page. Names, phone numbers (555-01xx),
 * emails (example.com) and addresses are invented. Dates are relative to today in
 * clinic time so the demo always looks current.
 */

export const DEMO_TENANTS = [
  { id: 901, name: 'Sunrise Family Health', tenant_code: 'SFH' },
  { id: 902, name: 'Lakeside Medical Group', tenant_code: 'LMG' },
]

export const DEMO_LOCATIONS = [
  { id: 9101, tenant_id: 901, title: 'Sunrise — Midtown', location_code: 'SFH-01', address: '1200 Elm St, Houston, TX 77002', phone: '(713) 555-0101', email: 'midtown@sunrise.example.com', is_active: true },
  { id: 9102, tenant_id: 901, title: 'Sunrise — Heights', location_code: 'SFH-02', address: '455 Yale St, Houston, TX 77007', phone: '(713) 555-0102', email: 'heights@sunrise.example.com', is_active: true },
  { id: 9103, tenant_id: 902, title: 'Lakeside — Clear Lake', location_code: 'LMG-01', address: '18000 Space Center Blvd, Houston, TX 77058', phone: '(281) 555-0103', email: 'clearlake@lakeside.example.com', is_active: true },
  { id: 9104, tenant_id: 902, title: 'Lakeside — Pasadena', location_code: 'LMG-02', address: '3100 Red Bluff Rd, Pasadena, TX 77503', phone: '(281) 555-0104', email: 'pasadena@lakeside.example.com', is_active: false },
]

export const DEMO_SERVICES = [
  { id: 9201, title: 'Immigration Medical Exam (I-693)', slug: 'immigration-exam', price: 250, is_active: true },
  { id: 9202, title: 'Primary Care Visit', slug: 'primary-care', price: 95, is_active: true },
  { id: 9203, title: 'Telemedicine Consult', slug: 'telemedicine', price: 65, is_active: true },
  { id: 9204, title: 'Weight Loss Program', slug: 'weight-loss', price: 180, is_active: true },
  { id: 9205, title: 'Lab Work', slug: 'lab-work', price: 40, is_active: false },
]

export type DemoStaff = {
  uid: string
  role: 'doctor' | 'fnp' | 'pa' | 'nurse'
  full_name: string
  email: string
  location_ids: number[]
  doctor_id?: number
  npi?: string
}

export const DEMO_STAFF: DemoStaff[] = [
  { uid: '00000000-0000-4000-8000-000000000a01', role: 'doctor', full_name: 'Dr. Elena Ruiz', email: 'elena.ruiz@sunrise.example.com', location_ids: [9101, 9102], doctor_id: 9301, npi: '1999999901' },
  { uid: '00000000-0000-4000-8000-000000000a02', role: 'doctor', full_name: 'Dr. Marcus Bell', email: 'marcus.bell@lakeside.example.com', location_ids: [9103], doctor_id: 9302, npi: '1999999902' },
  { uid: '00000000-0000-4000-8000-000000000a03', role: 'fnp', full_name: 'Priya Natarajan, FNP', email: 'priya.n@sunrise.example.com', location_ids: [9101], doctor_id: 9303, npi: '1999999903' },
  { uid: '00000000-0000-4000-8000-000000000a04', role: 'nurse', full_name: 'Carmen Ortiz, RN', email: 'carmen.ortiz@sunrise.example.com', location_ids: [9101, 9102] },
  { uid: '00000000-0000-4000-8000-000000000a05', role: 'nurse', full_name: 'Jamal Greene, LVN', email: 'jamal.greene@lakeside.example.com', location_ids: [9103] },
  { uid: '00000000-0000-4000-8000-000000000a06', role: 'nurse', full_name: 'Hannah Cho, RN', email: 'hannah.cho@sunrise.example.com', location_ids: [9102] },
  { uid: '00000000-0000-4000-8000-000000000a07', role: 'pa', full_name: 'Ravi Shah, PA-C', email: 'ravi.shah@lakeside.example.com', location_ids: [9103], doctor_id: 9304, npi: '1999999904' },
]

/** Who the admin appears as in demo mode, in place of their real name and email. */
export const DEMO_ADMIN = { full_name: 'Alex Carter', email: 'alex.carter@sunrise.example.com' }

export const demoDoctors = () => DEMO_STAFF.filter((s) => s.doctor_id != null)

const FIRST = ['Ana', 'Luis', 'Maria', 'James', 'Sofia', 'Daniel', 'Grace', 'Omar', 'Lucia', 'Ethan', 'Fatima', 'Noah', 'Isabel', 'Victor', 'Mei', 'Samuel', 'Rosa', 'Andre', 'Leila', 'Tomas', 'Nadia', 'Kevin', 'Paula', 'Hugo']
const LAST = ['Martinez', 'Nguyen', 'Garcia', 'Okafor', 'Lopez', 'Kim', 'Hernandez', 'Haddad', 'Silva', 'Brooks', 'Rahman', 'Patel', 'Torres', 'Ivanov', 'Chen', 'Mensah', 'Flores', 'Dubois', 'Karimi', 'Reyes', 'Petrov', 'Walsh', 'Moreno', 'Santos']

export type DemoPatient = {
  id: number
  patient_code: string
  first_name: string
  last_name: string
  gender: 'male' | 'female'
  date_of_birth: string
  email: string
  phone: string
  location_id: number
}

export const DEMO_PATIENTS: DemoPatient[] = FIRST.map((first, i) => {
  const location = DEMO_LOCATIONS[i % 3]!
  const id = 95001 + i
  return {
    id,
    patient_code: `PAT-${location.location_code}-${id}`,
    first_name: first,
    last_name: LAST[i]!,
    gender: i % 2 === 0 ? 'female' : 'male',
    date_of_birth: `${1958 + ((i * 7) % 45)}-${String((i % 12) + 1).padStart(2, '0')}-${String(((i * 5) % 27) + 1).padStart(2, '0')}`,
    email: `${first.toLowerCase()}.${LAST[i]!.toLowerCase()}@example.com`,
    phone: `(713) 555-01${String(10 + i).padStart(2, '0')}`,
    location_id: location.id,
  }
})

export const demoFullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`

export const demoLocation = (id: number) => DEMO_LOCATIONS.find((l) => l.id === id)!
export const demoTenant = (id: number) => DEMO_TENANTS.find((t) => t.id === id)!

/** YYYY-MM-DD in clinic time, `days` from today (negative = past). */
export function demoDate(days = 0): string {
  const today = getClinicTodayDateString()
  const d = new Date(`${today}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** ISO timestamp `days` from now at roughly `hour` clinic time (CST offset is close enough for a demo). */
export function demoTimestamp(days = 0, hour = 10, minute = 0): string {
  return `${demoDate(days)}T${String(hour + 6).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`
}

/** Applies `?page=&limit=` (1-based) to a list. */
export function demoPage<T>(rows: T[], url: URL, defaultLimit = 50) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const limit = Math.max(1, Number(url.searchParams.get('limit')) || defaultLimit)
  return { page, limit, total: rows.length, rows: rows.slice((page - 1) * limit, page * limit) }
}

/** The staff member each demo role signs in as (Dr. Elena Ruiz, Carmen Ortiz RN). */
export const DEMO_ROLE_STAFF_UID = {
  doctor: '00000000-0000-4000-8000-000000000a01',
  nurse: '00000000-0000-4000-8000-000000000a04',
} as const
