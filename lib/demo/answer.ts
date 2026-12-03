import { DEMO_ROUTES } from '@/lib/demo/fixtures'
import { DEMO_ROLE_STAFF_UID, DEMO_STAFF } from '@/lib/demo/fixtures/base'
import { DEMO_NOT_AVAILABLE, DEMO_WRITE_BLOCKED, getDemoRole } from '@/lib/demo/demo-mode'

/**
 * Requests that keep going to the server in demo mode: sign-in, staff chat,
 * avatars, the audit trail and health. The admin's own profile goes through too,
 * except while viewing as the demo doctor or nurse (see demoProfile).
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

/** The profile the app loads its role from, so the whole UI follows the demo role. */
function demoProfile(): Response | null {
  const staff = demoStaffMember()
  if (!staff) return null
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
    if (getDemoRole() !== 'admin') return json({ error: DEMO_WRITE_BLOCKED, code: 'DEMO_MODE' }, 403)
  }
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
