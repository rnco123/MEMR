/**
 * @jest-environment node
 */
// Admin-page saves in demo mode succeed and show up on the next read.
const storage = new Map<string, string>()
;(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  },
  location: { origin: 'http://localhost', pathname: '/admin' },
  fetch: async () => new Response('{}'),
}

import { answerDemoRequest } from '@/lib/demo/answer'
import { demoDate } from '@/lib/demo/fixtures/base'
import { reloadDemoStoreForTests } from '@/lib/demo/store'

async function call(method: string, path: string, body: unknown = null) {
  const res = answerDemoRequest(method, new URL(path, 'http://localhost'), body)
  expect(res).not.toBeNull()
  return { status: res!.status, body: await res!.json() }
}

beforeEach(() => {
  storage.clear()
  storage.set('memr.admin-demo-mode', '1')
  storage.set('memr.demo-role', 'admin')
  reloadDemoStoreForTests()
})

describe('admin writes in demo mode', () => {
  it('a created user appears in the users list, and edits and deactivation stick', async () => {
    const created = await call('POST', '/api/admin/users', {
      name: 'Nora Diaz',
      email: 'nora.diaz@sunrise.example.com',
      password: 'Temp-Pass-1234',
      role: 'nurse',
      location_ids: [9101],
    })
    expect(created).toMatchObject({ status: 200, body: { success: true, uid: expect.any(String) } })

    const uid = created.body.uid as string
    let users = (await call('GET', '/api/admin/users')).body.users as Array<Record<string, unknown>>
    expect(users.find((u) => u.uid === uid)).toMatchObject({
      full_name: 'Nora Diaz',
      role: 'nurse',
      active: true,
      assigned_locations: [expect.objectContaining({ id: 9101 })],
    })

    expect((await call('PATCH', '/api/admin/users', { uid, full_name: 'Nora Díaz', location_ids: [9101, 9102] })).body).toEqual({ success: true })
    expect((await call('DELETE', '/api/admin/users', { uid })).body).toEqual({ success: true })
    users = (await call('GET', '/api/admin/users')).body.users
    const nora = users.find((u) => u.uid === uid)!
    expect(nora).toMatchObject({ full_name: 'Nora Díaz', active: false })
    expect(nora.assigned_locations).toHaveLength(2)

    // A duplicate email is refused, as on the real server.
    expect((await call('POST', '/api/admin/users', { name: 'X', email: 'NORA.DIAZ@sunrise.example.com', role: 'nurse' })).status).toBe(400)
  })

  it('an edited location keeps its changes, survives a reload and feeds the other pages', async () => {
    const edited = await call('PATCH', '/api/admin/locations/9102', { title: 'Sunrise — Heights North', phone: '(713) 555-0199' })
    expect(edited.body).toMatchObject({ success: true, data: { id: 9102, title: 'Sunrise — Heights North' } })

    reloadDemoStoreForTests() // as after a page reload: read back from localStorage
    const list = (await call('GET', '/api/admin/locations?page=1&pageSize=50')).body.data as Array<Record<string, unknown>>
    expect(list.find((l) => l.id === 9102)).toMatchObject({ title: 'Sunrise — Heights North', phone: '(713) 555-0199' })
    expect((await call('GET', '/api/admin/locations/9102')).body.data.title).toBe('Sunrise — Heights North')

    const created = await call('POST', '/api/admin/locations', { title: 'Sunrise — Katy', tenant_id: 901 })
    expect(created.body.data).toMatchObject({ title: 'Sunrise — Katy', tenant_name: 'Sunrise Family Health' })
    const qr = (await call('GET', '/api/admin/qr')).body.rows as Array<Record<string, unknown>>
    expect(qr.some((r) => r.title === 'Sunrise — Katy')).toBe(true)
  })

  it('special hours are saved in canonical form, read back after a reload, and can be cleared', async () => {
    const soon = demoDate(10)
    const later = demoDate(40)
    // Out of order, a past date, an untrimmed label and no sources: the save tidies all of it.
    const loose = JSON.stringify({
      v: 1,
      days: [
        { date: later, closed: false, start: '10:00', end: '14:00', label: '  Short day ' },
        { date: '2020-01-01', closed: true, label: 'Long gone' },
        { date: soon, closed: true, label: 'Staff training' },
      ],
    })
    const expected =
      `{"v":1,"days":[{"date":"${soon}","closed":true,"label":"Staff training","source":"manual"},` +
      `{"date":"${later}","closed":false,"start":"10:00","end":"14:00","label":"Short day","source":"manual"}]}`

    const saved = await call('PATCH', '/api/admin/locations/9102', { special_hours: loose })
    expect(saved.body).toMatchObject({ success: true, data: { id: 9102, special_hours: expected } })

    reloadDemoStoreForTests()
    expect((await call('GET', '/api/admin/locations/9102')).body.data.special_hours).toBe(expected)
    const list = (await call('GET', '/api/admin/locations?page=1&pageSize=50')).body.data as Array<Record<string, unknown>>
    expect(list.find((l) => l.id === 9102)).toMatchObject({ special_hours: expected })

    // A partial update that does not mention special hours leaves them alone; null clears them.
    await call('PATCH', '/api/admin/locations/9102', { phone: '(713) 555-0177' })
    expect((await call('GET', '/api/admin/locations/9102')).body.data.special_hours).toBe(expected)
    await call('PATCH', '/api/admin/locations/9102', { special_hours: null })
    expect((await call('GET', '/api/admin/locations/9102')).body.data.special_hours).toBeNull()

    const created = await call('POST', '/api/admin/locations', { title: 'Sunrise — Cypress', tenant_id: 901, special_hours: loose })
    expect(created.body.data).toMatchObject({ title: 'Sunrise — Cypress', special_hours: expected })

    // The fixtures ship with upcoming exceptions on the first location.
    const first = (await call('GET', '/api/admin/locations/9101')).body.data.special_hours as string
    expect(JSON.parse(first).days.length).toBeGreaterThan(0)
  })

  it('approving a signup changes its status and creates the clinic, location and manager', async () => {
    const id = 'd0000000-0000-4000-8000-00000000c001'
    const approved = await call('POST', `/api/admin/signup-requests/${id}/approve`)
    expect(approved.body.data).toMatchObject({ id, status: 'approved', tenant_id: expect.any(Number), location_id: expect.any(Number) })

    const pending = (await call('GET', '/api/admin/signup-requests?status=pending')).body.data as Array<{ id: string }>
    expect(pending.map((r) => r.id)).not.toContain(id)
    const approvedList = (await call('GET', '/api/admin/signup-requests?status=approved')).body.data as Array<{ id: string }>
    expect(approvedList.map((r) => r.id)).toContain(id)

    const tenants = (await call('GET', '/api/admin/tenants')).body.data as Array<{ name: string }>
    expect(tenants.map((t) => t.name)).toContain('BrightPath Clinic')
    const users = (await call('GET', '/api/admin/users')).body.users as Array<{ email: string; role: string }>
    expect(users).toContainEqual(expect.objectContaining({ email: 'teresa@brightpathclinic.example.com', role: 'clinic_manager' }))

    // Already decided: cannot be approved again.
    expect((await call('POST', `/api/admin/signup-requests/${id}/approve`)).status).toBe(409)

    const rejected = await call('POST', '/api/admin/signup-requests/d0000000-0000-4000-8000-00000000c002/reject', { note: 'Duplicate request' })
    expect(rejected.body.data).toMatchObject({ status: 'rejected', review_note: 'Duplicate request' })
  })

  it('a deleted service disappears from both service lists; a created one appears', async () => {
    expect((await call('DELETE', '/api/admin/services/9203')).body).toMatchObject({ success: true, id: 9203 })
    const admin = (await call('GET', '/api/admin/services')).body.data as Array<{ id: number }>
    expect(admin.map((s) => s.id)).not.toContain(9203)
    const pub = (await call('GET', '/api/services')).body.services as Array<{ id: number }>
    expect(pub.map((s) => s.id)).not.toContain(9203)

    const created = await call('POST', '/api/admin/services', { title_en: 'Sports Physical', title_es: 'Examen deportivo' })
    expect(created.body.data).toMatchObject({ title_en: 'Sports Physical', slug: 'sports-physical' })
    const after = (await call('GET', '/api/admin/services')).body.data as Array<{ title_en: string }>
    expect(after.map((s) => s.title_en)).toContain('Sports Physical')
  })

  it('sending a queued encounter to the pharmacy moves it from pending to sent', async () => {
    const pending = (await call('GET', '/api/admin/prescription-ready?status=pending')).body.rows as Array<{ encounter_id: number }>
    const encounterId = pending[0]!.encounter_id
    const count = pending.filter((r) => r.encounter_id === encounterId).length

    const res = await call('PATCH', `/api/admin/prescription-ready/encounter/${encounterId}`, { admin_status: 'sent_to_pharmacy' })
    expect(res.body).toMatchObject({ success: true, encounter_id: encounterId, admin_status: 'sent_to_pharmacy', updated_count: count })

    const stillPending = (await call('GET', '/api/admin/prescription-ready?status=pending')).body.rows as Array<{ encounter_id: number }>
    expect(stillPending.some((r) => r.encounter_id === encounterId)).toBe(false)
    const sent = (await call('GET', '/api/admin/prescription-ready?status=sent_to_pharmacy')).body.rows as Array<Record<string, unknown>>
    expect(sent.filter((r) => r.encounter_id === encounterId)).toHaveLength(count)
    expect(sent.find((r) => r.encounter_id === encounterId)).toMatchObject({ admin_status_updated_by_name: expect.any(String) })

    expect((await call('PATCH', '/api/admin/prescription-ready/encounter/1', { admin_status: 'sent_to_pharmacy' })).status).toBe(404)
  })

  it('pharmacies, forms, release logs, configurations, QR and support replies persist', async () => {
    const pharmacy = await call('POST', '/api/pharmacies', { name: 'Katy Family Pharmacy', phone: '(281) 555-0150' })
    const pharmacies = (await call('GET', '/api/pharmacies?pageSize=50')).body.data as Array<{ id: number; name: string }>
    expect(pharmacies.map((p) => p.name)).toContain('Katy Family Pharmacy')
    expect((await call('DELETE', `/api/pharmacies/${pharmacy.body.data.id}`)).body.success).toBe(true)

    const form = await call('POST', '/api/admin/forms', { tenant_id: 901, name: 'Flu Shot Consent', html: '<p>{{PATIENT_NAME}}</p>' })
    expect((await call('GET', '/api/admin/forms?tenant_id=901')).body.data.map((f: { name: string }) => f.name)).toContain('Flu Shot Consent')
    await call('PATCH', `/api/admin/forms/${form.body.data.id}`, { is_active: false })
    const forms = (await call('GET', '/api/admin/forms?tenant_id=901')).body.data as Array<{ id: number; is_active: boolean }>
    expect(forms.find((f) => f.id === form.body.data.id)?.is_active).toBe(false)

    const log = await call('POST', '/api/admin/release-logs', { task: 'Demo mode', description: 'Try the app on a sample clinic.' })
    await call('PATCH', `/api/admin/release-logs/${log.body.data.id}`, { status: 'released' })
    const released = (await call('GET', '/api/admin/release-logs?status=released')).body.data as Array<{ task: string; released_at: string | null }>
    expect(released.find((r) => r.task === 'Demo mode')?.released_at).toEqual(expect.any(String))

    await call('PUT', '/api/admin/configurations/9101', { portal_enabled: false, emr_enabled: true, service_ids: [9201, 9201] })
    const configs = (await call('GET', '/api/admin/configurations')).body.data as Array<{ location_id: number; service_ids: number[]; portal_enabled: boolean }>
    expect(configs.find((c) => c.location_id === 9101)).toMatchObject({ portal_enabled: false, service_ids: [9201] })

    // Location 9103 has no portal link yet; generating links it and makes the QR.
    expect((await call('GET', '/api/admin/locations/9103/qr')).body.data).toBeNull()
    const qr = await call('POST', '/api/admin/locations/9103/qr')
    expect(qr.body).toMatchObject({ portal_location_id: expect.any(Number), data: { qrcode: expect.stringMatching(/^data:image\/png/) } })

    const ticketId = 'd0000000-0000-4000-8000-0000000f0001'
    await call('PATCH', `/api/support/tickets/${ticketId}`, { status: 'in_progress' })
    const reply = await call('POST', `/api/support/tickets/${ticketId}/messages`, { content: 'Looking into it now.' })
    expect(reply).toMatchObject({ status: 201, body: { message: { content: 'Looking into it now.', sender_role: 'admin' } } })
    const ticket = (await call('GET', `/api/support/tickets/${ticketId}`)).body.ticket
    expect(ticket.status).toBe('in_progress')
    expect(ticket.messages.at(-1).content).toBe('Looking into it now.')
    expect((await call('POST', '/api/support/ai/improve', { text: 'we fixed  it' })).body).toEqual({ improved: 'We fixed it.' })
  })

  it('Google hours: preview leaves the location alone, apply saves the hours, sync all reports them', async () => {
    const before = (await call('GET', '/api/admin/locations/9101')).body.data.opening_hours

    const preview = await call('POST', '/api/admin/locations/9101/google-hours', { apply: false })
    expect(preview.status).toBe(200)
    expect(preview.body.data.status).toBe('preview')
    expect(preview.body.data.google_hours.mon.closed).toBe(false)
    expect((await call('GET', '/api/admin/locations/9101')).body.data.opening_hours).toBe(before)

    expect(preview.body.data.google_special_days.length).toBeGreaterThan(0)
    expect(preview.body.data.current_special_days.length).toBeGreaterThan(0)

    const applied = await call('POST', '/api/admin/locations/9101/google-hours', { apply: true })
    expect(applied.body.data.status).toBe('updated')
    const afterRow = (await call('GET', '/api/admin/locations/9101')).body.data
    const after = afterRow.opening_hours
    expect(after).not.toBe(before)
    // Google's special days were folded into the saved ones; the typed ones stay.
    const specialDays = JSON.parse(afterRow.special_hours).days as Array<{ source: string }>
    expect(specialDays.some((d) => d.source === 'google')).toBe(true)
    expect(specialDays.some((d) => d.source === 'manual')).toBe(true)

    const again = await call('POST', '/api/admin/locations/9101/google-hours', { apply: false })
    expect(again.body.data.status).toBe('unchanged')

    const all = await call('POST', '/api/admin/locations/google-hours')
    expect(all.body.summary.failed).toBe(0)
    expect(all.body.results.find((r: { location_id: number }) => r.location_id === 9101).status).toBe('unchanged')
    expect(all.body.summary.updated).toBeGreaterThan(0)
  })

  it('Portal sync: one location reports synced, sync all covers every location without failures', async () => {
    const one = await call('POST', '/api/admin/locations/9101/sync')
    expect(one.status).toBe(200)
    expect(one.body.data).toMatchObject({ location_id: 9101, status: 'synced' })
    expect(one.body.data.portal_location_id).toEqual(expect.any(Number))

    const missing = await call('POST', '/api/admin/locations/424242/sync')
    expect(missing.status).toBe(404)

    const total = (await call('GET', '/api/admin/locations?pageSize=100')).body.total
    const all = await call('POST', '/api/admin/locations/sync')
    expect(all.body.summary).toEqual({ total, synced: total, failed: 0 })
    expect(all.body.results.find((r: { location_id: number }) => r.location_id === 9101).status).toBe('synced')
  })
})
