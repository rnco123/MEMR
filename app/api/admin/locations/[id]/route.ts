import { NextResponse } from 'next/server'
import { handleApiError, ValidationError } from '@/lib/api-error-handler'
import { requireAdminUser } from '@/lib/admin-auth'
import { revalidateCache } from '@/lib/cache'
import { logAuditEvent } from '@/lib/audit-server'
import type { AdminLocationRow } from '@/lib/locations/admin-row'
import { canonicalSpecialHours } from '@/lib/locations/special-hours'
import { locationUpdateSchema } from '@/lib/validation'
import { bridgeGet, bridgePatch } from '@/lib/bridge/sync'

export const dynamic = 'force-dynamic'

function parseId(raw: string | undefined): number {
  const id = Number(raw)
  if (!Number.isFinite(id) || id <= 0) {
    throw new ValidationError('Invalid location id')
  }
  return id
}

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  try {
    await requireAdminUser()
    const locationId = parseId(params.id)
    const data = await bridgeGet<AdminLocationRow>(`/locations/${locationId}`)
    return NextResponse.json({ data })
  } catch (e) {
    return handleApiError(e)
  }
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  try {
    const user = await requireAdminUser()
    const locationId = parseId(params.id)

    let body: unknown
    try {
      body = await request.json()
    } catch {
      throw new ValidationError('Invalid JSON body')
    }

    const parsed = locationUpdateSchema.safeParse(body)
    if (!parsed.success) throw parsed.error

    // The schema turns every absent optional field into null. Forwarding those would
    // make a partial update (the enable/disable toggle sends only is_active) erase the
    // location's hours, address and phone in both databases, so send only what the
    // caller actually included.
    const sent = new Set(Object.keys(body as Record<string, unknown>))
    const patch = Object.fromEntries(Object.entries(parsed.data).filter(([key]) => sent.has(key)))
    // Special hours are stored as canonical JSON (validated, sorted, past dates dropped).
    if ('special_hours' in patch) patch.special_hours = canonicalSpecialHours(parsed.data.special_hours)

    const result = await bridgePatch<{ data: AdminLocationRow; portal_synced: boolean }>(
      `/locations/${locationId}`,
      patch
    )

    await revalidateCache('locations')
    await logAuditEvent('settings_changed', 'system', locationId, {
      action:
        parsed.data.is_active === false
          ? 'location_disabled'
          : parsed.data.is_active === true
            ? 'location_enabled'
            : 'location_updated',
      title: result.data.title,
      tenant_id: result.data.tenant_id,
      actor_id: user.id,
    })

    return NextResponse.json({
      success: true,
      data: result.data,
      portal_synced: result.portal_synced,
    })
  } catch (e) {
    return handleApiError(e)
  }
}
