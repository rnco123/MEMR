/**
 * @jest-environment node
 */
// Node provides fetch's Request/Response (jsdom does not); `window` is a small stub.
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
  location: { origin: 'http://localhost', pathname: '/admin/users' },
  fetch: realFetch as unknown as typeof fetch,
}
;(globalThis as unknown as { window: typeof fakeWindow }).window = fakeWindow

const goTo = (pathname: string) => {
  fakeWindow.location.pathname = pathname
}

/** Loads the module fresh, with demo mode on or off in storage. */
function load(on: boolean) {
  storage.clear()
  if (on) storage.set('memr.admin-demo-mode', '1')
  fakeWindow.fetch = realFetch as unknown as typeof fetch
  let mod!: typeof import('@/lib/demo/demo-mode')
  jest.isolateModules(() => {
    mod = require('@/lib/demo/demo-mode')
  })
  return mod
}

const url = (path: string) => new URL(path, 'http://localhost')

describe('answerDemoRequest', () => {
  const { answerDemoRequest, DEMO_NOT_AVAILABLE, DEMO_WRITE_BLOCKED } = load(false)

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

  it('refuses writes unless a fixture handles them', async () => {
    const res = answerDemoRequest('DELETE', url('/api/admin/things/42'), null)!
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: DEMO_WRITE_BLOCKED })

    const seen = answerDemoRequest('POST', url('/api/admin/seen'), null)!
    expect(await seen.json()).toEqual({ success: true })
  })

  it('lets sign-in, the admin profile, chat and the audit trail through', () => {
    for (const path of ['/api/auth/login', '/api/me/profile', '/api/me', '/api/chat/users', '/api/audit']) {
      expect(answerDemoRequest('POST', url(path), null)).toBeNull()
    }
    expect(answerDemoRequest('GET', url('/api/audit-logs'), null)).not.toBeNull()
    // The admin's location list comes from the fixtures so filters show demo clinics.
    expect(answerDemoRequest('GET', url('/api/me/locations'), null)).not.toBeNull()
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

  it('reads the JSON body of a write', async () => {
    load(true)
    const res = await fakeWindow.fetch('/api/admin/things/1', { method: 'PATCH', body: JSON.stringify({ name: 'x' }) })
    expect(res.status).toBe(403)
    expect(realFetch).not.toHaveBeenCalled()
  })

  it('leaves requests alone outside /admin and off-origin', async () => {
    load(true)
    goTo('/dashboard')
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
