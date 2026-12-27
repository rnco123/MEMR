/**
 * @jest-environment node
 */
// Node provides fetch's Request/Response (jsdom does not); `window` and `document` are small stubs.
jest.mock('@/lib/demo/fixtures', () => ({
  DEMO_ROUTES: [
    { path: /^\/api\/admin\/things$/, respond: () => ({ data: [{ id: 1 }] }) },
    { path: /^\/api\/admin\/things\/(\d+)$/, respond: ({ params }: { params: string[] }) => ({ id: Number(params[0]) }) },
    { method: 'POST', path: /^\/api\/admin\/seen$/, respond: () => ({ success: true }) },
  ],
}))

const realFetch = jest.fn(async () => new Response('{"real":true}', { status: 200 }))

const storage = new Map<string, string>()
const fakeWindow = {
  localStorage: {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
    clear: () => storage.clear(),
  },
  sessionStorage: { removeItem: jest.fn() },
  location: { origin: 'http://localhost', pathname: '/admin/users', assign: jest.fn(), reload: jest.fn() },
  fetch: realFetch as unknown as typeof fetch,
}
const fakeDocument = { cookie: '' }
Object.assign(globalThis, { window: fakeWindow, document: fakeDocument })

const goTo = (pathname: string) => {
  fakeWindow.location.pathname = pathname
}

type Modules = typeof import('@/lib/demo/demo-mode') & typeof import('@/lib/demo/answer')

/** Loads the modules fresh, with demo mode on (as a role) or off in storage. */
function load(on: boolean, role: 'admin' | 'doctor' | 'nurse' = 'admin'): Modules {
  storage.clear()
  if (on) {
    storage.set('memr.admin-demo-mode', '1')
    storage.set('memr.demo-role', role)
  }
  fakeWindow.fetch = realFetch as unknown as typeof fetch
  let mod!: Modules
  jest.isolateModules(() => {
    mod = { ...require('@/lib/demo/demo-mode'), ...require('@/lib/demo/answer') }
  })
  return mod
}

const url = (path: string) => new URL(path, 'http://localhost')

describe('answerDemoRequest', () => {
  const { answerDemoRequest, DEMO_NOT_AVAILABLE } = load(false)

  it('serves a matching read from the fixtures', async () => {
    const res = answerDemoRequest('GET', url('/api/admin/things'), null)!
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: [{ id: 1 }] })
  })

  it('passes captured path segments to the fixture', async () => {
    const res = answerDemoRequest('GET', url('/api/admin/things/42'), null)!
    expect(await res.json()).toEqual({ id: 42 })
  })

  it('refuses a read without a fixture instead of reaching real data', async () => {
    const res = answerDemoRequest('GET', url('/api/admin/patients-history'), null)!
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: DEMO_NOT_AVAILABLE, code: 'DEMO_MODE' })
  })

  it('accepts a write with no handler, echoing what was sent with a new id', async () => {
    const res = answerDemoRequest('POST', url('/api/admin/things'), { name: 'New thing' })!
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, name: 'New thing', data: { name: 'New thing' } })
    expect(body.id).toBeGreaterThan(900000)

    expect(answerDemoRequest('DELETE', url('/api/admin/things/42'), null)!.status).toBe(200)

    const seen = answerDemoRequest('POST', url('/api/admin/seen'), null)!
    expect(await seen.json()).toEqual({ success: true })
  })

  it('lets sign-in, chat and the audit trail through', () => {
    for (const path of ['/api/auth/login', '/api/me', '/api/chat/users', '/api/audit']) {
      expect(answerDemoRequest('POST', url(path), null)).toBeNull()
    }
    expect(answerDemoRequest('GET', url('/api/audit-logs'), null)).not.toBeNull()
    // The location list comes from the fixtures so filters show demo clinics.
    expect(answerDemoRequest('GET', url('/api/me/locations'), null)).not.toBeNull()
  })
})

describe('demo roles', () => {
  it('shows the admin as Alex, never the real account, and refuses to save over it', async () => {
    const { answerDemoRequest } = load(true)
    const res = answerDemoRequest('GET', url('/api/me/profile'), null)!
    expect(await res.json()).toMatchObject({ role: 'admin', full_name: 'Alex Carter', display_name: 'Alex Carter', email: expect.stringMatching(/example\.com$/) })
    expect(answerDemoRequest('PATCH', url('/api/me/profile'), { full_name: 'x' })!.status).toBe(403)
  })

  it('signs in as the demo doctor: the profile the app reads its role from is fictional', async () => {
    const { answerDemoRequest, getDemoRole } = load(true, 'doctor')
    expect(getDemoRole()).toBe('doctor')
    const res = answerDemoRequest('GET', url('/api/me/profile'), null)!
    expect(await res.json()).toMatchObject({ role: 'doctor', full_name: 'Dr. Elena Ruiz', email: expect.stringMatching(/example\.com$/) })
    expect(answerDemoRequest('PATCH', url('/api/me/profile'), { full_name: 'x' })!.status).toBe(403) // the real admin profile is never touched
  })

  it('signs in as the demo nurse', async () => {
    const { answerDemoRequest } = load(true, 'nurse')
    const res = answerDemoRequest('GET', url('/api/me/profile'), null)!
    expect(await res.json()).toMatchObject({ role: 'nurse', full_name: 'Carmen Ortiz, RN' })
  })

  it('treats an unknown stored role as the admin', () => {
    storage.set('memr.demo-role', 'superuser')
    const { getDemoRole } = load(true)
    storage.set('memr.demo-role', 'superuser')
    expect(getDemoRole()).toBe('admin')
  })

  it('choosing a role sets the middleware cookie and opens that role\'s home page', () => {
    const { setDemoMode } = load(false)
    setDemoMode(true, 'nurse')
    expect(storage.get('memr.demo-role')).toBe('nurse')
    expect(fakeDocument.cookie).toMatch(/^memr_demo_role=nurse;/)
    expect(fakeWindow.location.assign).toHaveBeenLastCalledWith('/dashboard')

    storage.set('memr.demo-store', '{"seq":900001}')
    setDemoMode(false)
    expect(storage.has('memr.admin-demo-mode')).toBe(false)
    expect(storage.has('memr.demo-store')).toBe(false)
    expect(fakeDocument.cookie).toMatch(/^memr_demo_role=; .*Max-Age=0/)
    expect(fakeWindow.location.assign).toHaveBeenLastCalledWith('/admin')
  })

  it('does not set the cookie for the admin role', () => {
    const { setDemoMode } = load(false)
    setDemoMode(true, 'admin')
    expect(fakeDocument.cookie).toMatch(/Max-Age=0/)
  })
})

describe('fetch interception', () => {
  beforeEach(() => {
    realFetch.mockClear()
    goTo('/admin/users')
  })

  it('answers admin-page API calls from fixtures when demo mode is on', async () => {
    load(true)
    const res = await fakeWindow.fetch('/api/admin/things', { credentials: 'include' })
    expect(await res.json()).toEqual({ data: [{ id: 1 }] })
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('answers calls from the doctor and nurse screens too', async () => {
    load(true, 'doctor')
    for (const page of ['/dashboard', '/dashboard/flowboard', '/patient-file/95001']) {
      goTo(page)
      await fakeWindow.fetch('/api/admin/things')
    }
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('reads the JSON body of a write and keeps it in the browser', async () => {
    load(true)
    const res = await fakeWindow.fetch('/api/admin/things/1', { method: 'PATCH', body: JSON.stringify({ id: 1, name: 'x' }) })
    expect(await res.json()).toMatchObject({ success: true, id: 1, name: 'x' })
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('reads the text fields of a form upload', async () => {
    load(true)
    const form = new FormData()
    form.set('subject', 'Printer jam')
    form.set('attachment', new Blob(['x']), 'a.txt')
    const res = await fakeWindow.fetch('/api/admin/things', { method: 'POST', body: form })
    const body = await res.json()
    expect(body).toMatchObject({ subject: 'Printer jam' })
    expect(body).not.toHaveProperty('attachment')
  })

  it('leaves requests alone outside the app pages and off-origin', async () => {
    load(true)
    goTo('/login')
    await fakeWindow.fetch('/api/admin/things')
    goTo('/admin')
    await fakeWindow.fetch('https://example.supabase.co/rest/v1/patients')
    expect(realFetch).toHaveBeenCalledTimes(2)
  })

  it('does nothing when demo mode is off', async () => {
    load(false)
    const res = await fakeWindow.fetch('/api/admin/things')
    expect(await res.json()).toEqual({ real: true })
  })
})
