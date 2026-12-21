import type { RosExamData } from '@/lib/encounter/physical-examination'
import {
  buildObjectiveSection,
  buildSignatureLine,
  buildSubjectiveSection,
  rosRowsForChart,
  type SoapChart,
} from '@/lib/soap/soap-sections'
import { MISSING } from '@/lib/soap/soap-phrases'

/** ENC-1966-957 from the spec: 22-year-old pregnant female, I-693, weeks unknown. */
function allDenies(): RosExamData['ros'] {
  return {
    cons: 'denies', skin: 'denies', eyes: 'denies', ears: 'denies', nose: 'denies', throat: 'denies',
    cv: 'denies', resp: 'denies', gi: 'denies', gu: 'denies', gyn: 'denies', male: 'denies',
    hemat_lymph: 'denies', ms: 'denies', neu: 'denies', psych: 'denies',
  }
}

function allNormalExam(): RosExamData['exam'] {
  return {
    general: 'normal', skin: 'normal', head: 'normal', eyes: 'normal', ears: 'normal', nose: 'normal',
    throat: 'normal', neck: 'normal', cv: 'normal', respir: 'normal', abdomen: 'normal',
    gu: null, rectal: 'not_performed', ms: 'normal', neuro: 'normal', psych: 'normal',
  }
}

function enc1966(): SoapChart {
  return {
    visitType: 'i693',
    patient: { age: 22, sex: 'female' },
    pregnancy: { pregnant: true, weeks: null, lmp: null },
    intake: {
      chief_complaint: 'Lab test',
      severity: 1,
      medical_conditions: 'None',
      surgeries: '["no"]',
      current_medications: '',
      allergies: '["no"]',
      tobacco_use: false,
      alcohol_use: false,
      drug_use: false,
      occupation: null,
      fh_hypertension: true,
    },
    vitals: { bp_systolic: 120, bp_diastolic: 80, heart_rate: 92, respiratory_rate: 18, temperature: 97, temperature_unit: 'F', spo2: 98, height: 64, weight: 195.7, bmi: 33.6 },
    rosExam: { ros: allDenies(), exam: allNormalExam() },
    labs: { igra: 'pending', syphilis: 'pending', gonorrhea: 'pending', chest_xray: null },
    collectedBy: 'Yoanca (Nurse)',
    provider: null,
  }
}

describe('buildSubjectiveSection (template)', () => {
  it('renders ENC-1966-957 as the spec expects', () => {
    const { text, warnings } = buildSubjectiveSection(enc1966())
    expect(text).toContain('CC: Immigration medical exam (USCIS I-693)')
    expect(text).toContain('HPI: 22-year-old female presents for USCIS I-693 immigration medical exam. Currently pregnant, [MISSING] weeks. No acute complaints.')
    expect(text).toContain('Constitutional: Denies fever, chills, weight loss, fatigue')
    expect(text).toContain('Cardiovascular: Denies chest pain, palpitations')
    expect(text).toContain('Respiratory: Denies cough, shortness of breath')
    expect(text).toContain('GYN: Pregnant, [MISSING] weeks. Denies vaginal bleeding, discharge')
    expect(text).not.toContain('Male GU:')
    expect(text).toContain('Heme/Lymph: Denies easy bruising, swollen glands')
    expect(text).toContain('PMH: None')
    expect(text).toContain('PSH: None')
    expect(text).toContain('Medications: [MISSING]')
    expect(text).toContain('Allergies: NKDA')
    expect(text).toContain('Social: Denies tobacco, alcohol, recreational drugs')
    expect(text).toContain('Occupation: [MISSING]')
    expect(text).toContain('Family history: Hypertension')
    // I-693: no severity score anywhere
    expect(text).not.toMatch(/\/10/)
    expect(warnings).toEqual(expect.arrayContaining(['Pregnancy weeks / LMP missing', 'Medications missing', 'Occupation missing']))
  })

  it('never prints a standalone N and reads legacy letters as words', () => {
    const chart = enc1966()
    chart.rosExam = { ros: { ...allDenies(), skin: 'N', eyes: 'A', ears: 'NA' }, ros_findings: { eyes: ['Redness'] } }
    const { text } = buildSubjectiveSection(chart)
    expect(text).toContain('Skin: Denies rash, lesions')
    expect(text).toContain('Eyes: Positive: Redness')
    expect(text).toContain('Ears: Not asked')
    expect(text).not.toMatch(/(^|[\s:])N($|[\s,.;])/m)
  })

  it('falls back to the legacy combined CV/Resp row for both new rows', () => {
    const chart = enc1966()
    chart.rosExam = { ros: { ...allDenies(), cv: null, resp: null, cv_resp: 'A' }, ros_findings: { cv_resp: ['Cough'] } }
    const { text } = buildSubjectiveSection(chart)
    expect(text).toContain('Cardiovascular: Positive: Cough')
    expect(text).toContain('Respiratory: Positive: Cough')
  })

  it('prints a positive ROS detail and a severity score on a symptom visit', () => {
    const chart = enc1966()
    chart.visitType = 'general'
    chart.pregnancy = { pregnant: false, weeks: null, lmp: null }
    chart.intake = { ...chart.intake, chief_complaint: 'Sore throat', symptoms_description: 'cough x 2 weeks', severity: 6 }
    chart.rosExam = { ros: { ...allDenies(), resp: 'positive' }, ros_findings: { resp: ['cough x 2 weeks'] } }
    const { text } = buildSubjectiveSection(chart)
    expect(text).toContain('CC: Sore throat')
    expect(text).toContain('severity 6/10')
    expect(text).toContain('Respiratory: Positive: cough x 2 weeks')
    expect(text).not.toContain('Pregnan')
  })

  it('shows Male GU and hides GYN for a male patient', () => {
    const chart = enc1966()
    chart.patient.sex = 'male'
    chart.pregnancy = { pregnant: null, weeks: null, lmp: null }
    const { text } = buildSubjectiveSection(chart)
    expect(text).toContain('Male GU: Denies testicular pain, discharge')
    expect(text).not.toContain('GYN:')
    expect(rosRowsForChart('male').some((r) => r.key === 'gyn')).toBe(false)
  })

  it('flags an undocumented ROS row as [MISSING] instead of inventing Denies', () => {
    const chart = enc1966()
    chart.rosExam = { ros: { ...allDenies(), psych: null } }
    const { text, warnings } = buildSubjectiveSection(chart)
    expect(text).toContain(`Psych: ${MISSING}`)
    expect(warnings).toContain('ROS Psych not documented')
  })
})

describe('buildObjectiveSection (template)', () => {
  it('renders vitals with units, standard normal phrases and the I-693 lab panel', () => {
    const { text, warnings } = buildObjectiveSection(enc1966())
    expect(text).toContain('Vitals: BP 120/80 mmHg | HR 92 bpm | RR 18/min | Temp 97 F | SpO2 98% | Height 64 in | Weight 195.7 lb | BMI 33.6')
    expect(text).toContain('General: Well-appearing, no acute distress')
    expect(text).toContain('Head: Normocephalic, atraumatic')
    expect(text).toContain('Neck: Supple, no lymphadenopathy')
    expect(text).toContain('Cardiovascular: Regular rate and rhythm, no murmurs')
    expect(text).toContain('Respiratory: Lungs clear bilaterally')
    expect(text).toContain('Abdomen: Gravid, soft, non-tender')
    expect(text).toContain('Skin: Normal')
    expect(text).toContain('GU: [MISSING]')
    expect(text).toContain('Rectal: Not performed')
    expect(text).toContain('IGRA: Pending')
    expect(text).toContain('Chest X-ray: [MISSING]')
    expect(text).not.toContain('Denies')
    expect(warnings).toEqual(
      expect.arrayContaining([
        'GU exam not documented (select Not performed, or Normal/Abnormal with chaperone)',
        'Chest X-ray choice missing (deferred or shielded)',
      ])
    )
  })

  it('prints an abnormal finding word for word and the chaperone on a sensitive exam', () => {
    const chart = enc1966()
    chart.rosExam = {
      exam: { ...allNormalExam(), skin: 'abnormal', gu: 'normal', gu_chaperone: 'M. Lopez RN' },
      exam_findings: { skin: ['2 cm healed scar left forearm'] },
    }
    const { text } = buildObjectiveSection(chart)
    expect(text).toContain('Skin: 2 cm healed scar left forearm')
    expect(text).toContain('GU: Normal, chaperone: M. Lopez RN')
  })

  it('marks a missing vital as [MISSING] and omits the lab panel on a general visit', () => {
    const chart = enc1966()
    chart.visitType = 'general'
    chart.labs = null
    chart.vitals = { heart_rate: 88 }
    const { text, warnings } = buildObjectiveSection(chart)
    expect(text).toContain('HR 88 bpm')
    expect(text).toContain('BP [MISSING] mmHg')
    expect(text).not.toContain('Labs/Imaging')
    expect(warnings).toContain('BP missing')
  })
})

describe('buildSignatureLine', () => {
  it('names the collector and leaves the provider pending', () => {
    const { text, warnings } = buildSignatureLine(enc1966())
    expect(text).toBe('Collected by: Yoanca (Nurse)    Provider: [MISSING], signature pending')
    expect(warnings).toContain('Provider signature missing')
  })
})
