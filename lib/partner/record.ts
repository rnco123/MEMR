import 'server-only'
import { NotFoundError } from '@/lib/api-error-handler'
import type { PartnerContext } from '@/lib/partner/auth'
import { BOOKING_ROW_SELECT, toBookingRow } from '@/lib/partner/bookings'
import { loadCreditLines } from '@/lib/partner/credit'
import type { PartnerVisitRecord } from '@/lib/partner/types'

/**
 * One visit the partner booked, read only. Reads this visit's rows and nothing else, so
 * earlier visits on the same chart are never shown. Lab result files are left out: they
 * belong to the patient, not to a visit, so they cannot be limited to this one.
 */
export async function loadPartnerVisitRecord(
  { admin, tenantId }: Pick<PartnerContext, 'admin' | 'tenantId'>,
  bookingId: number
): Promise<PartnerVisitRecord> {
  const { data: row, error } = await admin
    .from('partner_bookings')
    .select(`appointment_id, ${BOOKING_ROW_SELECT}`)
    .eq('tenant_id', tenantId)
    .eq('id', bookingId)
    .in('status', ['booked', 'arrived'])
    .maybeSingle()
  if (error) throw error
  if (!row) throw new NotFoundError('Visit not found')
  const { appointment_id: appointmentId, ...booking } = row

  const [lines, encounter] = await Promise.all([
    loadCreditLines(admin, tenantId, { bookingId }),
    admin
      .from('encounters')
      .select('id')
      .eq('appointment_id', appointmentId)
      .eq('status', 'completed')
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])
  if (encounter.error) throw encounter.error
  const record: PartnerVisitRecord = {
    booking: toBookingRow(booking),
    finished: Boolean(encounter.data),
    note: null,
    diagnoses: [],
    prescriptions: [],
    labs: [],
    bill: lines
      .filter((line) => line.kind === 'charge' && !line.reversed)
      .map((line) => ({ item_name: line.item_name ?? '', amount_cents: -line.amount_cents, approved_by: line.approved_by })),
  }
  if (!encounter.data) return record

  const encounterId = encounter.data.id
  const [note, diagnoses, prescriptions, labs] = await Promise.all([
    admin
      .from('doctor_soapnotes')
      .select('subjective_text, objective_text, assessment_text, plan_text')
      .eq('encounter_id', encounterId)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin.from('encounter_diagnoses').select('diagnosis:diagnosis_id(icd_code, description)').eq('encounter_id', encounterId).order('id'),
    admin.from('prescriptions').select('medication_name, dosage, instructions').eq('encounter_id', encounterId).order('id'),
    admin.from('lab_orders').select('qty, product:lab_product_id(product)').eq('encounter_id', encounterId).order('id'),
  ])
  for (const result of [note, diagnoses, prescriptions, labs]) if (result.error) throw result.error
  if (note.data) {
    record.note = {
      subjective: note.data.subjective_text,
      objective: note.data.objective_text,
      assessment: note.data.assessment_text,
      plan: note.data.plan_text,
    }
  }
  record.diagnoses = (diagnoses.data ?? []).flatMap((entry) => {
    const diagnosis = entry.diagnosis as unknown as { icd_code: string | null; description: string | null } | null
    return diagnosis ? [{ code: diagnosis.icd_code, name: diagnosis.description ?? '' }] : []
  })
  record.prescriptions = (prescriptions.data ?? []).map((rx) => ({
    name: rx.medication_name ?? '',
    dosage: rx.dosage,
    instructions: rx.instructions,
  }))
  record.labs = (labs.data ?? []).map((lab) => ({
    name: (lab.product as unknown as { product: string | null } | null)?.product ?? '',
    qty: Number(lab.qty),
  }))
  return record
}
