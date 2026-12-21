import { prefillFromPatient, normalizeI693FormAddress, DEFAULT_US_APPLICANT_COUNTRY, withoutPart10Boxes } from '@/lib/i693/ai-fill'
import { mergeAcceptedI693AiDraft } from '@/lib/i693/supporting-documents/merge-draft'
import { EMPTY_I693_FORM, mergeI693Form } from '@/lib/i693/types'
import type { I693FormData } from '@/lib/i693/types'

describe('prefillFromPatient', () => {
  it('fills applicant name from patient record', () => {
    const form = prefillFromPatient(
      {
        first_name: 'Carlos',
        last_name: 'Ramirez',
        date_of_birth: '1990-05-15',
        gender: 'male',
        phone: '+15551234567',
        email: 'carlos@example.com',
      },
      null
    )
    expect(form.applicant.given_name).toBe('Carlos')
    expect(form.applicant.family_name).toBe('Ramirez')
    expect(form.applicant.date_of_birth).toBe('1990-05-15')
    expect(form.applicant.sex).toBe('male')
    // US numbers go on the form without the +1 country code.
    expect(form.applicant_contact.day_phone).toBe('5551234567')
    expect(form.applicant_contact.email).toBe('carlos@example.com')
  })

  it('keeps a non-US phone number with its country code', () => {
    const form = prefillFromPatient({ first_name: 'Ana', last_name: 'Silva', phone: '+447911123456' }, null)
    expect(form.applicant_contact.day_phone).toBe('+447911123456')
  })

  it('defaults country to USA for US state and zip', () => {
    const form = prefillFromPatient(
      {
        first_name: 'Carlos',
        last_name: 'Raheel',
        state: 'TX',
        zip_code: '77054',
        street_address: '1302 Binz St',
      },
      null
    )
    expect(form.applicant.state).toBe('TX')
    expect(form.applicant.zip).toBe('77054')
    expect(form.applicant.country).toBe(DEFAULT_US_APPLICANT_COUNTRY)
  })
})

describe('normalizeI693FormAddress', () => {
  it('always fills USA for physical address country', () => {
    const form = normalizeI693FormAddress(
      mergeI693Form({
        applicant: {
          ...EMPTY_I693_FORM.applicant,
          street: '1302 Binz St',
          state: 'TX',
          zip: '77054',
          country: '',
        },
      })
    )
    expect(form.applicant.country).toBe(DEFAULT_US_APPLICANT_COUNTRY)
  })

  it('does not change country of birth', () => {
    const form = normalizeI693FormAddress(
      mergeI693Form({
        applicant: {
          ...EMPTY_I693_FORM.applicant,
          street: '1302 Binz St',
          state: 'TX',
          zip: '77054',
          country: '',
          country_of_birth: 'Mexico',
        },
      })
    )
    expect(form.applicant.country).toBe(DEFAULT_US_APPLICANT_COUNTRY)
    expect(form.applicant.country_of_birth).toBe('Mexico')
  })
})

describe('mergeAcceptedI693AiDraft after AI fill', () => {
  it('keeps prefilled applicant name when AI returns blank applicant fields', () => {
    const base = prefillFromPatient(
      { first_name: 'Carlos', last_name: 'Ramirez' },
      null,
      EMPTY_I693_FORM
    )
    const aiDraft = mergeI693Form({
      applicant: { ...EMPTY_I693_FORM.applicant, family_name: '', given_name: '', middle_name: '' },
      medical_history: { ...EMPTY_I693_FORM.medical_history, height: '70' },
    })
    const merged = mergeAcceptedI693AiDraft(base, aiDraft)
    expect(merged.applicant.given_name).toBe('Carlos')
    expect(merged.applicant.family_name).toBe('Ramirez')
    expect(merged.medical_history.height).toBe('70')
  })

  it('fills Part 5 identification when AI detects a passport number', () => {
    const base = mergeI693Form({})
    const aiDraft = mergeI693Form({
      applicant: {
        ...EMPTY_I693_FORM.applicant,
        passport_number: 'AB1234567',
      },
    })
    const merged = mergeAcceptedI693AiDraft(base, aiDraft)
    expect(merged.applicant.passport_number).toBe('AB1234567')
    expect(merged.applicant_contact.id_document_type).toBe('Passport')
    expect(merged.applicant_contact.id_document_number).toBe('AB1234567')
  })

  it('does not overwrite an existing Part 5 ID with passport', () => {
    const base = mergeI693Form({
      applicant_contact: {
        ...EMPTY_I693_FORM.applicant_contact,
        id_document_type: "Driver's License",
        id_document_number: 'TX-998877',
      },
    })
    const aiDraft = mergeI693Form({
      applicant: {
        ...EMPTY_I693_FORM.applicant,
        passport_number: 'AB1234567',
      },
    })
    const merged = mergeAcceptedI693AiDraft(base, aiDraft)
    expect(merged.applicant_contact.id_document_type).toBe("Driver's License")
    expect(merged.applicant_contact.id_document_number).toBe('TX-998877')
  })
})

describe('withoutPart10Boxes (AI run leaves the Part 10 boxes to the civil surgeon)', () => {
  it('blanks the result and remarks the AI returned so the form keeps its own', () => {
    const current = mergeI693Form({})
    const aiDraft: Partial<I693FormData> = {
      civil_surgeon: {
        ...current.civil_surgeon,
        surgeon_name: 'Dr. A',
        vaccinations_complete: true,
        vaccination_remarks: 'All done',
        summary_remarks: 'The patient presented for an immigration medical examination.',
      },
    }
    const merged = mergeAcceptedI693AiDraft(current, mergeI693Form(withoutPart10Boxes(aiDraft)))
    expect(merged.civil_surgeon.vaccinations_complete).toBeNull()
    expect(merged.civil_surgeon.vaccination_remarks).toBe('')
    expect(merged.civil_surgeon.summary_remarks).toBe('')
    expect(merged.civil_surgeon.surgeon_name).toBe('Dr. A')
  })

  it('does not let an AI "false" erase a result staff already chose', () => {
    const current = mergeI693Form({
      civil_surgeon: { ...EMPTY_I693_FORM.civil_surgeon, vaccinations_complete: true, vaccination_remarks: 'Series complete' },
    })
    const aiDraft: Partial<I693FormData> = {
      civil_surgeon: { ...current.civil_surgeon, vaccinations_complete: false, vaccination_remarks: 'Missing MMR' },
    }
    const merged = mergeAcceptedI693AiDraft(current, mergeI693Form(withoutPart10Boxes(aiDraft)))
    expect(merged.civil_surgeon.vaccinations_complete).toBe(true)
    expect(merged.civil_surgeon.vaccination_remarks).toBe('Series complete')
  })

  it('drops the legacy medical_examination copies too', () => {
    const draft = withoutPart10Boxes({
      medical_examination: {
        vaccinations_complete: true,
        vaccination_remarks: 'x',
        civil_surgeon_remarks: 'summary',
        date_signed: '2026-01-01',
      },
    } as Partial<I693FormData>)
    expect(draft.medical_examination).toEqual({ date_signed: '2026-01-01' })
  })
})
