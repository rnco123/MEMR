jest.mock('@/lib/api-error-handler', () => ({
  ValidationError: class ValidationError extends Error {},
}))
jest.mock('@/lib/soap/load-soap-chart', () => ({ loadSoapChart: jest.fn() }))

import { formatIntakeListValue, tidyFreeText, ageFromDateOfBirth, soapSexOf } from '@/lib/soap/soap-sections'
import { AI_SYSTEM, renderSoapFromChart } from '@/lib/soap/generate-soap'
import type { SoapChart } from '@/lib/soap/soap-sections'

describe('intake text helpers', () => {
  it('normalizes JSON-stringified intake lists instead of printing brackets', () => {
    expect(formatIntakeListValue('["Rest"]')).toBe('Rest')
    expect(formatIntakeListValue('["no"]')).toBe('No')
    expect(formatIntakeListValue(['a', 'b'])).toBe('a, b')
  })

  it('tidies patient-typed language without rephrasing the facts', () => {
    expect(tidyFreeText('  head   pain real bad. ')).toBe('head pain real bad')
    expect(tidyFreeText('REST AND DARK ROOMS')).toBe('rest and dark rooms')
    expect(tidyFreeText('SOB when climbing stairs')).toBe('SOB when climbing stairs')
  })

  it('derives age and sex', () => {
    const now = new Date(2026, 11, 25, 9)
    expect(ageFromDateOfBirth('1986-12-24', now)).toBe(40)
    expect(ageFromDateOfBirth('1986-12-25', now)).toBe(40) // birthday, before noon
    expect(ageFromDateOfBirth('1986-12-26', now)).toBe(39)
    expect(ageFromDateOfBirth('not-a-date')).toBeNull()
    expect(soapSexOf('Female')).toBe('female')
    expect(soapSexOf('other')).toBeNull()
  })
})

describe('renderSoapFromChart', () => {
  it('renders the three deterministic parts and collects chart warnings', () => {
    const chart: SoapChart = {
      visitType: 'general',
      patient: { age: 40, sex: 'female' },
      pregnancy: { pregnant: false, weeks: null, lmp: null },
      intake: { chief_complaint: 'Headache', symptoms_description: 'throbbing pain', severity: 7 },
      vitals: { heart_rate: 88 },
      rosExam: null,
      labs: null,
      collectedBy: null,
      provider: null,
    }
    const out = renderSoapFromChart(chart)
    expect(out.subjective).toContain('CC: Headache')
    expect(out.subjective).toContain('severity 7/10')
    expect(out.objective).toContain('HR 88 bpm')
    expect(out.signature).toContain('Provider: [MISSING], signature pending')
    expect(out.chartWarnings).toContain('Provider signature missing')
  })

  it('tells the model to write only Assessment and Plan, never N, never fill missing', () => {
    expect(AI_SYSTEM).toContain('Write only the ASSESSMENT and the PLAN')
    expect(AI_SYSTEM).toContain('Never output the single letter "N"')
    expect(AI_SYSTEM).toContain('Never fill a missing field')
    expect(AI_SYSTEM).toContain('Immigration medical exam (USCIS I-693)')
  })
})
