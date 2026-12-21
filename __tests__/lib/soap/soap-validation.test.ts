import type { RosExamData } from '@/lib/encounter/physical-examination'
import { buildObjectiveSection, buildSubjectiveSection, type SoapChart } from '@/lib/soap/soap-sections'
import { bmiFromVitals, hasStandaloneN, validateSoapNote, vitalsOutOfRange } from '@/lib/soap/soap-validation'

const ros: RosExamData['ros'] = {
  cons: 'denies', skin: 'denies', eyes: 'denies', ears: 'denies', nose: 'denies', throat: 'denies',
  cv: 'denies', resp: 'denies', gi: 'denies', gu: 'denies', gyn: 'denies', male: 'denies',
  hemat_lymph: 'denies', ms: 'denies', neu: 'denies', psych: 'denies',
}
const exam: RosExamData['exam'] = {
  general: 'normal', skin: 'normal', head: 'normal', eyes: 'normal', ears: 'normal', nose: 'normal',
  throat: 'normal', neck: 'normal', cv: 'normal', respir: 'normal', abdomen: 'normal',
  gu: 'not_performed', rectal: 'not_performed', ms: 'normal', neuro: 'normal', psych: 'normal',
}

function completeMaleI693(): SoapChart {
  return {
    visitType: 'i693',
    patient: { age: 30, sex: 'male' },
    pregnancy: { pregnant: null, weeks: null, lmp: null },
    intake: {
      chief_complaint: 'Immigration exam', medical_conditions: 'None', surgeries: '["no"]',
      current_medications: 'None', allergies: '["no"]', tobacco_use: false, alcohol_use: false, drug_use: false, occupation: 3,
    },
    vitals: { bp_systolic: 120, bp_diastolic: 80, heart_rate: 70, respiratory_rate: 16, temperature: 98.2, spo2: 99, height: 70, weight: 170, bmi: 24.4 },
    rosExam: { ros, exam },
    labs: { igra: 'negative', syphilis: 'negative', gonorrhea: 'negative', chest_xray: 'not_indicated' },
    collectedBy: 'Nurse A',
    provider: 'Dr. B',
  }
}

function noteFor(chart: SoapChart) {
  return {
    subjective: buildSubjectiveSection(chart).text,
    objective: buildObjectiveSection(chart).text,
    assessment: '1. Immigration medical exam (USCIS I-693)',
    plan: '1. I-693 complete.',
  }
}

describe('validateSoapNote', () => {
  it('passes a complete male I-693 with no warnings once signed', () => {
    const chart = completeMaleI693()
    const result = validateSoapNote({ chart, note: noteFor(chart), providerSigned: true })
    expect(result.blocks).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('blocks ENC-1966-957 as entered: missing GU exam, weeks, chest X-ray, signature', () => {
    const chart = completeMaleI693()
    chart.patient = { age: 22, sex: 'female' }
    chart.pregnancy = { pregnant: true, weeks: null, lmp: null }
    chart.rosExam = { ros, exam: { ...exam, gu: null } }
    chart.labs = { igra: 'pending', syphilis: 'pending', gonorrhea: 'pending', chest_xray: null }
    chart.provider = null
    const result = validateSoapNote({ chart, note: noteFor(chart), providerSigned: false })
    const codes = result.blocks.map((b) => b.code)
    expect(codes).toEqual(expect.arrayContaining(['exam_missing', 'pregnancy_weeks', 'chest_xray_choice', 'not_signed']))
  })

  it('blocks a sensitive exam marked normal without a chaperone', () => {
    const chart = completeMaleI693()
    chart.rosExam = { ros, exam: { ...exam, gu: 'normal' } }
    const result = validateSoapNote({ chart, note: noteFor(chart), providerSigned: true })
    expect(result.blocks.map((b) => b.code)).toContain('chaperone')
  })

  it('blocks a standalone N and a ROS line under Objective', () => {
    const chart = completeMaleI693()
    const note = noteFor(chart)
    note.objective = `${note.objective}\nConstitutional: N`
    const result = validateSoapNote({ chart, note, providerSigned: true })
    expect(result.blocks.map((b) => b.code)).toEqual(expect.arrayContaining(['standalone_n', 'ros_in_objective']))
  })

  it('blocks GYN printed for a male patient and empty CC', () => {
    const chart = completeMaleI693()
    const note = noteFor(chart)
    note.subjective = note.subjective.replace('CC: Immigration medical exam (USCIS I-693)', 'CC: [MISSING]') + '\nGYN: Denies'
    const result = validateSoapNote({ chart, note, providerSigned: true })
    expect(result.blocks.map((b) => b.code)).toEqual(expect.arrayContaining(['cc_empty', 'sex_rows']))
  })

  it('warns on implausible vitals, BMI mismatch, severity on an I-693 and empty medications', () => {
    const chart = completeMaleI693()
    chart.vitals = { ...chart.vitals, heart_rate: 230, bmi: 30 }
    chart.intake = { ...chart.intake, severity: 4, current_medications: '' }
    const result = validateSoapNote({ chart, note: noteFor(chart), providerSigned: true })
    expect(result.blocks).toEqual([])
    expect(result.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(['vitals_range', 'bmi_mismatch', 'severity_on_screening', 'medications_empty'])
    )
  })
})

describe('helpers', () => {
  it('hasStandaloneN ignores words and N/A', () => {
    expect(hasStandaloneN('Skin: N')).toBe(true)
    expect(hasStandaloneN('| N |')).toBe(true)
    expect(hasStandaloneN('Neck: Normal\nNKDA\nN/A')).toBe(false)
  })

  it('computes BMI from inches and pounds', () => {
    expect(bmiFromVitals({ height: 64, weight: 195.7 })!).toBeCloseTo(33.6, 1)
    expect(bmiFromVitals({ height: 0, weight: 100 })).toBeNull()
  })

  it('flags out-of-range vitals only', () => {
    expect(vitalsOutOfRange({ heart_rate: 80, temperature: 98.6 })).toEqual([])
    expect(vitalsOutOfRange({ temperature: 85 })).toHaveLength(1)
  })
})
