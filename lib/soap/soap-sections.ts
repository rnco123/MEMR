import { occupationNameById } from '@/lib/intake/occupations'
import {
  EXAM_NOTE_ROWS,
  ROS_NOTE_ROWS,
  examChaperone,
  examStatusOf,
  formatFindingLabels,
  rosRowFindings,
  rosRowStatus,
  type RosExamData,
} from '@/lib/encounter/physical-examination'
import {
  EXAM_NORMAL_ABDOMEN_PREGNANT,
  EXAM_NORMAL_PHRASES,
  I693_CHIEF_COMPLAINT,
  LAB_RESULT_WORDS,
  MISSING,
  ROS_DENIES_SYMPTOMS,
} from '@/lib/soap/soap-phrases'

/**
 * Deterministic SOAP sections — pure functions over chart data, no AI and no
 * framework imports (unit-tested). They render the AI SOAP Note Template
 * (Oct 2026): every field sits in its section by source, in a fixed order,
 * with full words. Patient-reported data (CC, HPI, ROS, history) is
 * Subjective; measured or observed data (vitals, exam, labs) is Objective.
 * Nothing is ever invented: an empty field prints "[MISSING]" and is listed
 * in the warnings the caller shows.
 */

export type SoapSex = 'female' | 'male' | null
export type SoapVisitType = 'i693' | 'general'

export type SoapPregnancy = {
  pregnant: boolean | null
  weeks: number | null
  /** YYYY-MM-DD */
  lmp: string | null
}

export type SoapLabs = Partial<Record<'igra' | 'syphilis' | 'gonorrhea' | 'chest_xray', string | null>>

export type SoapChart = {
  visitType: SoapVisitType
  patient: { age: number | null; sex: SoapSex }
  pregnancy: SoapPregnancy
  intake: Record<string, unknown> | null
  vitals: Record<string, unknown> | null
  rosExam: RosExamData | null
  /** I-693 lab panel; null for other visits. */
  labs: SoapLabs | null
  collectedBy: string | null
  provider: string | null
}

export type SoapSectionResult = { text: string; warnings: string[] }

const s = (v: unknown) => (v == null ? '' : String(v).trim())

function formatListItem(raw: string): string {
  const text = raw.trim()
  if (!text) return ''
  if (/^yes$/i.test(text)) return 'Yes'
  if (/^no$/i.test(text)) return 'No'
  return text
}

/**
 * Arrays (or JSON-stringified arrays from intake storage) → readable CSV text.
 * Never leaves `["Rest"]` / `["no"]` in the note.
 */
export function formatIntakeListValue(v: unknown): string {
  if (v == null) return ''
  if (Array.isArray(v)) {
    return v.map((x) => formatListItem(s(x))).filter(Boolean).join(', ')
  }
  if (typeof v === 'string') {
    const trimmed = v.trim()
    if (!trimmed) return ''
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (Array.isArray(parsed)) {
          return parsed.map((x) => formatListItem(s(x))).filter(Boolean).join(', ')
        }
      } catch {
        // fall through — plain free text that happened to start with '['
      }
    }
    return formatListItem(trimmed)
  }
  return formatListItem(s(v))
}

const arr = formatIntakeListValue

/**
 * Light, deterministic cleanup of patient-typed free text: whitespace,
 * casing, and trailing punctuation only. Never rephrases — the facts and
 * wording stay the patient's own (medical-legal requirement).
 */
export function tidyFreeText(v: unknown): string {
  let text = s(v).replace(/\s+/g, ' ')
  if (!text) return ''
  if (text.length > 3 && text === text.toUpperCase() && /[A-Z]{4,}/.test(text)) {
    text = text.toLowerCase()
  }
  text = text.replace(/[.,;:\s]+$/, '')
  return text
}

const sentence = (v: unknown) => {
  const text = tidyFreeText(v)
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : ''
}

const midSentence = (v: unknown) => {
  const text = tidyFreeText(v)
  if (/^[A-Z][a-z]/.test(text) && !/^(I|I['’]m|I['’]ve)\b/.test(text)) {
    return text.charAt(0).toLowerCase() + text.slice(1)
  }
  return text
}

/** "yes"/"no" (plain or JSON list) → boolean; null when not answered. */
function yesNo(v: unknown): boolean | null {
  const text = arr(v).toLowerCase()
  if (!text) return null
  if (text.includes('yes')) return true
  if (text.includes('no')) return false
  return null
}

/** Age in whole years from a YYYY-MM-DD date of birth; null when unusable. */
export function ageFromDateOfBirth(dob: unknown, now: Date = new Date()): number | null {
  const text = s(dob)
  if (!text) return null
  const birth = new Date(text.includes('T') ? text : `${text.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(birth.getTime())) return null
  // Calendar years, not days / 365.25, which is a year short on some birthdays.
  const hadBirthday =
    now.getMonth() > birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() >= birth.getDate())
  const age = now.getFullYear() - birth.getFullYear() - (hadBirthday ? 0 : 1)
  return Number.isFinite(age) && age >= 0 && age < 130 ? age : null
}

export function soapSexOf(gender: unknown): SoapSex {
  const g = s(gender).toLowerCase()
  if (g === 'female' || g === 'f') return 'female'
  if (g === 'male' || g === 'm') return 'male'
  return null
}

/** ROS rows that apply to this patient's sex (both when unknown). */
export function rosRowsForChart(sex: SoapSex) {
  return ROS_NOTE_ROWS.filter((row) => !row.sex || !sex || row.sex === sex)
}

/** "Pregnant, 12 weeks" / "Pregnant, LMP 2026-10-01" / "Pregnant, [MISSING] weeks". */
function pregnancyPhrase(p: SoapPregnancy): { text: string; missing: boolean } {
  if (p.weeks != null) return { text: `Pregnant, ${p.weeks} weeks`, missing: false }
  if (p.lmp) return { text: `Pregnant, LMP ${p.lmp}`, missing: false }
  return { text: `Pregnant, ${MISSING} weeks`, missing: true }
}

export const WARN = {
  pregnancyWeeks: 'Pregnancy weeks / LMP missing',
  medications: 'Medications missing',
  occupation: 'Occupation missing',
  provider: 'Provider signature missing',
  chestXray: 'Chest X-ray choice missing (deferred or shielded)',
  cc: 'Chief complaint missing',
  hpi: 'HPI missing',
  pmh: 'Past medical history missing',
  psh: 'Surgical history missing',
  allergies: 'Allergies missing',
  social: 'Social history missing',
} as const

/** Patient-reported story → Subjective, in template order. */
export function buildSubjectiveSection(chart: SoapChart): SoapSectionResult {
  const warnings: string[] = []
  const intake = chart.intake ?? {}
  const isI693 = chart.visitType === 'i693'
  const lines: string[] = []

  // CC
  const cc = isI693 ? I693_CHIEF_COMPLAINT : sentence(intake.chief_complaint)
  if (!cc) warnings.push(WARN.cc)
  lines.push(`CC: ${cc || MISSING}`)

  // HPI
  const who = [chart.patient.age != null ? `${chart.patient.age}-year-old` : null, chart.patient.sex]
    .filter(Boolean)
    .join(' ')
  const reason = isI693 ? 'USCIS I-693 immigration medical exam' : midSentence(intake.chief_complaint)
  const hpiParts: string[] = []
  if (reason) hpiParts.push(`${who ? `${who} presents` : 'Presents'} for ${reason}.`)
  else if (who) hpiParts.push(`${who} presents.`)
  const pregnant = chart.patient.sex !== 'male' && chart.pregnancy.pregnant === true
  if (pregnant) {
    const p = pregnancyPhrase(chart.pregnancy)
    hpiParts.push(`Currently ${p.text.charAt(0).toLowerCase()}${p.text.slice(1)}.`)
    if (p.missing) warnings.push(WARN.pregnancyWeeks)
  }
  const symptoms = midSentence(intake.symptoms_description)
  if (symptoms) {
    const detail: string[] = [`Reports ${symptoms}`]
    const location = tidyFreeText(intake.location)
    const onset = tidyFreeText(intake.onset)
    if (location) detail.push(`location: ${location}`)
    if (onset) detail.push(`since ${onset}`)
    // Severity prints only for a symptom visit, never for a screening or I-693.
    if (!isI693 && intake.severity != null && s(intake.severity)) detail.push(`severity ${s(intake.severity)}/10`)
    hpiParts.push(`${detail.join('; ')}.`)
    const relieving = tidyFreeText(arr(intake.relieving_factors))
    if (relieving) hpiParts.push(`Relieved by ${relieving}.`)
  } else if (reason) {
    hpiParts.push('No acute complaints.')
  }
  const hpi = hpiParts.join(' ')
  if (!hpi) warnings.push(WARN.hpi)
  lines.push(`HPI: ${hpi || MISSING}`)

  // ROS
  lines.push('')
  lines.push('ROS:')
  for (const row of rosRowsForChart(chart.patient.sex)) {
    const status = rosRowStatus(chart.rosExam, row.key)
    let value: string
    if (status === 'denies') value = `Denies ${ROS_DENIES_SYMPTOMS[row.key as string] ?? 'symptoms'}`
    else if (status === 'positive') {
      const detail = formatFindingLabels(rosRowFindings(chart.rosExam, row.key))
      value = detail ? `Positive: ${detail}` : 'Positive'
    } else if (status === 'not_asked') value = 'Not asked'
    else {
      value = MISSING
      warnings.push(`ROS ${row.label} not documented`)
    }
    if (row.key === 'gyn' && pregnant) {
      const p = pregnancyPhrase(chart.pregnancy)
      value = `${p.text}. ${value}`
    }
    if (row.key === 'gyn' && chart.rosExam?.ros?.gyn_lmp && !pregnant) {
      value = `${value}. LMP ${s(chart.rosExam.ros.gyn_lmp)}`
    }
    lines.push(`${row.label}: ${value}`)
  }

  // History
  lines.push('')
  const pmh = arr(intake.medical_conditions)
  if (!pmh) warnings.push(WARN.pmh)
  lines.push(`PMH: ${pmh || MISSING}`)
  const cancer = s(intake.cancer_type)
  if (cancer) lines.push(`Cancer history: ${cancer}`)

  const psh = yesNo(intake.surgeries)
  if (psh == null) warnings.push(WARN.psh)
  lines.push(`PSH: ${psh == null ? MISSING : psh ? 'Yes (see chart)' : 'None'}`)

  const meds = arr(intake.current_medications)
  if (!meds) warnings.push(WARN.medications)
  lines.push(`Medications: ${meds || MISSING}`)

  const allergiesRaw = arr(intake.allergies)
  const allergiesYesNo = yesNo(intake.allergies)
  let allergies: string
  if (allergiesYesNo === false) allergies = 'NKDA'
  else if (allergiesYesNo === true) allergies = 'Yes (see chart)'
  else allergies = allergiesRaw
  if (!allergies) warnings.push(WARN.allergies)
  lines.push(`Allergies: ${allergies || MISSING}`)

  const tobacco = intake.tobacco_use
  const alcohol = intake.alcohol_use
  const drugs = intake.drug_use
  if (tobacco == null && alcohol == null && drugs == null) {
    warnings.push(WARN.social)
    lines.push(`Social: ${MISSING}`)
  } else if (!tobacco && !alcohol && !drugs) {
    lines.push('Social: Denies tobacco, alcohol, recreational drugs')
  } else {
    lines.push(
      `Social: Tobacco ${tobacco ? 'yes' : 'no'}, alcohol ${alcohol ? 'yes' : 'no'}, recreational drugs ${drugs ? 'yes' : 'no'}`
    )
  }

  let occupation = ''
  if (intake.occupation != null && s(intake.occupation)) {
    occupation = occupationNameById(Number(intake.occupation)) ?? s(intake.occupation)
  }
  if (!occupation) warnings.push(WARN.occupation)
  lines.push(`Occupation: ${occupation || MISSING}`)

  const fh: string[] = []
  if (intake.fh_diabetes) fh.push('Diabetes')
  if (intake.fh_hypertension) fh.push('Hypertension')
  if (intake.fh_cancer) fh.push('Cancer')
  if (intake.fh_heart_disease) fh.push('Heart disease')
  // The intake records family history as checkboxes, so "none ticked" means none reported.
  lines.push(`Family history: ${fh.length ? fh.join(', ') : 'None reported'}`)

  return { text: lines.join('\n'), warnings }
}

type VitalsLike = Record<string, unknown> | null

function num(v: unknown): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Vitals line with units; a missing measurement prints [MISSING]. */
export function formatVitalsLine(v: VitalsLike, warnings: string[]): string {
  const sys = num(v?.bp_systolic)
  const dia = num(v?.bp_diastolic)
  const parts: string[] = []
  const missing = (label: string) => {
    warnings.push(`${label} missing`)
    return MISSING
  }
  parts.push(`BP ${sys != null && dia != null ? `${sys}/${dia}` : missing('BP')} mmHg`)
  const hr = num(v?.heart_rate)
  parts.push(`HR ${hr ?? missing('HR')} bpm`)
  const rr = num(v?.respiratory_rate)
  parts.push(`RR ${rr ?? missing('RR')}/min`)
  const temp = num(v?.temperature)
  parts.push(`Temp ${temp ?? missing('Temp')} ${s(v?.temperature_unit) || 'F'}`)
  const spo2 = num(v?.spo2)
  parts.push(`SpO2 ${spo2 ?? missing('SpO2')}%`)
  const height = num(v?.height)
  parts.push(`Height ${height ?? missing('Height')} ${s(v?.height_unit) || 'in'}`)
  const weight = num(v?.weight)
  parts.push(`Weight ${weight ?? missing('Weight')} ${s(v?.weight_unit) || 'lb'}`)
  const bmi = num(v?.bmi)
  parts.push(`BMI ${bmi != null ? bmi.toFixed(1) : missing('BMI')}`)
  return `Vitals: ${parts.join(' | ')}`
}

/** Measured vitals + provider exam + labs → Objective, in template order. */
export function buildObjectiveSection(chart: SoapChart): SoapSectionResult {
  const warnings: string[] = []
  const lines: string[] = []
  const pregnant = chart.patient.sex !== 'male' && chart.pregnancy.pregnant === true

  lines.push(formatVitalsLine(chart.vitals, warnings))
  if (s(chart.vitals?.notes)) lines.push(`Vitals notes: ${s(chart.vitals?.notes)}`)

  lines.push('')
  lines.push('Physical Exam:')
  for (const row of EXAM_NOTE_ROWS) {
    const status = examStatusOf(chart.rosExam?.exam?.[row.key])
    let value: string
    if (status === 'normal') {
      value =
        row.key === 'abdomen' && pregnant
          ? EXAM_NORMAL_ABDOMEN_PREGNANT
          : (EXAM_NORMAL_PHRASES[row.key as string] ?? 'Normal')
    } else if (status === 'abnormal') {
      const detail = formatFindingLabels(chart.rosExam?.exam_findings?.[row.key as string])
      value = detail ? detail : 'Abnormal'
    } else if (status === 'not_performed') value = 'Not performed'
    else if (status === 'deferred') value = 'Deferred'
    else {
      value = MISSING
      warnings.push(
        row.sensitive
          ? `${row.label} exam not documented (select Not performed, or Normal/Abnormal with chaperone)`
          : `${row.label} exam not documented`
      )
    }
    if (row.sensitive && (status === 'normal' || status === 'abnormal')) {
      const chaperone = examChaperone(chart.rosExam, row.key)
      if (chaperone) value = `${value}, chaperone: ${chaperone}`
      else warnings.push(`${row.label} exam ${status} without a chaperone name`)
    }
    if (row.key === 'ms' && s(chart.rosExam?.exam?.ms_sites)) value = `${value} (${s(chart.rosExam?.exam?.ms_sites)})`
    lines.push(`${row.label}: ${value}`)
  }
  if (s(chart.rosExam?.remarks)) lines.push(`Exam remarks: ${s(chart.rosExam?.remarks)}`)

  if (chart.visitType === 'i693') {
    lines.push('')
    lines.push('Labs/Imaging:')
    const labs = chart.labs ?? {}
    const labLine = (label: string, raw: string | null | undefined) => {
      const value = s(raw)
      if (!value) {
        warnings.push(`${label} result missing`)
        return `${label}: ${MISSING}`
      }
      return `${label}: ${LAB_RESULT_WORDS[value.toLowerCase()] ?? value}`
    }
    lines.push(labLine('IGRA', labs.igra))
    lines.push(labLine('Syphilis', labs.syphilis))
    lines.push(labLine('Gonorrhea', labs.gonorrhea))
    const cxr = s(labs.chest_xray)
    if (pregnant) {
      const ok = /deferred|shield/i.test(cxr)
      if (!ok) warnings.push(WARN.chestXray)
      lines.push(`Chest X-ray: ${ok ? cxr : MISSING}`)
    } else {
      lines.push(labLine('Chest X-ray', cxr))
    }
  }

  return { text: lines.join('\n'), warnings }
}

/** "Collected by: … Provider: …" footer; the provider is [MISSING] until signed. */
export function buildSignatureLine(chart: SoapChart): SoapSectionResult {
  const warnings: string[] = []
  const collected = s(chart.collectedBy) || MISSING
  const provider = s(chart.provider)
  if (!provider) warnings.push(WARN.provider)
  return {
    text: `Collected by: ${collected}    Provider: ${provider || `${MISSING}, signature pending`}`,
    warnings,
  }
}
