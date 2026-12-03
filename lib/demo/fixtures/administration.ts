import type { DemoRoute } from '@/lib/demo/demo-mode'
import {
  DEMO_LOCATIONS,
  DEMO_PATIENTS,
  DEMO_SERVICES,
  DEMO_STAFF,
  DEMO_TENANTS,
  demoLocation,
  demoPage,
  demoTenant,
  demoTimestamp,
} from '@/lib/demo/fixtures/base'
import { DEFAULT_WEEKLY_HOURS, serializeOpeningHours } from '@/lib/locations/hours'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import type { AdminService } from '@/lib/services/admin-service'
import type { ReleaseLogRow } from '@/lib/release-logs/types'
import type { SignupRequestRow, SignupRequestStatus } from '@/lib/signup-requests/types'
import type { SupportTicket, TicketMessage } from '@/lib/support/types'
import type { TenantRow } from '@/lib/tenants/types'

/** Fixtures for the administration side of the admin area: staff, sites, catalog, support. */

const DEMO_ADMIN = { uid: '00000000-0000-4000-8000-0000000000ad', name: 'Demo Administrator', email: 'admin@demo.example.com' }

const DEMO_MANAGER = {
  uid: '00000000-0000-4000-8000-000000000b01',
  full_name: 'Rachel Kim',
  email: 'rachel.kim@lakeside.example.com',
  tenant_id: 902,
}

/** 1×1 transparent PNG, so the QR list never loads an external image. */
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

const OPENING_HOURS = serializeOpeningHours(DEFAULT_WEEKLY_HOURS)

const contains = (value: string | null | undefined, term: string) =>
  (value ?? '').toLowerCase().includes(term.toLowerCase())

// ── Tenants & locations ──────────────────────────────────────────────────────

const tenantRows = (): TenantRow[] =>
  DEMO_TENANTS.map((t, i) => ({
    id: t.id,
    name: t.name,
    tenant_code: t.tenant_code,
    is_active: true,
    created_at: demoTimestamp(-400 + i * 60, 9),
    updated_at: demoTimestamp(-30 + i * 5, 11),
  }))

const locationRows = (): AdminLocationRow[] =>
  DEMO_LOCATIONS.map((l, i) => {
    const tenant = demoTenant(l.tenant_id)
    return {
      id: l.id,
      title: l.title,
      location_code: l.location_code,
      location_group: tenant.name,
      address: l.address,
      phone: l.phone,
      email: l.email,
      opening_hours: OPENING_HOURS,
      google_map_url: null,
      is_active: l.is_active,
      tenant_id: l.tenant_id,
      external_location_id: i === 3 ? null : 701 + i,
      tenant_name: tenant.name,
      tenant_code: tenant.tenant_code,
      created_at: demoTimestamp(-380 + i * 40, 10),
      updated_at: demoTimestamp(-20 + i * 4, 15),
    }
  })

function listLocations(url: URL) {
  const search = url.searchParams.get('search') ?? ''
  const status = url.searchParams.get('status') ?? 'all'
  const sort = url.searchParams.get('sort') ?? 'title_asc'
  const tenantId = Number(url.searchParams.get('tenant_id')) || null

  const rows = locationRows()
    .filter((r) => !tenantId || r.tenant_id === tenantId)
    .filter((r) => status === 'all' || (status === 'active' ? r.is_active : !r.is_active))
    .filter((r) => !search || [r.title, r.address, r.location_code, r.tenant_name].some((v) => contains(v, search)))
    .sort((a, b) =>
      sort === 'title_desc'
        ? b.title.localeCompare(a.title)
        : sort === 'updated_desc'
          ? (b.updated_at ?? '').localeCompare(a.updated_at ?? '')
          : a.title.localeCompare(b.title)
    )

  // Configurations pages through with pageSize until a short page comes back.
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.max(1, Number(url.searchParams.get('pageSize')) || 20)
  return { data: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize }
}

const configurationRows = () =>
  DEMO_LOCATIONS.map((l, i) => ({
    location_id: l.id,
    portal_enabled: i < 2,
    emr_enabled: l.is_active,
    service_ids: DEMO_SERVICES.filter((s, j) => s.is_active && (j + i) % 4 !== 3).map((s) => s.id),
  }))

function qrRows() {
  return DEMO_LOCATIONS.map((l, i) => {
    const tenant = demoTenant(l.tenant_id)
    const portalId = i === 2 ? null : 701 + i
    const ready = i === 0 || i === 3
    return {
      id: l.id,
      title: l.title,
      is_active: l.is_active,
      tenant_id: l.tenant_id,
      tenant_name: tenant.name,
      portal_location_id: portalId,
      qr_image_url: ready ? PIXEL : null,
      intake_url: ready ? `https://intake.example.com/l/${portalId}` : null,
      qr_created_at: ready ? demoTimestamp(-45 + i, 10) : null,
    }
  })
}

// ── Services ─────────────────────────────────────────────────────────────────

const SERVICE_ES: Record<number, string> = {
  9201: 'Examen médico de inmigración (I-693)',
  9202: 'Consulta de atención primaria',
  9203: 'Consulta por telemedicina',
  9204: 'Programa de pérdida de peso',
  9205: 'Análisis de laboratorio',
}

const adminServices = (): AdminService[] =>
  DEMO_SERVICES.map((s) => ({
    id: s.id,
    title_en: s.title,
    title_es: SERVICE_ES[s.id] ?? s.title,
    description_en: `${s.title} at any Sunrise or Lakeside clinic. Walk-ins welcome; most visits take under an hour.`,
    description_es: `${SERVICE_ES[s.id] ?? s.title} en cualquier clínica Sunrise o Lakeside.`,
    image: null,
    icon: null,
    slug: s.slug,
  }))

// ── Staff ────────────────────────────────────────────────────────────────────

function staffUsers() {
  const loc = (id: number) => {
    const l = demoLocation(id)
    return { id: l.id, title: l.title, address: l.address, location_code: l.location_code }
  }
  const staff = DEMO_STAFF.map((s, i) => ({
    uid: s.uid,
    role: s.role,
    full_name: s.full_name,
    email: s.email,
    active: true,
    created_at: demoTimestamp(-300 + i * 25, 9),
    avatar_id: null,
    avatar_url: null,
    assigned_locations: s.location_ids.map(loc),
    locations_from_tenant: false,
    npi: s.npi ?? null,
    compliance_access: s.role === 'doctor',
  }))
  const manager = {
    uid: DEMO_MANAGER.uid,
    role: 'clinic_manager',
    full_name: DEMO_MANAGER.full_name,
    email: DEMO_MANAGER.email,
    active: true,
    created_at: demoTimestamp(-60, 13),
    avatar_id: null,
    avatar_url: null,
    assigned_locations: DEMO_LOCATIONS.filter((l) => l.tenant_id === DEMO_MANAGER.tenant_id).map((l) => loc(l.id)),
    locations_from_tenant: true,
    npi: null,
    compliance_access: false,
  }
  const former = {
    uid: '00000000-0000-4000-8000-000000000a07',
    role: 'nurse',
    full_name: 'Derek Shaw, LVN',
    email: 'derek.shaw@lakeside.example.com',
    active: false,
    created_at: demoTimestamp(-500, 9),
    avatar_id: null,
    avatar_url: null,
    assigned_locations: [loc(9104)],
    locations_from_tenant: false,
    npi: null,
    compliance_access: false,
  }
  return [...staff, manager, former]
}

// ── Signups ──────────────────────────────────────────────────────────────────

const SIGNUPS: SignupRequestRow[] = [
  {
    id: 'd0000000-0000-4000-8000-00000000c001',
    user_id: 'd0000000-0000-4000-8000-00000000c101',
    status: 'pending',
    contact_name: 'Teresa Alvarado',
    email: 'teresa@brightpathclinic.example.com',
    tenant_name: 'BrightPath Clinic',
    location_name: 'BrightPath — Katy',
    location_address: '23500 Cinco Ranch Blvd, Katy, TX 77494',
    location_phone: '(281) 555-0121',
    location_email: 'katy@brightpathclinic.example.com',
    tenant_id: null,
    location_id: null,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: demoTimestamp(-1, 9, 40),
    updated_at: demoTimestamp(-1, 9, 40),
  },
  {
    id: 'd0000000-0000-4000-8000-00000000c002',
    user_id: 'd0000000-0000-4000-8000-00000000c102',
    status: 'pending',
    contact_name: 'Samir Haddad',
    email: 'samir@gulfcoastcare.example.com',
    tenant_name: 'Gulf Coast Care',
    location_name: 'Gulf Coast Care — Galveston',
    location_address: '2400 Broadway Ave, Galveston, TX 77550',
    location_phone: '(409) 555-0122',
    location_email: 'galveston@gulfcoastcare.example.com',
    tenant_id: null,
    location_id: null,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: demoTimestamp(-3, 14, 5),
    updated_at: demoTimestamp(-3, 14, 5),
  },
  {
    id: 'd0000000-0000-4000-8000-00000000c003',
    user_id: DEMO_MANAGER.uid,
    status: 'approved',
    contact_name: DEMO_MANAGER.full_name,
    email: DEMO_MANAGER.email,
    tenant_name: 'Lakeside Medical Group',
    location_name: 'Lakeside — Clear Lake',
    location_address: '18000 Space Center Blvd, Houston, TX 77058',
    location_phone: '(281) 555-0103',
    location_email: 'clearlake@lakeside.example.com',
    tenant_id: 902,
    location_id: 9103,
    reviewed_by: DEMO_ADMIN.uid,
    reviewed_at: demoTimestamp(-60, 13),
    review_note: null,
    created_at: demoTimestamp(-62, 10, 15),
    updated_at: demoTimestamp(-60, 13),
  },
  {
    id: 'd0000000-0000-4000-8000-00000000c004',
    user_id: null,
    status: 'rejected',
    contact_name: 'Bill Turner',
    email: 'bill@quickscripts.example.com',
    tenant_name: 'QuickScripts Online',
    location_name: 'QuickScripts HQ',
    location_address: '100 Main St, Dallas, TX 75201',
    location_phone: '(214) 555-0124',
    location_email: 'hq@quickscripts.example.com',
    tenant_id: null,
    location_id: null,
    reviewed_by: DEMO_ADMIN.uid,
    reviewed_at: demoTimestamp(-12, 16),
    review_note: 'Not a clinic — online prescription service only.',
    created_at: demoTimestamp(-14, 11, 30),
    updated_at: demoTimestamp(-12, 16),
  },
]

// ── Audit trail ──────────────────────────────────────────────────────────────

const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
const UA_IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

function auditRows() {
  const actions: Array<{ action: string; resource_type: string; page: string; withPatient?: boolean }> = [
    { action: 'user_logged_in', resource_type: 'auth', page: '/login' },
    { action: 'patient_viewed', resource_type: 'patient', page: '/dashboard/patients-history', withPatient: true },
    { action: 'encounter_viewed', resource_type: 'encounter', page: '/dashboard/flowboard', withPatient: true },
    { action: 'vitals_recorded', resource_type: 'encounter', page: '/dashboard/nurse-flowboard', withPatient: true },
    { action: 'prescription_created', resource_type: 'prescription', page: '/dashboard/flowboard', withPatient: true },
    { action: 'i693_saved', resource_type: 'i693', page: '/dashboard/i-693', withPatient: true },
    { action: 'document_uploaded', resource_type: 'document', page: '/dashboard/patients-history', withPatient: true },
    { action: 'appointment_created', resource_type: 'appointment', page: '/dashboard/appointments', withPatient: true },
    { action: 'page_view', resource_type: 'page', page: '/dashboard' },
    { action: 'user_logged_out', resource_type: 'auth', page: '/dashboard' },
  ]
  const actors = [
    ...DEMO_STAFF.map((s) => ({ id: s.uid, name: s.full_name, email: s.email, role: s.role })),
    { id: DEMO_ADMIN.uid, name: DEMO_ADMIN.name, email: DEMO_ADMIN.email, role: 'admin' },
  ]

  const rows = []
  for (let i = 0; i < 64; i++) {
    const a = actions[(i * 7) % actions.length]!
    const actor = actors[(i * 5) % actors.length]!
    const patient = DEMO_PATIENTS[(i * 3) % DEMO_PATIENTS.length]!
    const day = -Math.floor(i / 9)
    rows.push({
      id: `d0000000-0000-4000-8000-0000000a${String(1000 + i)}`,
      user_id: actor.id,
      user_email: actor.email,
      user_name: actor.name,
      user_role: actor.role,
      action: a.action,
      resource_type: a.resource_type,
      resource_id: a.withPatient ? String(patient.id) : null,
      page_url: `https://memr.example.com${a.page}`,
      ip_address: `10.0.${(i % 4) + 1}.${20 + (i % 30)}`,
      user_agent: i % 3 === 0 ? UA_IPAD : UA_MAC,
      metadata: a.withPatient ? { patient_code: patient.patient_code } : null,
      created_at: demoTimestamp(day, 17 - (i % 9), (i * 13) % 60),
    })
  }
  return rows
}

function listAudit(url: URL) {
  const action = url.searchParams.get('action') ?? ''
  const role = url.searchParams.get('role') ?? ''
  const search = url.searchParams.get('search') ?? ''
  const from = url.searchParams.get('from') ?? ''
  const to = url.searchParams.get('to') ?? ''

  const rows = auditRows()
    .filter((r) => !action || r.action === action)
    .filter((r) => !role || r.user_role === role)
    .filter((r) => !from || r.created_at >= from)
    .filter((r) => !to || r.created_at <= to)
    .filter((r) => !search || [r.user_email, r.user_name, r.action, r.resource_type].some((v) => contains(v, search)))

  const { page, limit, total, rows: pageRows } = demoPage(rows, url, 50)
  return { rows: pageRows, total, page, limit }
}

// ── Pharmacies ───────────────────────────────────────────────────────────────

export const PHARMACIES = [
  ['Midtown Community Pharmacy', '1310 Elm St, Houston, TX 77002', '(713) 555-0141', 'rx@midtownpharmacy.example.com'],
  ['Heights Family Drug', '601 W 19th St, Houston, TX 77008', '(713) 555-0142', 'orders@heightsdrug.example.com'],
  ['Bayou Care Pharmacy', '2200 Bay Area Blvd, Houston, TX 77058', '(281) 555-0143', null],
  ['Clear Lake Apothecary', '1020 NASA Pkwy, Houston, TX 77058', '(281) 555-0144', 'refills@clearlakerx.example.com'],
  ['Pasadena Value Pharmacy', '3402 Spencer Hwy, Pasadena, TX 77504', null, null],
  ['Westside Health Mart', '9800 Westheimer Rd, Houston, TX 77042', '(713) 555-0146', 'westside@healthmart.example.com'],
  ['Galleria Specialty Rx', '5085 Westheimer Rd, Houston, TX 77056', '(713) 555-0147', 'specialty@galleriarx.example.com'],
  ['Northside Discount Drugs', '7400 N Shepherd Dr, Houston, TX 77091', '(713) 555-0148', null],
] as const

function listPharmacies(url: URL) {
  const search = url.searchParams.get('search') ?? ''
  const contactFilter = url.searchParams.get('contactFilter') ?? 'all'
  const sort = url.searchParams.get('sort') ?? 'updated_desc'

  const rows = PHARMACIES.map(([name, address, phone, email], i) => ({
    id: 9601 + i,
    name,
    address,
    phone,
    email,
    distanceMiles: null,
    created_at: demoTimestamp(-200 + i * 10, 10),
    updated_at: demoTimestamp(-i * 3, 15 - (i % 5)),
    linked_encounter_count: (i * 7) % 19,
  }))
    .filter((r) => !search || [r.name, r.address, r.phone, r.email, String(r.id)].some((v) => contains(v, search)))
    .filter((r) =>
      contactFilter === 'with-contact'
        ? Boolean(r.phone || r.email)
        : contactFilter === 'missing-contact'
          ? !r.phone && !r.email
          : true
    )
    .sort((a, b) =>
      sort === 'name_asc'
        ? a.name.localeCompare(b.name)
        : sort === 'name_desc'
          ? b.name.localeCompare(a.name)
          : b.updated_at.localeCompare(a.updated_at)
    )

  const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
  const pageSize = Math.max(1, Number(url.searchParams.get('pageSize')) || 20)
  return { data: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize }
}

// ── Consent forms ────────────────────────────────────────────────────────────

const FORM_TEMPLATES: Array<[string, string]> = [
  [
    'General Consent to Treatment',
    '<h2>Consent to Treatment</h2><p>I, {{PATIENT_NAME}}, consent to examination and treatment by the providers of this clinic.</p><p>Date: {{DATE}}</p><p>Signature: {{PATIENT_/_GUARDIAN_SIGNATURE}}</p>',
  ],
  [
    'HIPAA Notice of Privacy Practices',
    '<h2>Notice of Privacy Practices</h2><p>{{PATIENT_NAME}} acknowledges receipt of this clinic\'s Notice of Privacy Practices.</p><p>Signature: {{PATIENT_/_GUARDIAN_SIGNATURE}} — {{DATE}}</p>',
  ],
  [
    'Telemedicine Consent',
    '<h2>Telemedicine Consent</h2><p>I agree to receive care by secure video. I understand its limits and may request an in-person visit.</p><p>{{PATIENT_NAME}} · {{DATE}}</p><p>{{PATIENT_/_GUARDIAN_SIGNATURE}}</p>',
  ],
  [
    'Immigration Exam Authorization',
    '<h2>Authorization for Form I-693 Examination</h2><p>{{PATIENT_NAME}} authorizes the civil surgeon to perform the required examination and vaccinations.</p><p>Physician: {{PHYSICIAN_SIGNATURE}}</p>',
  ],
]

function formRows() {
  return DEMO_TENANTS.flatMap((tenant, ti) =>
    FORM_TEMPLATES.slice(0, ti === 0 ? 4 : 3).map(([name, html], i) => ({
      id: 9701 + ti * 10 + i,
      tenant_id: tenant.id,
      name,
      is_active: !(ti === 1 && i === 2),
      html,
      content_updated_at: demoTimestamp(-20 - i * 9, 11),
      created_at: demoTimestamp(-300 + i * 20, 9),
      updated_at: demoTimestamp(-20 - i * 9, 11),
      updated_by: DEMO_ADMIN.uid,
      updated_by_name: DEMO_ADMIN.name,
    }))
  ).sort((a, b) => a.name.localeCompare(b.name))
}

// ── Release logs ─────────────────────────────────────────────────────────────

const RELEASE_LOGS: Array<[string, string, 'upcoming' | 'released', number]> = [
  ['Patient self check-in kiosk', 'Patients scan the clinic QR code and complete intake on their own phone.', 'upcoming', 1],
  ['Lab results inbox', 'Doctors get a single inbox for incoming lab results with sign-off.', 'upcoming', 2],
  ['Spanish consent forms', 'Every consent form can now be signed in Spanish.', 'released', 0],
  ['Prescription edit history', 'See who changed a prescription and when, right in the encounter.', 'released', 0],
  ['Clinic manager role', 'Clinic owners can manage their own staff and see their numbers.', 'released', 0],
]

function releaseLogRows(status: string | null): ReleaseLogRow[] {
  return RELEASE_LOGS.map(([task, description, s, sort], i) => ({
    id: `d0000000-0000-4000-8000-0000000e000${i + 1}`,
    task,
    description,
    status: s,
    sort_order: sort,
    created_by: DEMO_ADMIN.uid,
    created_by_name: DEMO_ADMIN.name,
    released_at: s === 'released' ? demoTimestamp(-7 - i * 11, 16) : null,
    created_at: demoTimestamp(-40 - i * 6, 10),
    updated_at: demoTimestamp(-5 - i, 12),
  }))
    .filter((r) => !status || r.status === status)
    .sort((a, b) =>
      status === 'released'
        ? (b.released_at ?? '').localeCompare(a.released_at ?? '')
        : a.sort_order - b.sort_order || b.created_at.localeCompare(a.created_at)
    )
}

// ── Support ──────────────────────────────────────────────────────────────────

type TicketSeed = {
  subject: string
  status: SupportTicket['status']
  priority: SupportTicket['priority']
  source: SupportTicket['source']
  staff: number
  days: number
  page: string
  thread: string[]
}

const TICKET_SEEDS: TicketSeed[] = [
  {
    subject: 'Vitals not saving on the iPad',
    status: 'open',
    priority: 'high',
    source: 'floating_button',
    staff: 3,
    days: 0,
    page: '/dashboard/nurse-flowboard',
    thread: ['When I press Save on vitals the spinner keeps going and nothing is stored. Happens on the front-desk iPad only.'],
  },
  {
    subject: 'Need a new pharmacy added',
    status: 'in_progress',
    priority: 'normal',
    source: 'support_page',
    staff: 0,
    days: -1,
    page: '/dashboard/pharmacies',
    thread: [
      'Can you add Bayou Care Pharmacy on Bay Area Blvd? Patients keep asking for it.',
      'Thanks Dr. Ruiz — we are adding it now and will confirm once it shows in the list.',
    ],
  },
  {
    subject: 'I-693 PDF export cuts off the last page',
    status: 'open',
    priority: 'urgent',
    source: 'support_page',
    staff: 1,
    days: -2,
    page: '/dashboard/i-693',
    thread: ['The exported I-693 is missing page 12 (vaccination record). The USCIS packet is due tomorrow.'],
  },
  {
    subject: 'Password reset for new nurse',
    status: 'resolved',
    priority: 'low',
    source: 'floating_button',
    staff: 5,
    days: -6,
    page: '/dashboard',
    thread: [
      'Our new nurse Hannah cannot sign in, can you reset her password?',
      'Done — a temporary password was shared with Hannah directly. She will be asked to change it.',
      'Confirmed, she is in. Thank you!',
    ],
  },
  {
    subject: 'Flowboard shows yesterday’s patients',
    status: 'closed',
    priority: 'normal',
    source: 'support_page',
    staff: 4,
    days: -15,
    page: '/dashboard/flowboard',
    thread: [
      'This morning the board still had yesterday’s visits on it.',
      'That was a date filter left on “Yesterday”. Switching it back to Today fixes it.',
    ],
  },
]

function supportTickets(): SupportTicket[] {
  return TICKET_SEEDS.map((seed, i) => {
    const staff = DEMO_STAFF[seed.staff]!
    const id = `d0000000-0000-4000-8000-0000000f000${i + 1}`
    const created = demoTimestamp(seed.days, 9 + i, 10)
    const messages: TicketMessage[] = seed.thread.map((content, j) => {
      const fromAdmin = j % 2 === 1
      return {
        id: `${id.slice(0, -2)}${String(10 + j)}`,
        ticket_id: id,
        sender_id: fromAdmin ? DEMO_ADMIN.uid : staff.uid,
        sender_name: fromAdmin ? DEMO_ADMIN.name : staff.full_name,
        sender_role: fromAdmin ? 'admin' : staff.role,
        content,
        created_at: demoTimestamp(seed.days, Math.min(17, 9 + i + j), 10 + j * 7),
        attachments: [],
      }
    })
    return {
      id,
      subject: seed.subject,
      status: seed.status,
      priority: seed.priority,
      source: seed.source,
      created_by: staff.uid,
      created_by_name: staff.full_name,
      created_by_email: staff.email,
      created_by_role: staff.role,
      page_url: `https://memr.example.com${seed.page}`,
      device_type: seed.source === 'floating_button' ? 'tablet' : 'desktop',
      browser: seed.source === 'floating_button' ? 'Safari 17' : 'Chrome 130',
      os: seed.source === 'floating_button' ? 'iPadOS 17.5' : 'macOS 14.5',
      user_agent: seed.source === 'floating_button' ? UA_IPAD : UA_MAC,
      assigned_to: seed.status === 'open' ? null : DEMO_ADMIN.uid,
      assigned_to_name: seed.status === 'open' ? null : DEMO_ADMIN.name,
      last_message_at: messages[messages.length - 1]!.created_at,
      created_at: created,
      updated_at: messages[messages.length - 1]!.created_at,
      messages,
    }
  })
}

function listTickets(url: URL) {
  const status = url.searchParams.get('status')
  const priority = url.searchParams.get('priority')
  const tickets = supportTickets()
    .filter((t) => !status || t.status === status)
    .filter((t) => !priority || t.priority === priority)
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
    .map(({ messages: _messages, ...ticket }) => ticket)
  return { tickets }
}

// ── Routes ───────────────────────────────────────────────────────────────────

const notFound = (error: string) =>
  new Response(JSON.stringify({ error }), { status: 404, headers: { 'Content-Type': 'application/json' } })

export const ADMINISTRATION_DEMO_ROUTES: DemoRoute[] = [
  { path: /^\/api\/admin\/users$/, respond: () => ({ users: staffUsers(), locations: locationRows().map(({ id, title, address, location_code }) => ({ id, title, address, location_code })) }) },
  {
    path: /^\/api\/admin\/signup-requests$/,
    respond: ({ url }) => {
      const status = url.searchParams.get('status') as SignupRequestStatus | null
      return { data: SIGNUPS.filter((r) => !status || r.status === status) }
    },
  },
  { path: /^\/api\/admin\/audit$/, respond: ({ url }) => listAudit(url) },
  { path: /^\/api\/admin\/locations$/, respond: ({ url }) => listLocations(url) },
  { path: /^\/api\/admin\/tenants$/, respond: () => ({ data: tenantRows() }) },
  { path: /^\/api\/admin\/configurations$/, respond: () => ({ data: configurationRows() }) },
  {
    path: /^\/api\/services$/,
    respond: () => ({
      services: adminServices()
        .map(({ id, title_en, title_es }) => ({ id, title_en, title_es }))
        .sort((a, b) => (a.title_en ?? '').localeCompare(b.title_en ?? '')),
    }),
  },
  { path: /^\/api\/admin\/services$/, respond: () => ({ data: adminServices() }) },
  { path: /^\/api\/pharmacies$/, respond: ({ url }) => listPharmacies(url) },
  {
    path: /^\/api\/admin\/forms$/,
    respond: ({ url }) => {
      const tenantId = Number(url.searchParams.get('tenant_id')) || null
      return { data: formRows().filter((r) => !tenantId || r.tenant_id === tenantId) }
    },
  },
  { path: /^\/api\/admin\/qr$/, respond: () => ({ rows: qrRows() }) },
  { path: /^\/api\/admin\/release-logs$/, respond: ({ url }) => ({ data: releaseLogRows(url.searchParams.get('status')) }) },
  { path: /^\/api\/admin\/release-logs\/seen$/, respond: () => ({ hasUnseen: false }) },
  // The release-logs page marks activity seen on mount; answer so it doesn't count as a refused write.
  { method: 'POST', path: /^\/api\/admin\/release-logs\/seen$/, respond: () => ({ success: true }) },
  { path: /^\/api\/support\/tickets$/, respond: ({ url }) => listTickets(url) },
  {
    path: /^\/api\/support\/tickets\/([^/]+)$/,
    respond: ({ params }) => {
      const ticket = supportTickets().find((t) => t.id === params[0])
      return ticket ? { ticket } : notFound('Ticket not found')
    },
  },
]
