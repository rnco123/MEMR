import type { SupabaseClient } from '@supabase/supabase-js'
import { ValidationError } from '@/lib/api-error-handler'
import { loadIntakeForEncounter } from '@/lib/encounters/load-intake-for-encounter'
import { loadLatestVitalsForEncounter } from '@/lib/vitals/save-encounter-vitals'
import { loadEncounterPhysicalExamination } from '@/lib/encounter/physical-examination-store'
import {
  ENCOUNTER_I693_ELIGIBILITY_SELECT,
  isImmigrationEncounterForI693,
} from '@/lib/i693/immigration-eligibility'
import { resolvePatientI693ForEncounter } from '@/lib/i693/patient-form'
import { extractNurseScreeningFromForm } from '@/lib/i693/nurse-screening'
import type { I693FormData } from '@/lib/i693/types'
import { ageFromDateOfBirth, soapSexOf, type SoapChart, type SoapLabs, type SoapPregnancy } from '@/lib/soap/soap-sections'

/**
 * Everything the SOAP template needs, loaded once per encounter. Used by the
 * generator and by the sign-time validation so both see the same chart.
 */
export type LoadedSoapChart = {
  chart: SoapChart
  encounter: { id: number; patient_id: number | null; doctor_id: number | null; status: string | null }
  /** A provider has saved the note for this encounter (the signature). */
  providerSigned: boolean
}

const s = (v: unknown) => (v == null ? '' : String(v).trim())

function pregnancyFromIntake(intake: Record<string, unknown> | null): SoapPregnancy | null {
  if (!intake || intake.pregnant == null) return null
  const weeks = intake.pregnancy_weeks != null && intake.pregnancy_weeks !== '' ? Number(intake.pregnancy_weeks) : null
  return {
    pregnant: intake.pregnant === true,
    weeks: weeks != null && Number.isFinite(weeks) ? weeks : null,
    lmp: s(intake.lmp) ? s(intake.lmp).slice(0, 10) : null,
  }
}

function pregnancyFromI693(form: Partial<I693FormData> | null): SoapPregnancy | null {
  if (!form) return null
  const screening = extractNurseScreeningFromForm(form)
  if (!screening.pregnant) return null
  const weeks = Number(screening.pregnancy_weeks)
  return {
    pregnant: screening.pregnant === 'yes',
    weeks: screening.pregnancy_weeks && Number.isFinite(weeks) ? weeks : null,
    lmp: s(screening.last_menstrual_period) || null,
  }
}

function labsFromI693(form: Partial<I693FormData> | null): SoapLabs {
  const tb = form?.tb_screening
  const sti = form?.syphilis_sti
  return {
    igra: s(tb?.quantiferon_t_spot) || null,
    syphilis: s(sti?.syphilis_result) || null,
    gonorrhea: s(sti?.gonorrhea_result) || null,
    chest_xray: s(tb?.chest_xray) || null,
  }
}

export async function loadSoapChart(admin: SupabaseClient, encounterId: number): Promise<LoadedSoapChart> {
  const { data: enc, error: encErr } = await admin
    .from('encounters')
    .select(`id, patient_id, intake_id, appointment_id, doctor_id, status, ${ENCOUNTER_I693_ELIGIBILITY_SELECT}`)
    .eq('id', encounterId)
    .maybeSingle()
  if (encErr) throw encErr
  if (!enc) throw new ValidationError('Encounter not found')

  const row = enc as Record<string, unknown>
  const patientId = row.patient_id != null && Number.isFinite(Number(row.patient_id)) ? Number(row.patient_id) : null
  const doctorId = row.doctor_id != null && Number.isFinite(Number(row.doctor_id)) ? Number(row.doctor_id) : null
  const intakeId = row.intake_id != null && Number.isFinite(Number(row.intake_id)) ? Number(row.intake_id) : null
  const appointmentId =
    row.appointment_id != null && Number.isFinite(Number(row.appointment_id)) ? Number(row.appointment_id) : null
  const isI693 = isImmigrationEncounterForI693(enc as Parameters<typeof isImmigrationEncounterForI693>[0])

  const [intake, vitals, peBundle, patientRes, doctorRes, doctorSoapRes, i693] = await Promise.all([
    loadIntakeForEncounter(admin, intakeId, appointmentId),
    loadLatestVitalsForEncounter(admin, encounterId),
    loadEncounterPhysicalExamination(admin, encounterId).catch(() => null),
    patientId != null
      ? admin.from('patients').select('date_of_birth, gender').eq('id', patientId).maybeSingle()
      : Promise.resolve({ data: null }),
    doctorId != null
      ? admin.from('doctors').select('full_name, first_name, last_name').eq('id', doctorId).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from('doctor_soapnotes').select('id').eq('encounter_id', encounterId).limit(1),
    isI693 && patientId != null ? resolvePatientI693ForEncounter(admin, patientId) : Promise.resolve(null),
  ])

  const patient = (patientRes?.data as { date_of_birth?: string | null; gender?: string | null } | null) ?? null
  const doctor = (doctorRes?.data as { full_name?: string | null; first_name?: string | null; last_name?: string | null } | null) ?? null
  const providerName = s(doctor?.full_name) || [s(doctor?.first_name), s(doctor?.last_name)].filter(Boolean).join(' ') || null
  const i693Form = (i693?.submission?.form_data as Partial<I693FormData> | null | undefined) ?? null
  const intakeRow = (intake as Record<string, unknown> | null) ?? null

  const pregnancy: SoapPregnancy = pregnancyFromIntake(intakeRow) ??
    pregnancyFromI693(i693Form) ?? { pregnant: null, weeks: null, lmp: null }

  const chart: SoapChart = {
    visitType: isI693 ? 'i693' : 'general',
    patient: { age: ageFromDateOfBirth(patient?.date_of_birth), sex: soapSexOf(patient?.gender) },
    pregnancy,
    intake: intakeRow,
    vitals: (vitals as Record<string, unknown> | null) ?? null,
    rosExam: peBundle?.ros_exam ?? null,
    labs: isI693 ? labsFromI693(i693Form) : null,
    collectedBy: s(intakeRow?.editor_name) || s(peBundle?.last_audit?.editor_name) || null,
    provider: providerName,
  }

  return {
    chart,
    encounter: { id: encounterId, patient_id: patientId, doctor_id: doctorId, status: s(row.status) || null },
    providerSigned: Array.isArray(doctorSoapRes?.data) && doctorSoapRes.data.length > 0,
  }
}
