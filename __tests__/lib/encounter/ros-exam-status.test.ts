import {
  examStatusOf,
  formatRosExamForContext,
  rosRowStatus,
  rosStatusOf,
} from '@/lib/encounter/physical-examination'
import { rosRowsForSex } from '@/lib/encounter/physical-examination-rows'

describe('ROS / exam status words', () => {
  it('reads legacy letters as the spec words', () => {
    expect(rosStatusOf('N')).toBe('denies')
    expect(rosStatusOf('A')).toBe('positive')
    expect(rosStatusOf('NA')).toBe('not_asked')
    expect(examStatusOf('N')).toBe('normal')
    expect(examStatusOf('A')).toBe('abnormal')
    expect(examStatusOf('NA')).toBe('not_performed')
    expect(examStatusOf('deferred')).toBe('deferred')
    expect(rosStatusOf(null)).toBeNull()
    expect(examStatusOf('bogus')).toBeNull()
  })

  it('reads the legacy combined CV/Resp row for cv and resp', () => {
    const data = { ros: { cv_resp: 'N' as const } }
    expect(rosRowStatus(data, 'cv')).toBe('denies')
    expect(rosRowStatus(data, 'resp')).toBe('denies')
    expect(rosRowStatus({ ros: { cv: 'positive', cv_resp: 'N' } }, 'cv')).toBe('positive')
  })

  it('formats context with words and corrected labels, never N', () => {
    const text = formatRosExamForContext({
      ros: { cons: 'N', hemat_lymph: 'A' },
      ros_findings: { hemat_lymph: ['Bruising'] },
      exam: { respir: 'N', gu: 'normal', gu_chaperone: 'J. Doe' },
    })!
    expect(text).toContain('Constitutional (ROS): Denies')
    expect(text).toContain('Heme/Lymph (ROS): Positive — Bruising')
    expect(text).toContain('Respiratory (Exam): Normal')
    expect(text).toContain('GU (Exam): Normal, chaperone: J. Doe')
    expect(text).not.toContain('Respiratoy')
    expect(text).not.toMatch(/: N($|\n)/)
  })

  it('shows GYN for female, Male GU for male, both when unknown', () => {
    expect(rosRowsForSex('female').map((r) => r.key)).toContain('gyn')
    expect(rosRowsForSex('female').map((r) => r.key)).not.toContain('male')
    expect(rosRowsForSex('Male').map((r) => r.key)).toContain('male')
    expect(rosRowsForSex('Male').map((r) => r.key)).not.toContain('gyn')
    expect(rosRowsForSex(null).map((r) => r.key)).toEqual(expect.arrayContaining(['gyn', 'male']))
  })
})
