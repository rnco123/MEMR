import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/api-error-handler'
import { requirePartner } from '@/lib/partner/auth'
import { loadPartnerOptions } from '@/lib/partner/bookings'

export const dynamic = 'force-dynamic'

/** Clinics and services this partner may book. */
export async function GET() {
  try {
    return NextResponse.json({ data: await loadPartnerOptions(await requirePartner()) })
  } catch (e) {
    return handleApiError(e)
  }
}
