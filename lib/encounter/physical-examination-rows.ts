import type { ExamData, RosData } from '@/lib/encounter/physical-examination'

export type FindingOption = {
  /** Stable identifier used to persist the selection (the finding label itself). */
  label: string
}

/** Split a comma-separated findings hint into individual clickable options. */
export function toFindingOptions(notes: string): FindingOption[] {
  return notes
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
    .map(label => ({ label }))
}

export type RosRowDef = {
  /** Shown only for this sex (GYN for female, Male GU for male). */
  sex?: 'female' | 'male'
  key: keyof Pick<
    RosData,
    | 'cons'
    | 'skin'
    | 'eyes'
    | 'ears'
    | 'nose'
    | 'throat'
    | 'cv'
    | 'resp'
    | 'gi'
    | 'gu'
    | 'gyn'
    | 'male'
    | 'ms'
    | 'neu'
    | 'psych'
    | 'hemat_lymph'
  >
  label: string
  notes: string
  findings: FindingOption[]
  extras?: Array<{ key: keyof RosData; placeholder: string }>
}

export type ExamRowDef = {
  key: keyof Pick<
    ExamData,
    | 'general'
    | 'skin'
    | 'head'
    | 'eyes'
    | 'ears'
    | 'nose'
    | 'throat'
    | 'neck'
    | 'cv'
    | 'respir'
    | 'abdomen'
    | 'gu'
    | 'rectal'
    | 'ms'
    | 'neuro'
    | 'psych'
  >
  label: string
  notes: string
  findings: FindingOption[]
  extras?: Array<{ key: keyof ExamData; placeholder: string }>
  /** Sensitive exam: a chaperone name is required when normal or abnormal. */
  chaperoneKey?: 'gu_chaperone' | 'rectal_chaperone'
}

type RosRowSeed = Omit<RosRowDef, 'findings'>
type ExamRowSeed = Omit<ExamRowDef, 'findings'>

const withRosFindings = (row: RosRowSeed): RosRowDef => ({ ...row, findings: toFindingOptions(row.notes) })
const withExamFindings = (row: ExamRowSeed): ExamRowDef => ({ ...row, findings: toFindingOptions(row.notes) })

const ROS_ROW_SEEDS: RosRowSeed[] = [
  { key: 'cons', label: 'Constitutional:', notes: 'Fever, Chills, Weight loss, Fatigue, Muscle aches, Poor appetite/sleep' },
  { key: 'skin', label: 'Skin:', notes: 'Rash, Lesions, Pallor, Hair loss, Jaundice, Itching' },
  { key: 'eyes', label: 'Eyes:', notes: 'Vision changes, Redness, Itchiness, Discharge' },
  { key: 'ears', label: 'Ears:', notes: 'Hearing loss, Ear pain, Discharge, Pressure' },
  { key: 'nose', label: 'Nose:', notes: 'Congestion, Epistaxis, Sinus pressure, Postnasal drip' },
  { key: 'throat', label: 'Throat:', notes: 'Sore throat, Redness, Difficulty speaking/swallowing' },
  { key: 'cv', label: 'Cardiovascular:', notes: "Chest pain, Palpitations, Orthopnea, Edema LE's" },
  { key: 'resp', label: 'Respiratory:', notes: 'Cough, Shortness of breath, Wheezing, Hemoptysis, DOE, Sputum' },
  { key: 'gi', label: 'GI:', notes: 'Nausea, Vomiting, Abdominal pain, Diarrhea, Constipation, Hemorrhoids' },
  { key: 'gu', label: 'GU:', notes: 'Dysuria, Hematuria, Frequency, Urgency, Hesitancy, Nocturia' },
  {
    key: 'gyn',
    label: 'GYN:',
    sex: 'female',
    notes: 'Vaginal bleeding, Discharge, Dyspareunia, Irregular menses, Missed menses, Pregnant',
    extras: [{ key: 'gyn_lmp', placeholder: 'LMP date' }],
  },
  { key: 'male', label: 'Male GU:', sex: 'male', notes: 'Testicular pain, Penile discharge, Erectile dysfunction' },
  { key: 'hemat_lymph', label: 'Heme/Lymph:', notes: 'Easy bruising, Swollen glands, Anemia, Heat/Cold intolerance' },
  { key: 'ms', label: 'Musculoskeletal:', notes: 'Joint pain, Swelling, Stiffness, Muscle pain' },
  {
    key: 'neu',
    label: 'Neuro:',
    notes: 'Headache, Numbness, Weakness, Dizziness, Difficulty walking',
    extras: [
      { key: 'neu_numbness', placeholder: 'Numbness' },
      { key: 'neu_tingling', placeholder: 'Tingling' },
    ],
  },
  { key: 'psych', label: 'Psych:', notes: 'Depression, Anxiety' },
]

export const ROS_ROWS: RosRowDef[] = ROS_ROW_SEEDS.map(withRosFindings)

const EXAM_ROW_SEEDS: ExamRowSeed[] = [
  { key: 'general', label: 'General:', notes: 'Lethargic, Cachectic, Obese, Uncomfortable, Pallor, Acute Distress, Appears Stated Age' },
  { key: 'skin', label: 'Skin:', notes: 'Warm, Dry, skin tone, Rash, Bruises, Lesions, Nails' },
  { key: 'head', label: 'Head:', notes: 'Normocephalic, Atraumatic' },
  { key: 'eyes', label: 'Eyes:', notes: 'PERRLA, EOMI, Conjunctiva, Sclera, Fundi, Redness, Discharge' },
  { key: 'ears', label: 'Ears:', notes: 'TM / Light reflex, Ext Auditory canals, Cerumen, TM red-bulging' },
  { key: 'nose', label: 'Nose:', notes: 'Mucosa w/o edema, septum at midline, sinus, Tenderness, Runny, Congestive, Bleeding' },
  { key: 'throat', label: 'Throat:', notes: 'Tonsil swelling/Erythema/Exudates, Oral lesion, Dentition/Gums, Pharynx swelling/Redness' },
  { key: 'neck', label: 'Neck:', notes: 'Supple, pain, Thyromegaly, Carotid Bruit' },
  { key: 'cv', label: 'Cardiovascular:', notes: 'Regular Rate and Rhythm, S1, S2, Murmurs, Rubs, Gallops, Clicks, JVD, Peripheral Pulses' },
  { key: 'respir', label: 'Respiratory:', notes: 'Rales, Rhonchi, Wheezing, Chest wall tenderness' },
  { key: 'abdomen', label: 'Abdomen:', notes: 'Soft, Tenderness, Normoactive Bowel Sound, HSM, Rebound, Guarding, Masses' },
  {
    key: 'gu',
    label: 'GU:',
    notes: 'External genitalia Lesions, cervical lesions, Phallus, Urethral discharge, Masses',
    chaperoneKey: 'gu_chaperone',
  },
  { key: 'rectal', label: 'Rectal:', notes: 'Tone, Masses, Hemorrhoids, prostate Size', chaperoneKey: 'rectal_chaperone' },
  {
    key: 'ms',
    label: 'Musculoskeletal:',
    notes: 'ROM, Tenderness, Swelling, distal pulses, Homans, SLR test',
    extras: [{ key: 'ms_sites', placeholder: 'Exam sites' }],
  },
  { key: 'neuro', label: 'Neuro:', notes: 'Alert/Oriented x3, Cranial Nerves 2-12, Motor, Tone, Sensory, Reflex, Gait' },
  { key: 'psych', label: 'Psych:', notes: 'Affect, Mood, Judgment, Insight' },
]

export const EXAM_ROWS: ExamRowDef[] = EXAM_ROW_SEEDS.map(withExamFindings)

/** ROS rows for one patient: GYN only for female, Male GU only for male; both when sex is unknown. */
export function rosRowsForSex(sex: string | null | undefined): RosRowDef[] {
  const s = (sex ?? '').trim().toLowerCase()
  if (s !== 'female' && s !== 'male') return ROS_ROWS
  return ROS_ROWS.filter((row) => !row.sex || row.sex === s)
}
