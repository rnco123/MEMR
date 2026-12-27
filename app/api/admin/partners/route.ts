import { NextResponse } from 'next/server'
import { requireAdminUser } from '@/lib/admin-auth'
import { handleApiError } from '@/lib/api-error-handler'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    await requireAdminUser()
    const admin = createAdminClient()
    const { data, error } = await admin
      .from('tenants')
      .select('id, name, tenant_code, partner_settings(status), partner_locations(location_id, allowed), partner_users(uid, active)')
      .eq('tenant_type', 'partner')
      .order('name')
    if (error) throw error
    type Row = {
      id: number
      name: string
      tenant_code: string
      partner_settings: { status: string } | { status: string }[] | null
      partner_locations: { allowed: boolean }[]
      partner_users: { active: boolean }[]
    }
    const rows = ((data ?? []) as unknown as Row[]).map((row) => {
      const settings = Array.isArray(row.partner_settings) ? row.partner_settings[0] : row.partner_settings
      return {
        id: row.id,
        name: row.name,
        tenant_code: row.tenant_code,
        status: settings?.status === 'active' ? 'active' : 'suspended',
        location_count: row.partner_locations.filter((l) => l.allowed).length,
        user_count: row.partner_users.filter((u) => u.active).length,
      }
    })
    return NextResponse.json({ data: rows })
  } catch (e) {
    return handleApiError(e)
  }
}
