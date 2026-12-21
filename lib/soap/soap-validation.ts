import {
  EXAM_NOTE_ROWS,
  examChaperone,
  examStatusOf,
  rosRowStatus,
} from '@/lib/encounter/physical-examination'
import { rosRowsForChart, type SoapChart } from '@/lib/soap/soap-sections'
import { MISSING } from '@/lib/soap/soap-phrases'

/**
 * Code-side checks that run after the note is built (and again before it is
 * signed). They are the source of truth: the AI's own warnings are a helper.
 * A failed "block" stops signing; a "warn" shows a banner but allows it.
 */
export type SoapCheck = { level: 'block' | 'warn'; code: string; message: string }

export type SoapNoteText = {
  subjective: string
  objective: string
  assessment: string
  plan: string
}

export type SoapValidation = { blocks: SoapCheck[]; warnings: SoapCheck[] }

const ROS_ONLY_LABELS = ['Constitutional:', 'GI:', 'GYN:', 'Male GU:', 'Heme/Lymph:', 'ROS:']
const EXAM_ONLY_LABELS = ['Physical Exam:', 'Head:', 'Neck:', 'Abdomen:', 'Rectal:', 'General:']

/** A standalone "N" used as a value, e.g. "Skin: N" or "| N |". */
export function hasStandaloneN(text: string): boolean {
  return /(^|[\s:|,])N(?=$|[\s,.;|])/m.test(text)
}

function lineStartsWithAny(text: string, labels: string[]): boolean {
  return text.split('\n').some((line) => labels.some((label) => line.trim().startsWith(label)))
}

function valueAfter(text: string, label: string): string {
  const line = text.split('\n').find((l) => l.trim().startsWith(label))
  return line ? line.trim().slice(label.length).trim() : ''
}

/** Plausible-range checks for vitals (warn only). */
export function vitalsOutOfRange(vitals: Record<string, unknown> | null): string[] {
  if (!vitals) return []
  const out: string[] = []
  const n = (v: unknown) => (v == null || v === '' ? null : Number(v))
  const hr = n(vitals.heart_rate)
  if (hr != null && (hr > 220 || hr < 20)) out.push(`HR ${hr} bpm is outside the plausible range`)
  const rr = n(vitals.respiratory_rate)
  if (rr != null && (rr > 60 || rr < 4)) out.push(`RR ${rr}/min is outside the plausible range`)
  const temp = n(vitals.temperature)
  const unit = String(vitals.temperature_unit ?? 'F').toUpperCase()
  if (temp != null) {
    const f = unit === 'C' ? temp * 1.8 + 32 : temp
    if (f < 90 || f > 110) out.push(`Temp ${temp} ${unit} is outside the plausible range`)
  }
  const spo2 = n(vitals.spo2)
  if (spo2 != null && (spo2 < 50 || spo2 > 100)) out.push(`SpO2 ${spo2}% is outside the plausible range`)
  const sys = n(vitals.bp_systolic)
  const dia = n(vitals.bp_diastolic)
  if (sys != null && (sys > 300 || sys < 40)) out.push(`Systolic BP ${sys} is outside the plausible range`)
  if (dia != null && (dia > 200 || dia < 20)) out.push(`Diastolic BP ${dia} is outside the plausible range`)
  return out
}

/** BMI recomputed from height (in) and weight (lb); null when not computable. */
export function bmiFromVitals(vitals: Record<string, unknown> | null): number | null {
  if (!vitals) return null
  const h = Number(vitals.height)
  const w = Number(vitals.weight)
  if (!Number.isFinite(h) || !Number.isFinite(w) || h <= 0 || w <= 0) return null
  const hUnit = String(vitals.height_unit ?? 'in').toLowerCase()
  const wUnit = String(vitals.weight_unit ?? 'lb').toLowerCase()
  const meters = hUnit.startsWith('cm') ? h / 100 : hUnit.startsWith('m') && !hUnit.startsWith('mi') ? h : h * 0.0254
  const kg = wUnit.startsWith('kg') ? w : w * 0.45359237
  return kg / (meters * meters)
}

export function validateSoapNote(args: {
  chart: SoapChart
  note: SoapNoteText
  /** A provider has saved (signed) the note. */
  providerSigned: boolean
}): SoapValidation {
  const { chart, note } = args
  const blocks: SoapCheck[] = []
  const warnings: SoapCheck[] = []
  const block = (code: string, message: string) => blocks.push({ level: 'block', code, message })
  const warn = (code: string, message: string) => warnings.push({ level: 'warn', code, message })

  const all = [note.subjective, note.objective, note.assessment, note.plan].join('\n')
  if (hasStandaloneN(all)) block('standalone_n', 'The note contains a standalone "N" as a value; use full words')

  if (lineStartsWithAny(note.objective, ROS_ONLY_LABELS)) block('ros_in_objective', 'A ROS line appears under Objective')
  if (lineStartsWithAny(note.subjective, EXAM_ONLY_LABELS)) block('exam_in_subjective', 'An exam line appears under Subjective')

  const cc = valueAfter(note.subjective, 'CC:')
  const hpi = valueAfter(note.subjective, 'HPI:')
  if (!cc || cc === MISSING) block('cc_empty', 'Chief complaint is empty')
  if (!hpi || hpi === MISSING) block('hpi_empty', 'HPI is empty')

  const sex = chart.patient.sex
  const missingRos = rosRowsForChart(sex).filter((row) => !rosRowStatus(chart.rosExam, row.key)).map((r) => r.label)
  if (missingRos.length) block('ros_missing', `ROS not documented: ${missingRos.join(', ')}`)
  const missingExam = EXAM_NOTE_ROWS.filter((row) => !examStatusOf(chart.rosExam?.exam?.[row.key])).map((r) => r.label)
  if (missingExam.length) block('exam_missing', `Exam not documented: ${missingExam.join(', ')}`)

  const pregnant = sex !== 'male' && chart.pregnancy.pregnant === true
  if (pregnant && chart.pregnancy.weeks == null && !chart.pregnancy.lmp) {
    block('pregnancy_weeks', 'Patient is pregnant but weeks / LMP is empty')
  }
  if (pregnant && chart.visitType === 'i693') {
    const cxr = String(chart.labs?.chest_xray ?? '')
    if (!/deferred|shield/i.test(cxr)) block('chest_xray_choice', 'Pregnant I-693: chest X-ray must be deferred or performed with shielding')
  }

  for (const row of EXAM_NOTE_ROWS) {
    if (!row.sensitive) continue
    const status = examStatusOf(chart.rosExam?.exam?.[row.key])
    if ((status === 'normal' || status === 'abnormal') && !examChaperone(chart.rosExam, row.key)) {
      block('chaperone', `${row.label} exam is ${status} with no chaperone name`)
    }
  }

  if (sex === 'female' && lineStartsWithAny(note.subjective, ['Male GU:'])) block('sex_rows', 'Male GU printed for a female patient')
  if (sex === 'male' && lineStartsWithAny(note.subjective, ['GYN:'])) block('sex_rows', 'GYN printed for a male patient')

  if (!args.providerSigned) block('not_signed', 'Exam, Assessment and Plan are not signed by a provider')

  for (const message of vitalsOutOfRange(chart.vitals)) warn('vitals_range', message)

  const storedBmi = chart.vitals?.bmi != null && chart.vitals.bmi !== '' ? Number(chart.vitals.bmi) : null
  const computed = bmiFromVitals(chart.vitals)
  if (storedBmi != null && computed != null && Math.abs(storedBmi - computed) > 0.2) {
    warn('bmi_mismatch', `BMI ${storedBmi.toFixed(1)} differs from height/weight calculation (${computed.toFixed(1)})`)
  }

  if (chart.visitType === 'i693' && chart.intake?.severity != null && String(chart.intake.severity) !== '') {
    warn('severity_on_screening', 'A pain / severity score is recorded on an I-693 visit')
  }
  if (!String(chart.intake?.current_medications ?? '').replace(/[\[\]"\s]/g, '')) warn('medications_empty', 'Medications are empty')

  return { blocks, warnings }
}
