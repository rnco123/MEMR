import type { SupabaseClient } from '@supabase/supabase-js'
import { config } from '@/lib/config'
import { ValidationError } from '@/lib/api-error-handler'
import { cleanSoapSection } from '@/lib/soap/clean-soap-section'
import { loadSoapChart } from '@/lib/soap/load-soap-chart'
import { I693_CHIEF_COMPLAINT, MISSING } from '@/lib/soap/soap-phrases'
import {
  buildObjectiveSection,
  buildSignatureLine,
  buildSubjectiveSection,
  type SoapChart,
} from '@/lib/soap/soap-sections'
import { validateSoapNote, type SoapCheck } from '@/lib/soap/soap-validation'

/**
 * In-app SOAP note generation following the AI SOAP Note Template (Oct 2026).
 *
 * Ground truth first: Subjective and Objective are rendered deterministically
 * from the chart (lib/soap/soap-sections) in the template's fixed order, with
 * full words and "[MISSING]" for anything the chart does not hold. The model
 * only drafts Assessment and Plan from that rendered note and must follow the
 * same conditional rules (I-693 diagnosis 1, pregnancy lines, contraindicated
 * live vaccines). It never sees a field it could "fill in".
 *
 * The code-side checks in lib/soap/soap-validation run on every generation and
 * again before signing; the model's own WARNINGS are a helper only.
 *
 * Degrades gracefully: with no OpenAI key (or an AI failure) the chart-derived
 * sections still save and the clinician writes Assessment/Plan by hand.
 */

const DEFAULT_SOAP_MODEL = 'gpt-4o'

export type GeneratedSoapNote = {
  subjective: string
  objective: string
  assessment: string
  plan: string
  /** 'full' = AI completed A/P; 'chart_only' = deterministic sections only. */
  mode: 'full' | 'chart_only'
  model: string | null
  /** Items the clinician must fix before signing. */
  blocks: SoapCheck[]
  /** Items shown in a banner; signing is still allowed. */
  warnings: SoapCheck[]
}

const s = (v: unknown) => (v == null ? '' : String(v).trim())

export const AI_SYSTEM = `You are a clinical documentation assistant for the Clinic MD EMR.
You convert structured encounter data into a SOAP note. You do not
diagnose, examine, or add clinical facts. You only organize and phrase
what the encounter data contains.

CORE RULE: Sort every item by its source.
- Patient reported it (CC, HPI, ROS, history) -> SUBJECTIVE
- Clinician observed, measured, or tested it (vitals, exam, labs,
  imaging) -> OBJECTIVE
- Clinician's diagnoses -> ASSESSMENT
- Clinician's orders and instructions -> PLAN
ROS is never placed in Objective. Exam findings are never placed in
Subjective.

The SUBJECTIVE and OBJECTIVE sections are already rendered by the EMR and
are final: do not rewrite them. Write only the ASSESSMENT and the PLAN.

VALUES:
- Never output the single letter "N". Use full words.
- Never fill a missing field. "${MISSING}" in the rendered note means the
  chart does not hold it; do not guess it and do not diagnose from it.
- Do not add diagnoses that the rendered note does not support (for
  example, never add obesity from a BMI alone); the provider adds those.

ASSESSMENT: a numbered diagnosis list, one per line ("1. ...").
PLAN: numbered items matched to the diagnoses, one per line ("1. ...").

CONDITIONAL RULES:
- Pregnant: add "Pregnancy, [weeks] weeks" to Assessment (use
  "${MISSING} weeks" when the weeks are missing) and "Continue prenatal
  care with OB" to Plan. If MMR or varicella is due, write
  "MMR and varicella contraindicated in pregnancy - not medically
  appropriate" in the Plan.
- Visit type I-693: Diagnosis 1 is "${I693_CHIEF_COMPLAINT}". List the
  I-693 labs in the Plan; results pending means "I-693 labs drawn;
  results pending. Complete I-693 when results return." Note any vaccine
  not given as "not medically appropriate" with the reason. Never print a
  pain or severity score.

OUTPUT: a JSON object only:
{
  "assessment": "numbered diagnoses, one per line",
  "plan": "numbered plan items, one per line",
  "warnings": ["each missing or inconsistent item you noticed, or none"]
}
Do not add commentary, advice, or text outside the JSON.`

async function completeAssessmentPlanWithOpenAI(args: {
  renderedNote: string
  visitType: SoapChart['visitType']
  pregnant: boolean
}): Promise<{ assessment: string; plan: string; aiWarnings: string[]; model: string }> {
  const key = (process.env.OPENAI_API_KEY || config.openai.apiKey || '').trim()
  if (!key) throw new Error('OPENAI_API_KEY is not configured')
  const model = (process.env.OPENAI_SOAP_MODEL || DEFAULT_SOAP_MODEL).trim()

  const context = [
    `VISIT TYPE: ${args.visitType === 'i693' ? 'I-693 immigration medical exam' : 'general visit'}`,
    `PREGNANT: ${args.pregnant ? 'yes' : 'no'}`,
    '',
    'RENDERED NOTE (Subjective and Objective are final):',
    args.renderedNote,
  ].join('\n')

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: AI_SYSTEM },
        { role: 'user', content: context },
      ],
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`OpenAI error ${res.status}: ${errText.slice(0, 300)}`)
  }

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const raw = data.choices?.[0]?.message?.content
  if (!raw) throw new Error('Empty OpenAI response')

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error('Invalid JSON from OpenAI')
  }

  const aiWarnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.map((w) => s(w)).filter((w) => w && !/^none$/i.test(w))
    : []

  return {
    assessment: cleanSoapSection(s(parsed.assessment), 'assessment'),
    plan: cleanSoapSection(s(parsed.plan), 'plan'),
    aiWarnings,
    model,
  }
}

/** Pure part of generation: template sections + validation; no I/O. */
export function renderSoapFromChart(chart: SoapChart): {
  subjective: string
  objective: string
  signature: string
  chartWarnings: string[]
} {
  const subjective = buildSubjectiveSection(chart)
  const objective = buildObjectiveSection(chart)
  const signature = buildSignatureLine(chart)
  return {
    subjective: subjective.text,
    objective: objective.text,
    signature: signature.text,
    chartWarnings: [...subjective.warnings, ...objective.warnings, ...signature.warnings],
  }
}

function chartHasAnyData(chart: SoapChart): boolean {
  return Boolean(chart.intake) || Boolean(chart.vitals) || Boolean(chart.rosExam && Object.keys(chart.rosExam).length)
}

/**
 * Generate and persist the SOAP note for an encounter. Loads the chart,
 * renders the template, asks AI for Assessment/Plan, validates, and inserts
 * the row into ai_soapnotes. Caller must have already authorized the user.
 */
export async function generateSoapNoteForEncounter(
  admin: SupabaseClient,
  encounterId: number,
  _opts?: { medicalStyle?: boolean }
): Promise<GeneratedSoapNote> {
  const loaded = await loadSoapChart(admin, encounterId)
  const { chart } = loaded
  if (!chartHasAnyData(chart)) {
    throw new ValidationError(
      'No intake, vitals, or physical examination data available for this encounter yet.'
    )
  }

  const rendered = renderSoapFromChart(chart)
  const pregnant = chart.patient.sex !== 'male' && chart.pregnancy.pregnant === true

  let note: GeneratedSoapNote = {
    subjective: rendered.subjective,
    objective: rendered.objective,
    assessment: '',
    plan: '',
    mode: 'chart_only',
    model: null,
    blocks: [],
    warnings: [],
  }

  let aiWarnings: string[] = []
  try {
    const ai = await completeAssessmentPlanWithOpenAI({
      renderedNote: `SUBJECTIVE\n${rendered.subjective}\n\nOBJECTIVE\n${rendered.objective}\n\n${rendered.signature}`,
      visitType: chart.visitType,
      pregnant,
    })
    aiWarnings = ai.aiWarnings
    note = { ...note, assessment: ai.assessment, plan: ai.plan, mode: 'full', model: ai.model }
  } catch (err) {
    // Chart-derived sections still save; the clinician writes A/P manually.
    console.error('[generate-soap] AI completion unavailable, saving chart-only note:', err)
  }

  const validation = validateSoapNote({
    chart,
    note: { subjective: note.subjective, objective: note.objective, assessment: note.assessment, plan: note.plan },
    providerSigned: loaded.providerSigned,
  })
  const seen = new Set(validation.warnings.map((w) => w.message))
  const extra: SoapCheck[] = []
  for (const message of [...rendered.chartWarnings, ...aiWarnings]) {
    if (seen.has(message)) continue
    seen.add(message)
    extra.push({ level: 'warn', code: 'chart', message })
  }
  note.blocks = validation.blocks
  note.warnings = [...validation.warnings, ...extra]

  const { error: insertErr } = await admin.from('ai_soapnotes').insert({
    encounter_id: encounterId,
    subjective_text: note.subjective || null,
    objective_text: note.objective || null,
    assessment_text: note.assessment || null,
    plan_text: note.plan || null,
  })
  if (insertErr) throw insertErr

  return note
}
