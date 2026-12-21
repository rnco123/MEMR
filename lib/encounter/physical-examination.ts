import type { EncounterStatus } from '@/lib/encounter-status'

// ── ROS / Physical Exam structured checkbox data ─────────────────────────────

/**
 * Review-of-systems answer (patient reported). Stored as full words; the
 * single letter "N" is never stored or printed in a note.
 */
export type RosStatus = 'denies' | 'positive' | 'not_asked'
/** Physical exam finding (clinician observed). */
export type ExamStatus = 'normal' | 'abnormal' | 'not_performed' | 'deferred'
/** Pre-2026 values still present on saved encounters: Normal / Abnormal / Not applicable. */
export type LegacySystemStatus = 'N' | 'A' | 'NA'
/**
 * Per-system status for ROS or physical exam rows as it may appear in stored
 * JSON. New saves write RosStatus / ExamStatus; old rows keep their letters
 * and are read through rosStatusOf() / examStatusOf(), so no data rewrite is
 * needed (the migration is additive only).
 */
export type SystemStatus = RosStatus | ExamStatus | LegacySystemStatus | null

export const ROS_STATUSES: readonly RosStatus[] = ['denies', 'positive', 'not_asked']
export const EXAM_STATUSES: readonly ExamStatus[] = ['normal', 'abnormal', 'not_performed', 'deferred']

/** Stored ROS value (new word or legacy letter) → spec value; null when not entered. */
export function rosStatusOf(value: unknown): RosStatus | null {
  if (value === 'denies' || value === 'positive' || value === 'not_asked') return value
  if (value === 'N') return 'denies'
  if (value === 'A') return 'positive'
  if (value === 'NA') return 'not_asked'
  return null
}

/** Stored exam value (new word or legacy letter) → spec value; null when not entered. */
export function examStatusOf(value: unknown): ExamStatus | null {
  if (value === 'normal' || value === 'abnormal' || value === 'not_performed' || value === 'deferred') return value
  if (value === 'N') return 'normal'
  if (value === 'A') return 'abnormal'
  if (value === 'NA') return 'not_performed'
  return null
}

/** True for the "positive / abnormal" family (legacy "A" included). */
export function isAbnormalStatus(value: unknown): boolean {
  return value === 'A' || value === 'positive' || value === 'abnormal'
}

/** Map of row key → list of finding labels marked abnormal for that row. */
export type FindingSelectionMap = Record<string, string[]>

/** Review of Systems (left column of the PE form). */
export type RosData = {
  cons?: SystemStatus          // Constitutional
  skin?: SystemStatus
  eyes?: SystemStatus
  ears?: SystemStatus
  nose?: SystemStatus
  throat?: SystemStatus
  /** Legacy combined CV / Respiratory row; read as a fallback for cv + resp. */
  cv_resp?: SystemStatus
  cv?: SystemStatus            // Cardiovascular (ROS)
  resp?: SystemStatus          // Respiratory (ROS)
  gi?: SystemStatus
  gu?: SystemStatus
  gyn?: SystemStatus
  gyn_lmp?: string | null      // LMP free-text
  male?: SystemStatus
  ms?: SystemStatus
  neu?: SystemStatus
  neu_numbness?: string | null
  neu_tingling?: string | null
  psych?: SystemStatus
  hemat_lymph?: SystemStatus
}

/** Physical Examination systems (right column of the PE form). */
export type ExamData = {
  general?: SystemStatus
  skin?: SystemStatus
  head?: SystemStatus
  eyes?: SystemStatus
  ears?: SystemStatus
  nose?: SystemStatus
  throat?: SystemStatus
  neck?: SystemStatus
  cv?: SystemStatus
  respir?: SystemStatus
  abdomen?: SystemStatus
  gu?: SystemStatus
  /** Required when the GU exam is normal or abnormal (sensitive exam). */
  gu_chaperone?: string | null
  rectal?: SystemStatus
  rectal_chaperone?: string | null
  ms?: SystemStatus
  ms_sites?: string | null     // Exam sites free-text
  neuro?: SystemStatus
  psych?: SystemStatus
}

/** Top-level payload stored as JSONB in ros_exam_data column. */
export type RosExamData = {
  ros?: RosData
  exam?: ExamData
  /** Abnormal findings selected per ROS row (row key → finding labels). */
  ros_findings?: FindingSelectionMap
  /** Abnormal findings selected per EXAM row (row key → finding labels). */
  exam_findings?: FindingSelectionMap
  remarks?: string | null
}

export function normalizeRosExamData(raw: unknown): RosExamData {
  if (raw == null) return {}
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown
    } catch {
      return {}
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  if (record.ros_exam && typeof record.ros_exam === 'object' && !Array.isArray(record.ros_exam)) {
    return normalizeRosExamData(record.ros_exam)
  }
  return {
    ros:
      record.ros && typeof record.ros === 'object' && !Array.isArray(record.ros)
        ? (record.ros as RosData)
        : undefined,
    exam:
      record.exam && typeof record.exam === 'object' && !Array.isArray(record.exam)
        ? (record.exam as ExamData)
        : undefined,
    ros_findings: normalizeFindingSelectionMap(record.ros_findings),
    exam_findings: normalizeFindingSelectionMap(record.exam_findings),
    remarks: typeof record.remarks === 'string' ? record.remarks : record.remarks == null ? null : String(record.remarks),
  }
}

export function coerceSystemStatus(value: unknown): SystemStatus | undefined {
  if (value === 'N' || value === 'A' || value === 'NA') return value
  if ((ROS_STATUSES as readonly string[]).includes(String(value))) return value as RosStatus
  if ((EXAM_STATUSES as readonly string[]).includes(String(value))) return value as ExamStatus
  return undefined
}

export function normalizeFindingSelectionMap(value: unknown): FindingSelectionMap | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: FindingSelectionMap = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(raw)) continue
    const labels = raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    if (labels.length) out[key] = labels
  }
  return Object.keys(out).length ? out : undefined
}

export function formatFindingLabels(labels: string[] | null | undefined): string | null {
  if (!labels?.length) return null
  return labels.join(', ')
}

export function getRosSystemStatus(data: RosExamData | null | undefined, key: keyof RosData): SystemStatus | undefined {
  return coerceSystemStatus(data?.ros?.[key])
}

export function getExamSystemStatus(data: RosExamData | null | undefined, key: keyof ExamData): SystemStatus | undefined {
  return coerceSystemStatus(data?.exam?.[key])
}

const ROS_WORDS: Record<RosStatus, string> = { denies: 'Denies', positive: 'Positive', not_asked: 'Not asked' }
const EXAM_WORDS: Record<ExamStatus, string> = {
  normal: 'Normal',
  abnormal: 'Abnormal',
  not_performed: 'Not performed',
  deferred: 'Deferred',
}

/** ROS value for a row, reading the legacy combined CV/Resp row for cv + resp. */
export function rosRowStatus(data: RosExamData | null | undefined, key: keyof RosData): RosStatus | null {
  const direct = rosStatusOf(data?.ros?.[key])
  if (direct) return direct
  if (key === 'cv' || key === 'resp') return rosStatusOf(data?.ros?.cv_resp)
  return null
}

/** Findings for a ROS row, falling back to the legacy combined CV/Resp row. */
export function rosRowFindings(data: RosExamData | null | undefined, key: keyof RosData): string[] {
  const own = data?.ros_findings?.[key as string]
  if (own?.length) return own
  if (key === 'cv' || key === 'resp') return data?.ros_findings?.cv_resp ?? []
  return []
}

/** Rows in note order. `sex` drops GYN for males and Male GU for females. */
export const ROS_NOTE_ROWS: ReadonlyArray<{ key: keyof RosData; label: string; sex?: 'female' | 'male' }> = [
  { key: 'cons', label: 'Constitutional' },
  { key: 'skin', label: 'Skin' },
  { key: 'eyes', label: 'Eyes' },
  { key: 'ears', label: 'Ears' },
  { key: 'nose', label: 'Nose' },
  { key: 'throat', label: 'Throat' },
  { key: 'cv', label: 'Cardiovascular' },
  { key: 'resp', label: 'Respiratory' },
  { key: 'gi', label: 'GI' },
  { key: 'gu', label: 'GU' },
  { key: 'gyn', label: 'GYN', sex: 'female' },
  { key: 'male', label: 'Male GU', sex: 'male' },
  { key: 'hemat_lymph', label: 'Heme/Lymph' },
  { key: 'ms', label: 'Musculoskeletal' },
  { key: 'neu', label: 'Neuro' },
  { key: 'psych', label: 'Psych' },
]

export const EXAM_NOTE_ROWS: ReadonlyArray<{ key: keyof ExamData; label: string; sensitive?: boolean }> = [
  { key: 'general', label: 'General' },
  { key: 'skin', label: 'Skin' },
  { key: 'head', label: 'Head' },
  { key: 'eyes', label: 'Eyes' },
  { key: 'ears', label: 'Ears' },
  { key: 'nose', label: 'Nose' },
  { key: 'throat', label: 'Throat' },
  { key: 'neck', label: 'Neck' },
  { key: 'cv', label: 'Cardiovascular' },
  { key: 'respir', label: 'Respiratory' },
  { key: 'abdomen', label: 'Abdomen' },
  { key: 'gu', label: 'GU', sensitive: true },
  { key: 'rectal', label: 'Rectal', sensitive: true },
  { key: 'ms', label: 'Musculoskeletal' },
  { key: 'neuro', label: 'Neuro' },
  { key: 'psych', label: 'Psych' },
]

/** Chaperone recorded for a sensitive exam row, if any. */
export function examChaperone(data: RosExamData | null | undefined, key: keyof ExamData): string {
  const value = key === 'gu' ? data?.exam?.gu_chaperone : key === 'rectal' ? data?.exam?.rectal_chaperone : null
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * ROS + exam as readable lines for AI context and legacy views. Full words
 * only; legacy letters are translated on the way out.
 */
export function formatRosExamForContext(data: RosExamData | null | undefined): string | null {
  if (!data) return null
  const lines: string[] = []
  const examFindings = data.exam_findings ?? {}
  for (const row of ROS_NOTE_ROWS) {
    const status = rosRowStatus(data, row.key)
    const findings = formatFindingLabels(rosRowFindings(data, row.key))
    if (status || findings) {
      lines.push(`${row.label} (ROS): ${status ? ROS_WORDS[status] : ''}${findings ? ` — ${findings}` : ''}`.trim())
    }
  }
  if (data.ros?.gyn_lmp) lines.push(`  LMP: ${data.ros.gyn_lmp}`)
  if (data.ros?.neu_numbness) lines.push(`  Numbness: ${data.ros.neu_numbness}`)
  if (data.ros?.neu_tingling) lines.push(`  Tingling: ${data.ros.neu_tingling}`)

  for (const row of EXAM_NOTE_ROWS) {
    const status = examStatusOf(data.exam?.[row.key])
    const findings = formatFindingLabels(examFindings[row.key as string])
    if (status || findings) {
      const chaperone = row.sensitive ? examChaperone(data, row.key) : ''
      lines.push(
        `${row.label} (Exam): ${status ? EXAM_WORDS[status] : ''}${findings ? ` — ${findings}` : ''}${
          chaperone ? `, chaperone: ${chaperone}` : ''
        }`.trim()
      )
    }
  }
  if (data.exam?.ms_sites) lines.push(`  MS Exam sites: ${data.exam.ms_sites}`)
  if (data.remarks) lines.push(`Remarks: ${data.remarks}`)
  return lines.length ? lines.join('\n') : null
}

// ── Legacy flat text fields ────────────────────────────────────────────────

/** Structured IMM / I-693 Part 7 style physical examination (nurse-entered). */
export type PhysicalExaminationData = {
  height?: string | null
  weight?: string | null
  bmi?: string | null
  blood_pressure?: string | null
  pulse?: string | null
  temperature?: string | null
  general_appearance?: string | null
  eyes_ears_nose_throat?: string | null
  cardiovascular?: string | null
  pulmonary?: string | null
  abdomen?: string | null
  musculoskeletal?: string | null
  neurologic?: string | null
  psychiatric?: string | null
  skin?: string | null
  lymphatic?: string | null
  remarks?: string | null
}

export type PhysicalExamAuditSummary = {
  editor_name: string | null
  editor_role: string | null
  updated_at: string
  /** When the exam was first recorded — the row's insert time, not the appointment. */
  recorded_at?: string | null
} | null

export const PHYSICAL_EXAM_ROW_SELECT =
  'encounter_id, ros_exam_data, general_appearance, eyes_ears_nose_throat, cardiovascular, pulmonary, abdomen, musculoskeletal, neurologic, psychiatric, skin, lymphatic, remarks, edited_by, editor_role, editor_name, created_at, updated_at'

/** Vitals-style measurements — stored on the row for legacy data; not edited in the PE form. */
export const PHYSICAL_EXAM_VITALS_KEYS = [
  'height',
  'weight',
  'bmi',
  'blood_pressure',
  'pulse',
  'temperature',
] as const satisfies readonly (keyof PhysicalExaminationData)[]

export const PHYSICAL_EXAM_SYSTEM_KEYS = [
  'general_appearance',
  'eyes_ears_nose_throat',
  'cardiovascular',
  'pulmonary',
  'abdomen',
  'musculoskeletal',
  'neurologic',
  'psychiatric',
  'skin',
  'lymphatic',
] as const satisfies readonly (keyof PhysicalExaminationData)[]

/** Fields shown and saved from the encounter modal physical exam panel. */
export const PHYSICAL_EXAM_FORM_KEYS = [
  ...PHYSICAL_EXAM_SYSTEM_KEYS,
  'remarks',
] as const satisfies readonly (keyof PhysicalExaminationData)[]

export type PhysicalExamFieldKey =
  | (typeof PHYSICAL_EXAM_SYSTEM_KEYS)[number]
  | 'remarks'

export const PHYSICAL_EXAM_FIELD_LABEL_KEYS: Record<PhysicalExamFieldKey, string> = {
  general_appearance: 'encounter_modal.pe_general_appearance',
  eyes_ears_nose_throat: 'encounter_modal.pe_heent',
  cardiovascular: 'encounter_modal.pe_cardiovascular',
  pulmonary: 'encounter_modal.pe_pulmonary',
  abdomen: 'encounter_modal.pe_abdomen',
  musculoskeletal: 'encounter_modal.pe_musculoskeletal',
  neurologic: 'encounter_modal.pe_neurologic',
  psychiatric: 'encounter_modal.pe_psychiatric',
  skin: 'encounter_modal.pe_skin',
  lymphatic: 'encounter_modal.pe_lymphatic',
  remarks: 'encounter_modal.pe_remarks',
}

const EDITABLE_STATUSES: EncounterStatus[] = [
  'appointment_initiated',
  'provider_assigned',
  'vitals_assessed',
  'in_consultation',
]

const EDITOR_ROLES = new Set(['nurse', 'staff'])

export function canEditPhysicalExamination(
  status: string | null | undefined,
  role: string | null | undefined
): boolean {
  if (!status || !role || !EDITOR_ROLES.has(role)) return false
  return EDITABLE_STATUSES.includes(status as EncounterStatus)
}

export function isPhysicalExaminationLocked(status: string | null | undefined): boolean {
  if (!status) return true
  return !EDITABLE_STATUSES.includes(status as EncounterStatus)
}

export function normalizePhysicalExamination(raw: unknown): PhysicalExaminationData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const src = raw as Record<string, unknown>
  const out: PhysicalExaminationData = {}
  const keys = PHYSICAL_EXAM_FORM_KEYS
  for (const key of keys) {
    const v = src[key]
    if (v == null) continue
    const s = String(v).trim()
    if (s) out[key] = s
  }
  return out
}

export function physicalExaminationFromLegacyFindings(
  findings: string | null | undefined
): PhysicalExaminationData {
  const text = findings?.trim()
  if (!text) return {}
  return { remarks: text }
}

export function mergePhysicalExamination(
  stored: unknown,
  legacyFindings?: string | null
): PhysicalExaminationData {
  const normalized = normalizePhysicalExamination(stored)
  if (Object.keys(normalized).length > 0) return normalized
  return physicalExaminationFromLegacyFindings(legacyFindings)
}

export function formatPhysicalExaminationForContext(data: PhysicalExaminationData | null | undefined): string | null {
  if (!data) return null
  const lines: string[] = []
  for (const key of PHYSICAL_EXAM_SYSTEM_KEYS) {
    const v = data[key]
    if (v) lines.push(`${key.replace(/_/g, ' ')}: ${v}`)
  }
  if (data.remarks) lines.push(`Remarks: ${data.remarks}`)
  return lines.length ? lines.join('\n') : null
}

export const PHYSICAL_EXAM_DATA_KEYS = PHYSICAL_EXAM_FORM_KEYS

function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null
  const trimmed = value.trim()
  return trimmed || null
}

export function physicalExaminationRowToData(row: Record<string, unknown> | null): PhysicalExaminationData {
  if (!row) return {}
  const out: PhysicalExaminationData = {}
  for (const key of PHYSICAL_EXAM_DATA_KEYS) {
    const v = row[key]
    if (v == null) continue
    const s = String(v).trim()
    if (s) out[key] = s
  }
  return out
}

export function physicalExaminationDataToRow(data: PhysicalExaminationData): Record<string, string | null> {
  const row: Record<string, string | null> = {}
  for (const key of PHYSICAL_EXAM_DATA_KEYS) {
    row[key] = emptyToNull(data[key] ?? null)
  }
  return row
}

export function physicalExamAuditFromRow(row: Record<string, unknown> | null): PhysicalExamAuditSummary {
  if (!row?.updated_at) return null
  return {
    editor_name: (row.editor_name as string | null) ?? null,
    editor_role: (row.editor_role as string | null) ?? null,
    updated_at: String(row.updated_at),
    recorded_at: row.created_at ? String(row.created_at) : null,
  }
}
