import { getDemoRole, type DemoRoute } from '@/lib/demo/demo-mode'
import { addDemoRow, added, applyChanges, nextDemoId, patch, patchDemoRow, removeDemoRow } from '@/lib/demo/store'
import {
  DEMO_LOCATIONS,
  DEMO_ROLE_STAFF_UID,
  DEMO_PATIENTS,
  DEMO_SERVICES,
  DEMO_STAFF,
  DEMO_TENANTS,
  demoDate,
  demoLocation,
  demoPage,
  demoTenant,
  demoTimestamp,
} from '@/lib/demo/fixtures/base'
import { DEFAULT_WEEKLY_HOURS, isStructuredOpeningHours, parseOpeningHours, serializeOpeningHours, type WeeklyHours } from '@/lib/locations/hours'
import { sameWeeklyHours } from '@/lib/locations/google-hours'
import {
  canonicalSpecialHours,
  mergeGoogleSpecialDays,
  parseSpecialHours,
  sameSpecialHours,
  serializeSpecialHours,
  upcomingSpecialDays,
  type SpecialDay,
} from '@/lib/locations/special-hours'
import type { GoogleHoursSyncResult } from '@/lib/locations/google-hours-sync'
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

/** Holiday exceptions for the i-th demo location: a closed day and a short day, always ahead of today. */
function demoSpecialHours(i: number): string | null {
  if (i === 0) {
    return serializeSpecialHours([
      { date: demoDate(12), closed: true, label: 'Staff training day', source: 'manual' },
      { date: demoDate(19), closed: false, start: '10:00', end: '14:00', source: 'manual' },
    ])
  }
  if (i === 2) return serializeSpecialHours([{ date: demoDate(25), closed: true, label: 'Holiday', source: 'manual' }])
  return null
}

const contains = (value: string | null | undefined, term: string) =>
  (value ?? '').toLowerCase().includes(term.toLowerCase())

// ── Demo-mode writes ─────────────────────────────────────────────────────────
// Saves from the admin pages are applied to lib/demo/store.ts (this browser's
// localStorage), and the list fixtures below read them back, so a created user
// or an edited location shows up straight away. Responses match the real routes.

type Fields = Record<string, unknown>

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const badRequest = (error: string) => json({ error }, 400)
const notFound = (error: string) => json({ error }, 404)
const conflict = (error: string) => json({ error }, 409)
const nowIso = () => new Date().toISOString()

/** The request body as an object (empty when it is missing or not JSON). */
const fieldsOf = (body: unknown): Fields =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Fields) : {}

const text = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** The keys of `body` that are present (undefined is "not sent"; null clears). */
function sent(body: Fields, keys: readonly string[]): Fields {
  const out: Fields = {}
  for (const k of keys) if (body[k] !== undefined) out[k] = typeof body[k] === 'string' ? (body[k] as string).trim() || null : body[k]
  return out
}

const uuidFor = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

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

const allTenants = (): TenantRow[] => applyChanges('tenants', tenantRows())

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
      special_hours: demoSpecialHours(i),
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

/** Every demo location, including ones created or edited in demo mode. */
const allLocations = (): AdminLocationRow[] => applyChanges('locations', locationRows())

function listLocations(url: URL) {
  const search = url.searchParams.get('search') ?? ''
  const status = url.searchParams.get('status') ?? 'all'
  const sort = url.searchParams.get('sort') ?? 'title_asc'
  const tenantId = Number(url.searchParams.get('tenant_id')) || null

  const rows = allLocations()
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

type ConfigurationRow = { location_id: number; portal_enabled: boolean; emr_enabled: boolean; service_ids: number[] }

const configurationRows = (): ConfigurationRow[] =>
  allLocations().map((l) => {
    const i = DEMO_LOCATIONS.findIndex((d) => d.id === l.id)
    const seeded: ConfigurationRow =
      i >= 0
        ? {
            location_id: l.id,
            portal_enabled: i < 2,
            emr_enabled: l.is_active,
            service_ids: DEMO_SERVICES.filter((s, j) => s.is_active && (j + i) % 4 !== 3).map((s) => s.id),
          }
        : { location_id: l.id, portal_enabled: false, emr_enabled: l.is_active, service_ids: [] }
    return { ...seeded, ...(patch('configurations', l.id) as Partial<ConfigurationRow> | undefined) }
  })

type QrRow = {
  id: number
  title: string
  is_active: boolean
  tenant_id: number | null
  tenant_name: string | null
  portal_location_id: number | null
  qr_image_url: string | null
  intake_url: string | null
  qr_created_at: string | null
}

function qrRows(): QrRow[] {
  return allLocations().map((l) => {
    const i = DEMO_LOCATIONS.findIndex((d) => d.id === l.id)
    const portalId = i < 0 ? null : i === 2 ? null : 701 + i
    const ready = i === 0 || i === 3
    const seeded: QrRow = {
      id: l.id,
      title: l.title,
      is_active: l.is_active,
      tenant_id: l.tenant_id,
      tenant_name: l.tenant_name,
      portal_location_id: portalId,
      qr_image_url: ready ? PIXEL : null,
      intake_url: ready ? `https://intake.example.com/l/${portalId}` : null,
      qr_created_at: ready ? demoTimestamp(-45 + i, 10) : null,
    }
    return { ...seeded, ...(patch('qr', l.id) as Partial<QrRow> | undefined) }
  })
}

/** The QR dialog's shape (lib/qr/location-qr.ts LocationQrResult). */
function locationQr(row: QrRow) {
  return {
    portal_location_id: row.portal_location_id,
    data:
      row.portal_location_id != null && row.qr_image_url
        ? { id: row.portal_location_id, locationid: row.portal_location_id, locationtitle: row.title, qrcode: row.qr_image_url, created_at: row.qr_created_at ?? nowIso() }
        : null,
  }
}

/** Generating a QR links an unsynced location to the portal first, as the bridge does. */
function generateQr(locationId: number) {
  const row = qrRows().find((r) => r.id === locationId)
  if (!row) return notFound('Location not found')
  if (row.qr_image_url && row.portal_location_id != null) return locationQr(row)
  const portalId = row.portal_location_id ?? 800 + (locationId % 100)
  const fields = { portal_location_id: portalId, qr_image_url: PIXEL, intake_url: `https://intake.example.com/l/${portalId}`, qr_created_at: nowIso() }
  patchDemoRow('qr', locationId, fields)
  return locationQr({ ...row, ...fields })
}

const LOCATION_FIELDS = ['title', 'tenant_id', 'location_code', 'location_group', 'address', 'phone', 'email', 'opening_hours', 'special_hours', 'google_map_url', 'is_active'] as const

function tenantColumns(tenantId: unknown) {
  const tenant = typeof tenantId === 'number' ? allTenants().find((t) => t.id === tenantId) : undefined
  return { tenant_id: tenant?.id ?? null, tenant_name: tenant?.name ?? null, tenant_code: tenant?.tenant_code ?? null }
}

function createLocation(body: unknown) {
  const b = fieldsOf(body)
  const title = text(b.title)
  if (!title) return badRequest('Title is required')
  const at = nowIso()
  const row: AdminLocationRow = {
    id: nextDemoId(),
    title,
    location_code: text(b.location_code),
    location_group: text(b.location_group),
    address: text(b.address),
    phone: text(b.phone),
    email: text(b.email),
    opening_hours: text(b.opening_hours) ?? OPENING_HOURS,
    special_hours: canonicalSpecialHours(text(b.special_hours)),
    google_map_url: text(b.google_map_url),
    is_active: b.is_active !== false,
    ...tenantColumns(b.tenant_id),
    external_location_id: null,
    created_at: at,
    updated_at: at,
  }
  addDemoRow('locations', row)
  return { success: true, data: row, portal_synced: true }
}

function updateLocation(id: number, body: unknown) {
  const row = allLocations().find((l) => l.id === id)
  if (!row) return notFound('Location not found')
  const changes: Fields = { ...sent(fieldsOf(body), LOCATION_FIELDS), updated_at: nowIso() }
  if ('tenant_id' in changes) Object.assign(changes, tenantColumns(changes.tenant_id))
  // As the real route does: special hours are stored in canonical form.
  if ('special_hours' in changes) changes.special_hours = canonicalSpecialHours(changes.special_hours as string | null)
  patchDemoRow('locations', id, changes)
  return { success: true, data: { ...row, ...changes }, portal_synced: true }
}

// Google hours: demo mode never calls Google. Each location gets made-up
// "Google" hours and special days, so the preview, apply and sync-all flows can be shown.
function demoGoogleHours(id: number): WeeklyHours {
  const open = { closed: false, start: '08:00', end: id % 2 ? '18:00' : '17:30' }
  return {
    mon: open,
    tue: open,
    wed: open,
    thu: open,
    fri: { ...open, end: '17:00' },
    sat: id % 3 ? { closed: false, start: '09:00', end: '13:00' } : { ...DEFAULT_WEEKLY_HOURS.sat, closed: true },
    sun: { ...DEFAULT_WEEKLY_HOURS.sun, closed: true },
  }
}

/** A closed day in three days for every location; odd ids also open late on day five. */
function demoGoogleSpecialDays(id: number): SpecialDay[] {
  const days: SpecialDay[] = [{ date: demoDate(3), closed: true, source: 'google' }]
  if (id % 2) days.push({ date: demoDate(5), closed: false, start: '09:00', end: '13:00', source: 'google' })
  return days
}

function demoGoogleHoursSync(row: AdminLocationRow, apply: boolean): GoogleHoursSyncResult {
  const google = demoGoogleHours(row.id)
  const googleSpecial = demoGoogleSpecialDays(row.id)
  const current = isStructuredOpeningHours(row.opening_hours) ? parseOpeningHours(row.opening_hours) : null
  const currentSpecial = parseSpecialHours(row.special_hours)
  const mergedSpecial = mergeGoogleSpecialDays(currentSpecial, googleSpecial)
  const result = {
    location_id: row.id,
    title: row.title,
    place: { id: `demo-place-${row.id}`, name: row.title, address: row.address, status: 'OPERATIONAL' },
    google_hours: google,
    current_hours: current,
    google_special_days: googleSpecial,
    current_special_days: upcomingSpecialDays(currentSpecial),
  }
  const weeklyChanged = !(current && sameWeeklyHours(current, google))
  const specialChanged = !sameSpecialHours(currentSpecial, mergedSpecial)
  if (!weeklyChanged && !specialChanged) return { ...result, status: 'unchanged' }
  if (!apply) return { ...result, status: 'preview' }
  const changes: Fields = { updated_at: nowIso() }
  if (weeklyChanged) changes.opening_hours = serializeOpeningHours(google)
  if (specialChanged) changes.special_hours = serializeSpecialHours(mergedSpecial)
  patchDemoRow('locations', row.id, changes)
  return { ...result, status: 'updated' }
}

function syncLocationGoogleHoursDemo(id: number, body: unknown) {
  const row = allLocations().find((l) => l.id === id)
  if (!row) return notFound('Location not found')
  return { success: true, data: demoGoogleHoursSync(row, fieldsOf(body).apply === true) }
}

function syncAllGoogleHoursDemo() {
  const results = allLocations()
    .filter((l) => l.is_active)
    .map((l) => demoGoogleHoursSync(l, true))
  const count = (s: GoogleHoursSyncResult['status']) => results.filter((r) => r.status === s).length
  const summary = { total: results.length, updated: count('updated'), unchanged: count('unchanged'), skipped: 0, failed: 0 }
  return { success: true, summary, results }
}

// Portal sync: demo mode has no bridge, so every location "reaches" the portal.
// A location that was never linked is reported as created, like the real bridge does.
function demoPortalSync(row: AdminLocationRow) {
  const linked = row.external_location_id != null
  if (!linked) patchDemoRow('locations', row.id, { external_location_id: 7000 + row.id })
  return {
    location_id: row.id,
    title: row.title,
    status: 'synced' as const,
    action: linked ? ('updated' as const) : ('created' as const),
    portal_location_id: row.external_location_id ?? 7000 + row.id,
  }
}

function syncLocationToPortalDemo(id: number) {
  const row = allLocations().find((l) => l.id === id)
  if (!row) return notFound('Location not found')
  return { success: true, data: demoPortalSync(row) }
}

function syncAllLocationsToPortalDemo() {
  const results = allLocations().map((l) => demoPortalSync(l))
  return { success: true, summary: { total: results.length, synced: results.length, failed: 0 }, results }
}

function createTenant(body: unknown) {
  const b = fieldsOf(body)
  const name = text(b.name)
  const code = text(b.tenant_code)
  if (!name || !code) return badRequest('Name and tenant code are required')
  if (allTenants().some((t) => t.tenant_code.toLowerCase() === code.toLowerCase())) return conflict('Tenant code already exists')
  const at = nowIso()
  const row: TenantRow = { id: nextDemoId(), name, tenant_code: code, tenant_type: b.tenant_type === 'partner' ? 'partner' : 'clinic', is_active: true, created_at: at, updated_at: at }
  addDemoRow('tenants', row)
  return { success: true, data: row }
}

function saveConfiguration(locationId: number, body: unknown) {
  if (!allLocations().some((l) => l.id === locationId)) return notFound('Location not found')
  const b = fieldsOf(body)
  const data: ConfigurationRow = {
    location_id: locationId,
    portal_enabled: b.portal_enabled === true,
    emr_enabled: b.emr_enabled === true,
    service_ids: [...new Set(Array.isArray(b.service_ids) ? b.service_ids.map(Number).filter(Number.isFinite) : [])],
  }
  patchDemoRow('configurations', locationId, data)
  return { success: true, data, portal_synced: true }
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

const allServices = (): AdminService[] => applyChanges('services', adminServices())

const SERVICE_FIELDS = ['title_en', 'title_es', 'description_en', 'description_es', 'image', 'icon', 'slug'] as const

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function createService(body: unknown) {
  const b = fieldsOf(body)
  const title = text(b.title_en)
  if (!title) return badRequest('English title is required')
  const row: AdminService = {
    id: nextDemoId(),
    title_en: title,
    title_es: text(b.title_es),
    description_en: text(b.description_en),
    description_es: text(b.description_es),
    image: text(b.image),
    icon: text(b.icon),
    slug: text(b.slug) ?? slugify(title),
  }
  addDemoRow('services', row)
  return { success: true, data: row, portal_synced: true }
}

function updateService(id: number, body: unknown) {
  const row = allServices().find((s) => s.id === id)
  if (!row) return notFound('Service not found')
  const changes = sent(fieldsOf(body), SERVICE_FIELDS)
  patchDemoRow('services', id, changes)
  return { success: true, data: { ...row, ...changes }, portal_synced: true }
}

function deleteService(id: number) {
  if (!allServices().some((s) => s.id === id)) return notFound('Service not found')
  removeDemoRow('services', id)
  return { success: true, id, portal_synced: true }
}

// ── Staff ────────────────────────────────────────────────────────────────────

type AssignedLocation = { id: number; title: string; address: string | null; location_code: string | null }

type StaffUser = {
  /** Mirrors `uid` so the demo store can key the row. */
  id: string
  uid: string
  role: string
  full_name: string
  email: string
  active: boolean
  created_at: string
  avatar_id: string | null
  avatar_url: string | null
  assigned_locations: AssignedLocation[]
  locations_from_tenant: boolean
  npi: string | null
  compliance_access: boolean
}

function staffUsers(): Omit<StaffUser, 'id'>[] {
  const loc = (id: number): AssignedLocation => {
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

/** Staff with demo-mode changes. */
const allUsers = (): StaffUser[] => applyChanges('users', staffUsers().map((u) => ({ ...u, id: u.uid })))

const assignedLocations = (ids: unknown) => {
  const wanted = new Set(Array.isArray(ids) ? ids.map(Number) : [])
  return allLocations()
    .filter((l) => wanted.has(l.id))
    .map(({ id, title, address, location_code }) => ({ id, title, address, location_code }))
}

function createUser(body: unknown) {
  const b = fieldsOf(body)
  const name = text(b.name)
  const email = text(b.email)?.toLowerCase() ?? null
  const role = text(b.role)
  if (!name || !email || !role) return badRequest('Name, email and role are required')
  if (allUsers().some((u) => u.email.toLowerCase() === email)) {
    return badRequest('A user with this email address has already been registered')
  }
  const uid = uuidFor(nextDemoId())
  const row: StaffUser = {
    id: uid,
    uid,
    role,
    full_name: name,
    email,
    active: true,
    created_at: nowIso(),
    avatar_id: null,
    avatar_url: null,
    assigned_locations: assignedLocations(b.location_ids),
    locations_from_tenant: false,
    npi: text(b.npi),
    compliance_access: b.compliance_access === true,
  }
  addDemoRow('users', row)
  return { success: true, uid }
}

function updateUser(body: unknown) {
  const b = fieldsOf(body)
  const uid = text(b.uid)
  if (!uid || !allUsers().some((u) => u.uid === uid)) return notFound('User not found')
  // The password is accepted and ignored: demo users never sign in.
  const changes = sent(b, ['full_name', 'email', 'role', 'active', 'npi', 'compliance_access'])
  if (Array.isArray(b.location_ids)) changes.assigned_locations = assignedLocations(b.location_ids)
  patchDemoRow('users', uid, changes)
  return { success: true }
}

/** Deleting a user deactivates them, as the real route does. */
function deactivateUser(body: unknown) {
  const uid = text(fieldsOf(body).uid)
  const user = uid ? allUsers().find((u) => u.uid === uid) : undefined
  if (!user) return badRequest('uid is required')
  if (!user.active) return { success: true, alreadyDeleted: true }
  patchDemoRow('users', user.uid, { active: false })
  return { success: true }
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

const allSignups = (): SignupRequestRow[] => applyChanges('signups', SIGNUPS)

const SIGNUP_FIELDS = ['contact_name', 'email', 'tenant_name', 'location_name', 'location_address', 'location_phone', 'location_email'] as const

function findSignup(id: string) {
  return allSignups().find((r) => r.id === id)
}

function editSignup(id: string, body: unknown) {
  const row = findSignup(id)
  if (!row) return notFound('Signup request not found')
  const changes = { ...sent(fieldsOf(body), SIGNUP_FIELDS), updated_at: nowIso() }
  patchDemoRow('signups', id, changes)
  return { data: { ...row, ...changes } }
}

/** Approving creates the clinic (tenant), its first location and the manager account. */
function approveSignup(id: string) {
  const row = findSignup(id)
  if (!row) return notFound('Signup request not found')
  if (row.status !== 'pending') return conflict('Only pending requests can be approved')
  const at = nowIso()
  const letters = row.tenant_name.replace(/[^A-Za-z ]/g, '').split(/\s+/).map((w) => w[0] ?? '').join('').toUpperCase() || 'CLN'
  const tenant: TenantRow = { id: nextDemoId(), name: row.tenant_name, tenant_code: `${letters}${allTenants().length + 1}`, is_active: true, created_at: at, updated_at: at }
  addDemoRow('tenants', tenant)
  const location: AdminLocationRow = {
    id: nextDemoId(),
    title: row.location_name,
    location_code: `${tenant.tenant_code}-01`,
    location_group: tenant.name,
    address: row.location_address,
    phone: row.location_phone,
    email: row.location_email,
    opening_hours: OPENING_HOURS,
    special_hours: null,
    google_map_url: null,
    is_active: true,
    tenant_id: tenant.id,
    external_location_id: null,
    tenant_name: tenant.name,
    tenant_code: tenant.tenant_code,
    created_at: at,
    updated_at: at,
  }
  addDemoRow('locations', location)
  const uid = row.user_id ?? uuidFor(nextDemoId())
  if (!allUsers().some((u) => u.uid === uid)) {
    addDemoRow('users', {
      id: uid,
      uid,
      role: 'clinic_manager',
      full_name: row.contact_name,
      email: row.email,
      active: true,
      created_at: at,
      avatar_id: null,
      avatar_url: null,
      assigned_locations: [{ id: location.id, title: location.title, address: location.address, location_code: location.location_code }],
      locations_from_tenant: true,
      npi: null,
      compliance_access: false,
    })
  }
  const changes = { status: 'approved' as SignupRequestStatus, user_id: uid, tenant_id: tenant.id, location_id: location.id, reviewed_by: DEMO_ADMIN.uid, reviewed_at: at, updated_at: at }
  patchDemoRow('signups', id, changes)
  return { data: { ...row, ...changes } }
}

function rejectSignup(id: string, body: unknown) {
  const row = findSignup(id)
  if (!row) return notFound('Signup request not found')
  if (row.status !== 'pending') return conflict('Only pending requests can be rejected')
  const at = nowIso()
  const changes = { status: 'rejected' as SignupRequestStatus, review_note: text(fieldsOf(body).note), reviewed_by: DEMO_ADMIN.uid, reviewed_at: at, updated_at: at }
  patchDemoRow('signups', id, changes)
  return { data: { ...row, ...changes } }
}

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

type PharmacyRow = {
  id: number
  name: string
  address: string | null
  phone: string | null
  email: string | null
  distanceMiles: null
  created_at: string
  updated_at: string
  linked_encounter_count: number
}

const allPharmacies = (): PharmacyRow[] =>
  applyChanges(
    'pharmacies',
    PHARMACIES.map(([name, address, phone, email], i): PharmacyRow => ({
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
  )

const pharmacyRecord = ({ id, name, address, phone, email, created_at, updated_at }: PharmacyRow) => ({ id, name, address, phone, email, created_at, updated_at })

function createPharmacy(body: unknown) {
  const b = fieldsOf(body)
  const name = text(b.name)
  if (!name) return badRequest('Name is required')
  const at = nowIso()
  const row: PharmacyRow = { id: nextDemoId(), name, address: text(b.address), phone: text(b.phone), email: text(b.email), distanceMiles: null, created_at: at, updated_at: at, linked_encounter_count: 0 }
  addDemoRow('pharmacies', row)
  return { success: true, data: pharmacyRecord(row) }
}

function updatePharmacy(id: number, body: unknown) {
  const row = allPharmacies().find((p) => p.id === id)
  if (!row) return notFound('Pharmacy not found')
  const changes = { ...sent(fieldsOf(body), ['name', 'address', 'phone', 'email']), updated_at: nowIso() }
  patchDemoRow('pharmacies', id, changes)
  return { success: true, data: pharmacyRecord({ ...row, ...changes } as PharmacyRow) }
}

function deletePharmacy(id: number) {
  const row = allPharmacies().find((p) => p.id === id)
  if (!row) return notFound('Pharmacy not found')
  removeDemoRow('pharmacies', id)
  return { success: true, delinked_encounter_count: row.linked_encounter_count, delinked_prescription_count: row.linked_encounter_count }
}

function listPharmacies(url: URL) {
  const search = url.searchParams.get('search') ?? ''
  const contactFilter = url.searchParams.get('contactFilter') ?? 'all'
  const sort = url.searchParams.get('sort') ?? 'updated_desc'

  const rows = allPharmacies()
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

type FormRow = ReturnType<typeof formRows>[number]

const allForms = (): FormRow[] => applyChanges('forms', formRows()).sort((a, b) => a.name.localeCompare(b.name))

function createForm(body: unknown) {
  const b = fieldsOf(body)
  const name = text(b.name)
  const html = typeof b.html === 'string' && b.html.trim() ? b.html : null
  const tenantId = typeof b.tenant_id === 'number' ? b.tenant_id : null
  if (!name || !html || !tenantId) return badRequest('Clinic, name and form content are required')
  const at = nowIso()
  const row: FormRow = {
    id: nextDemoId(),
    tenant_id: tenantId,
    name,
    is_active: b.is_active !== false,
    html,
    content_updated_at: at,
    created_at: at,
    updated_at: at,
    updated_by: DEMO_ADMIN.uid,
    updated_by_name: DEMO_ADMIN.name,
  }
  addDemoRow('forms', row)
  return { success: true, data: row }
}

function updateForm(id: number, body: unknown) {
  const row = allForms().find((f) => f.id === id)
  if (!row) return notFound('Form not found')
  const b = fieldsOf(body)
  const at = nowIso()
  const changes: Fields = { ...sent(b, ['name', 'is_active']), updated_at: at, updated_by: DEMO_ADMIN.uid, updated_by_name: DEMO_ADMIN.name }
  if (typeof b.html === 'string' && b.html.trim()) Object.assign(changes, { html: b.html, content_updated_at: at })
  patchDemoRow('forms', id, changes)
  return { success: true, data: { ...row, ...changes } }
}

function deleteForm(id: number) {
  if (!allForms().some((f) => f.id === id)) return notFound('Form not found')
  removeDemoRow('forms', id)
  return { success: true, id }
}

// ── Release logs ─────────────────────────────────────────────────────────────

const RELEASE_LOGS: Array<[string, string, 'upcoming' | 'released', number]> = [
  ['Patient self check-in kiosk', 'Patients scan the clinic QR code and complete intake on their own phone.', 'upcoming', 1],
  ['Lab results inbox', 'Doctors get a single inbox for incoming lab results with sign-off.', 'upcoming', 2],
  ['Spanish consent forms', 'Every consent form can now be signed in Spanish.', 'released', 0],
  ['Prescription edit history', 'See who changed a prescription and when, right in the encounter.', 'released', 0],
  ['Clinic manager role', 'Clinic owners can manage their own staff and see their numbers.', 'released', 0],
]

const allReleaseLogs = (): ReleaseLogRow[] =>
  applyChanges(
    'release_logs',
    RELEASE_LOGS.map(([task, description, s, sort], i): ReleaseLogRow => ({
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
  )

function releaseLogRows(status: string | null): ReleaseLogRow[] {
  return allReleaseLogs()
    .filter((r) => !status || r.status === status)
    .sort((a, b) =>
      status === 'released'
        ? (b.released_at ?? '').localeCompare(a.released_at ?? '')
        : a.sort_order - b.sort_order || b.created_at.localeCompare(a.created_at)
    )
}

function createReleaseLog(body: unknown) {
  const b = fieldsOf(body)
  const task = text(b.task)
  if (!task) return badRequest('Task is required')
  const status = b.status === 'released' ? 'released' : 'upcoming'
  const at = nowIso()
  const row: ReleaseLogRow = {
    id: uuidFor(nextDemoId()),
    task,
    description: text(b.description),
    status,
    sort_order: Math.max(0, ...allReleaseLogs().map((r) => r.sort_order)) + 1,
    created_by: DEMO_ADMIN.uid,
    created_by_name: DEMO_ADMIN.name,
    released_at: status === 'released' ? at : null,
    created_at: at,
    updated_at: at,
  }
  addDemoRow('release_logs', row)
  return { success: true, data: row }
}

function updateReleaseLog(id: string, body: unknown) {
  const row = allReleaseLogs().find((r) => r.id === id)
  if (!row) return notFound('Release log not found')
  const changes: Fields = { ...sent(fieldsOf(body), ['task', 'description', 'status']), updated_at: nowIso() }
  if (changes.status === 'released' && row.status !== 'released') changes.released_at = nowIso()
  if (changes.status === 'upcoming') changes.released_at = null
  patchDemoRow('release_logs', id, changes)
  return { success: true, data: { ...row, ...changes } }
}

function deleteReleaseLog(id: string) {
  if (!allReleaseLogs().some((r) => r.id === id)) return notFound('Release log not found')
  removeDemoRow('release_logs', id)
  return { success: true, id }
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

/** Tickets with demo-mode status changes and replies. */
function allTickets(): SupportTicket[] {
  const replies = added<TicketMessage>('ticket_messages')
  return supportTickets().map((t) => {
    const extra = replies.filter((m) => m.ticket_id === t.id)
    const messages = [...(t.messages ?? []), ...extra]
    const last = extra.length ? extra[extra.length - 1]!.created_at : t.last_message_at
    return { ...t, last_message_at: last, updated_at: last, ...(patch('tickets', t.id) as Partial<SupportTicket> | undefined), messages }
  })
}

function updateTicket(id: string, body: unknown) {
  const ticket = allTickets().find((t) => t.id === id)
  if (!ticket) return notFound('Ticket not found')
  const changes: Fields = { ...sent(fieldsOf(body), ['status', 'priority', 'assigned_to']), updated_at: nowIso() }
  if (changes.assigned_to === undefined && !ticket.assigned_to && changes.status && changes.status !== 'open') {
    Object.assign(changes, { assigned_to: DEMO_ADMIN.uid, assigned_to_name: DEMO_ADMIN.name })
  }
  patchDemoRow('tickets', id, changes)
  const { messages: _messages, ...updated } = { ...ticket, ...changes }
  return { ticket: updated }
}

/** Replies are sent as the demo admin, or as the demo doctor/nurse when viewing as one. */
function replyToTicket(id: string, body: unknown) {
  const ticket = allTickets().find((t) => t.id === id)
  if (!ticket) return notFound('Ticket not found')
  if (ticket.status === 'closed') return badRequest('Cannot reply to a closed ticket')
  const content = text(fieldsOf(body).content)
  if (!content) return badRequest('Invalid input')
  const role = getDemoRole()
  const staff = role === 'admin' ? null : DEMO_STAFF.find((s) => s.uid === DEMO_ROLE_STAFF_UID[role])
  const message: TicketMessage = {
    id: uuidFor(nextDemoId()),
    ticket_id: id,
    sender_id: staff?.uid ?? DEMO_ADMIN.uid,
    sender_name: staff?.full_name ?? DEMO_ADMIN.name,
    sender_role: staff?.role ?? 'admin',
    content,
    created_at: nowIso(),
    attachments: [],
  }
  addDemoRow('ticket_messages', { ...message })
  return json({ message }, 201)
}

/** Stand-in for the AI rewrite: tidies the draft without calling any service. */
function improveText(body: unknown) {
  const draft = text(fieldsOf(body).text) ?? ''
  const tidy = draft.replace(/\s+/g, ' ')
  const sentence = tidy.charAt(0).toUpperCase() + tidy.slice(1)
  return { improved: /[.!?]$/.test(sentence) ? sentence : `${sentence}.` }
}

function listTickets(url: URL) {
  const status = url.searchParams.get('status')
  const priority = url.searchParams.get('priority')
  const tickets = allTickets()
    .filter((t) => !status || t.status === status)
    .filter((t) => !priority || t.priority === priority)
    .sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
    .map(({ messages: _messages, ...ticket }) => ticket)
  return { tickets }
}

// ── Routes ───────────────────────────────────────────────────────────────────

export const ADMINISTRATION_DEMO_ROUTES: DemoRoute[] = [
  {
    path: /^\/api\/admin\/users$/,
    respond: () => ({
      users: allUsers().map(({ id: _id, ...user }) => user),
      locations: allLocations().map(({ id, title, address, location_code }) => ({ id, title, address, location_code })),
    }),
  },
  {
    path: /^\/api\/admin\/signup-requests$/,
    respond: ({ url }) => {
      const status = url.searchParams.get('status') as SignupRequestStatus | null
      return { data: allSignups().filter((r) => !status || r.status === status) }
    },
  },
  { path: /^\/api\/admin\/audit$/, respond: ({ url }) => listAudit(url) },
  { path: /^\/api\/admin\/locations$/, respond: ({ url }) => listLocations(url) },
  { path: /^\/api\/admin\/tenants$/, respond: () => ({ data: allTenants() }) },
  { path: /^\/api\/admin\/configurations$/, respond: () => ({ data: configurationRows() }) },
  {
    path: /^\/api\/services$/,
    respond: () => ({
      services: allServices()
        .map(({ id, title_en, title_es }) => ({ id, title_en, title_es }))
        .sort((a, b) => (a.title_en ?? '').localeCompare(b.title_en ?? '')),
    }),
  },
  { path: /^\/api\/admin\/services$/, respond: () => ({ data: allServices() }) },
  {
    // The services a clinic offers (staff screens): the location's configuration, else every active service.
    path: /^\/api\/locations\/(\d+)\/services$/,
    respond: ({ params }) => {
      const config = configurationRows().find((c) => c.location_id === Number(params[0]))
      const offered = allServices().filter((s) => !config || config.service_ids.includes(s.id))
      return { services: offered.map(({ id, title_en, title_es }) => ({ id, title_en, title_es })) }
    },
  },
  { path: /^\/api\/pharmacies$/, respond: ({ url }) => listPharmacies(url) },
  {
    path: /^\/api\/admin\/forms$/,
    respond: ({ url }) => {
      const tenantId = Number(url.searchParams.get('tenant_id')) || null
      return { data: allForms().filter((r) => !tenantId || r.tenant_id === tenantId) }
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
      const ticket = allTickets().find((t) => t.id === params[0])
      return ticket ? { ticket } : notFound('Ticket not found')
    },
  },
  {
    path: /^\/api\/admin\/locations\/(\d+)$/,
    respond: ({ params }) => {
      const row = allLocations().find((l) => l.id === Number(params[0]))
      return row ? { data: row } : notFound('Location not found')
    },
  },
  {
    path: /^\/api\/admin\/locations\/(\d+)\/qr$/,
    respond: ({ params }) => {
      const row = qrRows().find((r) => r.id === Number(params[0]))
      return row ? locationQr(row) : notFound('Location not found')
    },
  },
  {
    path: /^\/api\/admin\/configurations\/(\d+)$/,
    respond: ({ params }) => {
      const row = configurationRows().find((c) => c.location_id === Number(params[0]))
      return row ? { data: row } : notFound('Location not found')
    },
  },

  // Writes (applied to the demo store; see the top of this file)
  { method: 'POST', path: /^\/api\/admin\/users$/, respond: ({ body }) => createUser(body) },
  { method: 'PATCH', path: /^\/api\/admin\/users$/, respond: ({ body }) => updateUser(body) },
  { method: 'DELETE', path: /^\/api\/admin\/users$/, respond: ({ body }) => deactivateUser(body) },
  { method: 'PATCH', path: /^\/api\/admin\/signup-requests\/([^/]+)$/, respond: ({ params, body }) => editSignup(params[0]!, body) },
  { method: 'POST', path: /^\/api\/admin\/signup-requests\/([^/]+)\/approve$/, respond: ({ params }) => approveSignup(params[0]!) },
  { method: 'POST', path: /^\/api\/admin\/signup-requests\/([^/]+)\/reject$/, respond: ({ params, body }) => rejectSignup(params[0]!, body) },
  { method: 'POST', path: /^\/api\/admin\/tenants$/, respond: ({ body }) => createTenant(body) },
  { method: 'POST', path: /^\/api\/admin\/locations$/, respond: ({ body }) => createLocation(body) },
  { method: 'PATCH', path: /^\/api\/admin\/locations\/(\d+)$/, respond: ({ params, body }) => updateLocation(Number(params[0]), body) },
  { method: 'POST', path: /^\/api\/admin\/locations\/(\d+)\/qr$/, respond: ({ params }) => generateQr(Number(params[0])) },
  {
    method: 'POST',
    path: /^\/api\/admin\/locations\/(\d+)\/google-hours$/,
    respond: ({ params, body }) => syncLocationGoogleHoursDemo(Number(params[0]), body),
  },
  { method: 'POST', path: /^\/api\/admin\/locations\/google-hours$/, respond: () => syncAllGoogleHoursDemo() },
  { method: 'POST', path: /^\/api\/admin\/locations\/(\d+)\/sync$/, respond: ({ params }) => syncLocationToPortalDemo(Number(params[0])) },
  { method: 'POST', path: /^\/api\/admin\/locations\/sync$/, respond: () => syncAllLocationsToPortalDemo() },
  { method: 'PUT', path: /^\/api\/admin\/configurations\/(\d+)$/, respond: ({ params, body }) => saveConfiguration(Number(params[0]), body) },
  { method: 'POST', path: /^\/api\/admin\/services$/, respond: ({ body }) => createService(body) },
  { method: 'PATCH', path: /^\/api\/admin\/services\/(\d+)$/, respond: ({ params, body }) => updateService(Number(params[0]), body) },
  { method: 'DELETE', path: /^\/api\/admin\/services\/(\d+)$/, respond: ({ params }) => deleteService(Number(params[0])) },
  { method: 'POST', path: /^\/api\/pharmacies$/, respond: ({ body }) => createPharmacy(body) },
  { method: 'PATCH', path: /^\/api\/pharmacies\/(\d+)$/, respond: ({ params, body }) => updatePharmacy(Number(params[0]), body) },
  { method: 'DELETE', path: /^\/api\/pharmacies\/(\d+)$/, respond: ({ params }) => deletePharmacy(Number(params[0])) },
  { method: 'POST', path: /^\/api\/admin\/forms$/, respond: ({ body }) => createForm(body) },
  { method: 'PATCH', path: /^\/api\/admin\/forms\/(\d+)$/, respond: ({ params, body }) => updateForm(Number(params[0]), body) },
  { method: 'DELETE', path: /^\/api\/admin\/forms\/(\d+)$/, respond: ({ params }) => deleteForm(Number(params[0])) },
  { method: 'POST', path: /^\/api\/admin\/release-logs$/, respond: ({ body }) => createReleaseLog(body) },
  { method: 'PATCH', path: /^\/api\/admin\/release-logs\/([^/]+)$/, respond: ({ params, body }) => updateReleaseLog(params[0]!, body) },
  { method: 'DELETE', path: /^\/api\/admin\/release-logs\/([^/]+)$/, respond: ({ params }) => deleteReleaseLog(params[0]!) },
  { method: 'PATCH', path: /^\/api\/support\/tickets\/([^/]+)$/, respond: ({ params, body }) => updateTicket(params[0]!, body) },
  { method: 'POST', path: /^\/api\/support\/tickets\/([^/]+)\/messages$/, respond: ({ params, body }) => replyToTicket(params[0]!, body) },
  { method: 'POST', path: /^\/api\/support\/ai\/improve$/, respond: ({ body }) => improveText(body) },
]
