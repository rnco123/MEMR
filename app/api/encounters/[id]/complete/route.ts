import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  AuthenticationError,
  AuthorizationError,
  ValidationError,
  handleApiError,
} from '@/lib/api-error-handler'
import { isPhysicianRole } from '@/lib/roles'
import { fetchUserRole } from '@/lib/fetch-user-role'
import { assertEncounterAccess, ENCOUNTER_WRITE_ACCESS } from '@/lib/encounters/assert-access'
import { completeEncounter } from '@/lib/encounter/complete-encounter'
import { auditPhi } from '@/lib/audit-phi'
import { isImmigrationEncounterForI693 } from '@/lib/i693/immigration-eligibility'
import { isI693ApiRole } from '@/lib/immigration/api-auth'
import { syncImmigrationCase } from '@/lib/immigration/case-sync'
import { assertSoapSignable, SoapBlockedError } from '@/lib/soap/soap-sign-gate'

export const dynamic = 'force-dynamic'

function parseEncounterId(raw: string | undefined): number {
  const id = Number(raw)
  if (!Number.isFinite(id) || id <= 0) throw new ValidationError('Invalid encounter id')
  return id
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const encounterId = parseEncounterId(params.id)
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()
    if (authError || !user) throw new AuthenticationError()

    const admin = createAdminClient()
    const { data: enc } = await admin
      .from('encounters')
      .select(`
        id,
        consent_ack,
        program_type,
        appointments:appointment_id (
          services:service_id ( id, title_en, title_es )
        )
      `)
      .eq('id', encounterId)
      .maybeSingle()

    const isI693 = isImmigrationEncounterForI693(enc)

    const roleInfo = await fetchUserRole(supabase, user.id)
    if (isI693) {
      if (!isI693ApiRole(roleInfo?.role)) {
        throw new AuthorizationError('Clinical staff and physicians only')
      }
      await assertEncounterAccess(admin, user.id, encounterId)
    } else {
      if (!isPhysicianRole(roleInfo?.role)) {
        throw new AuthorizationError('Only physicians can complete encounters')
      }
      await assertEncounterAccess(admin, user.id, encounterId, ENCOUNTER_WRITE_ACCESS)
    }

    // SOAP template Block checks: the signed provider note (or, failing that,
    // the latest AI draft) must pass before the encounter can be completed.
    const [{ data: doctorSoap }, { data: aiRows }] = await Promise.all([
      admin
        .from('doctor_soapnotes')
        .select('subjective_text, objective_text, assessment_text, plan_text')
        .eq('encounter_id', encounterId)
        .maybeSingle(),
      admin
        .from('ai_soapnotes')
        .select('subjective_text, objective_text, assessment_text, plan_text')
        .eq('encounter_id', encounterId)
        .order('created_at', { ascending: false })
        .limit(1),
    ])
    const noteRow = (doctorSoap ?? aiRows?.[0] ?? null) as Record<string, string | null> | null
    await assertSoapSignable(admin, encounterId, {
      note: {
        subjective: noteRow?.subjective_text ?? '',
        objective: noteRow?.objective_text ?? '',
        assessment: noteRow?.assessment_text ?? '',
        plan: noteRow?.plan_text ?? '',
      },
      providerSigned: Boolean(doctorSoap),
    })

    const result = await completeEncounter(admin, { encounterId, userId: user.id })

    if (isI693) {
      await syncImmigrationCase(admin, encounterId, {
        manualStatus: 'completed',
        statusUpdatedByUserId: user.id,
      }).catch(() => {})
    }

    auditPhi({
      user,
      role: roleInfo?.role,
      action: 'encounter_updated',
      resourceType: 'encounter',
      resourceId: encounterId,
      metadata: { section: 'complete', is_i693: isI693 },
      request,
    })

    return NextResponse.json({ success: true, ...result })
  } catch (e) {
    if (e instanceof SoapBlockedError) {
      return NextResponse.json({ error: e.message, code: e.code, blocks: e.blocks }, { status: e.statusCode })
    }
    return handleApiError(e)
  }
}
