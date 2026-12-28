import { NextResponse } from 'next/server'
import { z } from 'zod'
import { AppError, handleApiError, RateLimitError, ValidationError } from '@/lib/api-error-handler'
import { auditPartner, requirePartner } from '@/lib/partner/auth'
import { peekRateLimit, recordAttempt, resetRateLimit } from '@/lib/rate-limit'
import { createSessionClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const CODE_LIMIT = { limit: 5, windowMs: 15 * 60 * 1000 }
const bodySchema = z
  .object({ factor_id: z.string().uuid(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') })
  .strict()

/**
 * What the sign-in screen needs next: a code from the existing authenticator, or a new
 * QR to scan. A new QR is only ever issued while no authenticator is confirmed.
 */
export async function GET() {
  try {
    await requirePartner({ allowBeforeTwoFactor: true, allowHistoryOnly: true })
    const supabase = await createSessionClient()
    const { data: factors, error } = await supabase.auth.mfa.listFactors()
    if (error) throw error
    const verified = factors.totp.find((factor) => factor.status === 'verified')
    if (verified) return NextResponse.json({ step: 'verify', factor_id: verified.id })

    // Abandoned enrolments block a new one with the same name.
    for (const factor of factors.all.filter((f) => f.status === 'unverified')) {
      const { error: removeError } = await supabase.auth.mfa.unenroll({ factorId: factor.id })
      if (removeError) throw removeError
    }
    const { data: enrolled, error: enrolError } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Authenticator app',
      issuer: 'MyClinicMD',
    })
    if (enrolError) throw enrolError
    return NextResponse.json(
      { step: 'enrol', factor_id: enrolled.id, qr_code: enrolled.totp.qr_code, secret: enrolled.totp.secret },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (e) {
    return handleApiError(e)
  }
}

export async function POST(request: Request) {
  try {
    const context = await requirePartner({ allowBeforeTwoFactor: true, allowHistoryOnly: true })
    const key = `partner-2fa:${context.user.id}`
    if (peekRateLimit(key, CODE_LIMIT).blocked) {
      throw new RateLimitError('Too many wrong codes. Try again in 15 minutes.')
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw new ValidationError('Enter the 6-digit code')

    const supabase = await createSessionClient()
    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId: parsed.data.factor_id,
      code: parsed.data.code,
    })
    if (error) {
      recordAttempt(key, CODE_LIMIT)
      throw new AppError('That code is not right. Try the newest code in your app.', 400, 'TWO_FACTOR_INVALID')
    }
    resetRateLimit(key)
    await auditPartner(context, 'two_factor_verified', 'user', context.user.id)
    return NextResponse.json({ success: true })
  } catch (e) {
    return handleApiError(e)
  }
}
