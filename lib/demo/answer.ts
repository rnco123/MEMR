import { DEMO_ROUTES } from '@/lib/demo/fixtures'
import { DEMO_ADMIN, DEMO_ROLE_STAFF_UID, DEMO_STAFF } from '@/lib/demo/fixtures/base'
import { DEMO_NOT_AVAILABLE, DEMO_WRITE_BLOCKED, getDemoRole } from '@/lib/demo/demo-mode'
import { nextDemoId } from '@/lib/demo/store'

/**
 * Requests that keep going to the server in demo mode: sign-in, staff chat,
 * avatars, the audit trail and health. The profile is the exception: it is always
 * fictional, so the real admin's name never shows (see demoProfile).
 * /api/me/locations is answered from the fixtures so location filters list the
 * demo clinics.
 */
const PASS_THROUGH = [/^\/api\/auth\//, /^\/api\/me(\/(?!locations$)|$)/, /^\/api\/chat\//, /^\/api\/avatars(\/|$)/, /^\/api\/audit$/, /^\/api\/health$/]

export function demoStaffMember() {
  const role = getDemoRole()
  return role === 'admin' ? null : DEMO_STAFF.find((s) => s.uid === DEMO_ROLE_STAFF_UID[role]) ?? null
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** The profile the app loads its name and role from, so the whole UI follows the demo role. */
function demoProfile(): Response {
  const staff = demoStaffMember()
  if (!staff) {
    return json({
      avatar_id: null,
      avatar_url: null,
      ...DEMO_ADMIN,
      role: 'admin',
      display_name: DEMO_ADMIN.full_name,
      npi: null,
      compliance_access: true,
    })
  }
  return json({
    avatar_id: null,
    avatar_url: null,
    full_name: staff.full_name,
    email: staff.email,
    role: staff.role,
    display_name: staff.full_name,
    npi: staff.npi ?? null,
    compliance_access: staff.role === 'doctor',
  })
}

/** Answers one API request from the fixtures; null means "send it to the server". */
export function answerDemoRequest(method: string, url: URL, body: unknown): Response | null {
  if (url.pathname === '/api/me/profile') {
    if (method === 'GET') return demoProfile()
    // Saving would write the demo name onto the admin's real account.
    return json({ error: DEMO_WRITE_BLOCKED, code: 'DEMO_MODE' }, 403)
  }
  if (PASS_THROUGH.some((re) => re.test(url.pathname))) return null

  for (const route of DEMO_ROUTES) {
    if ((route.method ?? 'GET') !== method) continue
    const match = route.path.exec(url.pathname)
    if (!match) continue
    const result = route.respond({ method, url, params: match.slice(1), body })
    return result instanceof Response ? result : json(result)
  }

  if (method === 'GET') return json({ error: DEMO_NOT_AVAILABLE, code: 'DEMO_MODE' }, 403)
  return acceptWrite(method, body)
}

/**
 * A save with no demo handler of its own still succeeds, so the page carries on
 * as it would with a real server; it echoes what was sent plus a new id. Handlers
 * in the fixtures (lib/demo/store.ts) make the change show up on later reads.
 */
function acceptWrite(method: string, body: unknown): Response {
  if (method === 'DELETE') return json({ success: true })
  const fields = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const id = typeof fields.id === 'number' || typeof fields.id === 'string' ? fields.id : nextDemoId()
  const data = { ...fields, id }
  return json({ success: true, data, ...data })
}
