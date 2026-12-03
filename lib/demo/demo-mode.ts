'use client'

import { DEMO_ROUTES } from '@/lib/demo/fixtures'

/**
 * Admin demo mode: admin pages run against a fictional clinic instead of real data.
 *
 * While on, every /api request made from an /admin page is answered here:
 * reads come from the fixtures in lib/demo/fixtures, writes are refused, and any
 * read without a fixture is refused too, so real records can never appear. Sign-in,
 * the admin's own profile, staff chat and the audit trail still reach the server.
 *
 * The switch lives in this browser only and turning it on or off reloads the page,
 * so the interceptor is in place before any page fetches.
 */

const STORAGE_KEY = 'memr.admin-demo-mode'

/**
 * Requests that keep going to the server in demo mode. /api/me/locations is
 * answered from the fixtures so location filters list the demo clinics.
 */
const PASS_THROUGH = [/^\/api\/auth\//, /^\/api\/me(\/(?!locations$)|$)/, /^\/api\/chat\//, /^\/api\/avatars(\/|$)/, /^\/api\/audit$/, /^\/api\/health$/]

export const DEMO_WRITE_BLOCKED = 'Demo mode: changes are turned off.'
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

/** Page caches that would otherwise carry real rows into demo mode, or demo rows out of it. */
const SESSION_CACHES = ['future_appointments_list']

export function setDemoMode(on: boolean) {
  try {
    if (on) window.localStorage.setItem(STORAGE_KEY, '1')
    else window.localStorage.removeItem(STORAGE_KEY)
    for (const key of SESSION_CACHES) window.sessionStorage.removeItem(key)
  } catch {
    /* storage blocked: the switch simply does not stick */
  }
  window.location.reload()
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function parseBody(body: BodyInit | null | undefined): unknown {
  if (typeof body !== 'string') return null
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

/** Answers one admin API request from the fixtures; null means "send it to the server". */
export function answerDemoRequest(method: string, url: URL, body: unknown): Response | null {
  if (PASS_THROUGH.some((re) => re.test(url.pathname))) return null

  for (const route of DEMO_ROUTES) {
    if ((route.method ?? 'GET') !== method) continue
    const match = route.path.exec(url.pathname)
    if (!match) continue
    const result = route.respond({ method, url, params: match.slice(1), body })
    return result instanceof Response ? result : json(result)
  }

  return json({ error: method === 'GET' ? DEMO_NOT_AVAILABLE : DEMO_WRITE_BLOCKED, code: 'DEMO_MODE' }, 403)
}

let installed = false

function installDemoFetch() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const realFetch = window.fetch.bind(window)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null
    const url = new URL(request?.url ?? String(input), window.location.origin)
    const onAdminPage = window.location.pathname.startsWith('/admin')
    if (!onAdminPage || url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return realFetch(input, init)
    }

    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
    const body = init?.body !== undefined ? parseBody(init.body) : request ? await request.clone().json().catch(() => null) : null
    return answerDemoRequest(method, url, body) ?? realFetch(input, init)
  }
}

if (isDemoModeOn()) installDemoFetch()
