'use client'

import { DEMO_STORE_KEY } from '@/lib/demo/store'

/**
 * Demo mode: the app runs against a fictional clinic instead of real data.
 *
 * An admin turns it on from the Demo tab and can then view the app as the admin,
 * a demo doctor or a demo nurse. While it is on, every /api request made from an
 * app page is answered in the browser (see lib/demo/answer.ts): reads come from
 * the fixtures in lib/demo/fixtures, and any read without a fixture is refused,
 * so real records can never appear. Writes are applied in this browser only
 * (lib/demo/store.ts), so creating or editing works for the demo and never
 * reaches the server.
 *
 * The switch lives in this browser only. A cookie tells the middleware to let
 * the admin open the doctor and nurse screens while a demo role is chosen.
 * Changing it reloads the page, so the interceptor is in place before any fetch.
 */

export type DemoRole = 'admin' | 'doctor' | 'nurse'

const STORAGE_KEY = 'memr.admin-demo-mode'
const ROLE_KEY = 'memr.demo-role'
/** Read by middleware.ts: lets an admin open /dashboard and /patient-file as a demo role. */
export const DEMO_ROLE_COOKIE = 'memr_demo_role'

/** Page caches that would otherwise carry real rows into demo mode, or demo rows out of it. */
const SESSION_CACHES = ['future_appointments_list']

/** Pages whose API calls are answered from the fixtures while demo mode is on. */
const DEMO_PAGES = [/^\/admin(\/|$)/, /^\/dashboard(\/|$)/, /^\/patient-file(\/|$)/]

/** Shown only for the few demo writes that cannot be simulated. */
export const DEMO_WRITE_BLOCKED = 'Not available in demo mode.'
export const DEMO_NOT_AVAILABLE = 'Not available in demo mode.'

export type DemoRequest = {
  method: string
  url: URL
  /** Path segments captured by the route pattern. */
  params: string[]
  body: unknown
}

export type DemoRoute = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: RegExp
  respond: (req: DemoRequest) => unknown
}

export function isDemoModeOn(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function getDemoRole(): DemoRole {
  if (typeof window === 'undefined') return 'admin'
  try {
    const role = window.localStorage.getItem(ROLE_KEY)
    return role === 'doctor' || role === 'nurse' ? role : 'admin'
  } catch {
    return 'admin'
  }
}

function setRoleCookie(role: DemoRole | null) {
  if (typeof document === 'undefined') return
  document.cookie =
    role && role !== 'admin'
      ? `${DEMO_ROLE_COOKIE}=${role}; Path=/; Max-Age=43200; SameSite=Lax`
      : `${DEMO_ROLE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`
}

/**
 * Turns demo mode on as `role`, or off when `on` is false, then opens that role's
 * home page (the admin overview when leaving demo mode).
 */
export function setDemoMode(on: boolean, role: DemoRole = 'admin') {
  try {
    if (on) {
      window.localStorage.setItem(STORAGE_KEY, '1')
      window.localStorage.setItem(ROLE_KEY, role)
    } else {
      window.localStorage.removeItem(STORAGE_KEY)
      window.localStorage.removeItem(ROLE_KEY)
      // Leaving demo mode throws away everything created or changed in it.
      window.localStorage.removeItem(DEMO_STORE_KEY)
    }
    for (const key of SESSION_CACHES) window.sessionStorage.removeItem(key)
  } catch {
    /* storage blocked: the switch simply does not stick */
  }
  setRoleCookie(on ? role : null)
  const home = on && role !== 'admin' ? '/dashboard' : '/admin'
  if (window.location.pathname === home) window.location.reload()
  else window.location.assign(home)
}

/** JSON bodies as parsed JSON; form uploads as an object of their text fields (files are dropped). */
function parseBody(body: BodyInit | null | undefined): unknown {
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    return Object.fromEntries([...body.entries()].filter(([, v]) => typeof v === 'string'))
  }
  if (typeof body !== 'string') return null
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

type DemoWindow = Window & { __demoRefused?: string[] }

let installed = false

function installDemoFetch() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const realFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : null
    const url = new URL(request?.url ?? String(input), window.location.origin)
    const onDemoPage = DEMO_PAGES.some((re) => re.test(window.location.pathname))
    if (!onDemoPage || url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return realFetch(input, init)
    }

    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const body = init?.body !== undefined ? parseBody(init.body) : request ? await request.clone().json().catch(() => null) : null
    // Loaded on first use so the fixtures never ship to browsers that are not in demo mode.
    const { answerDemoRequest } = await import('@/lib/demo/answer')
    const answer = answerDemoRequest(method, url, body)
    if (answer?.status === 403 && method === 'GET') {
      // Reads a page wanted but the demo has no data for; read by the e2e demo test.
      const refused = ((window as DemoWindow).__demoRefused ??= [])
      refused.push(url.pathname)
    }
    return answer ?? realFetch(input, init)
  }
}

if (isDemoModeOn()) installDemoFetch()
else setRoleCookie(null)
