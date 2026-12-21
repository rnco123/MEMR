# AI SOAP Note Template

Implements the "AI SOAP Note Template — Clinic MD EMR" spec (Oct 22, 2026).
The note is built from the chart first; the model only drafts Assessment and Plan.

## How a note is produced

1. `lib/soap/load-soap-chart.ts` loads one `SoapChart` for the encounter: visit type
   (`general` or `i693`), patient age and sex, pregnancy, the intake row, vitals, the
   ROS / exam bundle, I-693 labs (from the linked I-693 submission), who collected
   vitals, and the encounter doctor as provider.
2. `lib/soap/soap-sections.ts` renders Subjective and Objective deterministically, in
   the fixed order below, with full words and `[MISSING]` for empty fields.
3. `lib/soap/generate-soap.ts` sends the rendered S/O to the model with `AI_SYSTEM`.
   The model returns Assessment, Plan and its own warnings. Without an OpenAI key, or
   on failure, the S/O still save (`mode: 'chart_only'`).
4. `lib/soap/soap-validation.ts` runs the code-side checks. Blocks and warnings come
   back to the UI (`components/EncounterSoapPanel.tsx` shows red "Fix before signing"
   and amber "Check before signing" banners).
5. `lib/soap/soap-sign-gate.ts` reruns the same checks when the doctor saves the SOAP
   (`PUT /api/encounters/[id]/doctor-soap`) and when the visit is completed
   (`POST /api/encounters/[id]/complete`). Any block answers HTTP 422 with
   `{ error, code: 'SOAP_BLOCKED', blocks }`.

## Fixed order

**Subjective**: Chief Complaint, HPI (severity only on non-I-693 visits; pregnancy
sentence when pregnant), ROS (one line per system), Past Medical History, Cancer
history, Past Surgical History, Medications, Allergies, Social History, Occupation,
Family History ("None reported" when no box is checked).

**Objective**: Vitals (one line, units, `[MISSING]` per missing vital), Physical Exam
(one line per system), "Labs/Imaging" on I-693 visits only.

**Signature line**: `Collected by: <nurse>    Provider: <doctor or [MISSING], signature pending>`.

ROS lines never appear under Objective and exam lines never under Subjective. This is
enforced (`ros_in_objective`, `exam_in_subjective`).

## Field map and allowed values

### ROS (`encounter_physical_examinations.ros_exam_data.ros`)

| Key | Printed label | Shown for |
|---|---|---|
| cons | Constitutional | all |
| skin, eyes, ears, nose, throat | same | all |
| cv | Cardiovascular | all |
| resp | Respiratory | all |
| gi, gu | GI, GU | all |
| gyn | GYN (with LMP) | female only |
| male | Male GU | male only |
| hemat_lymph | Heme/Lymph | all |
| ms | Musculoskeletal | all |
| neu | Neuro | all |
| psych | Psych | all |

Values: `denies` | `positive` | `not_asked`. Legacy rows hold `N` / `A` / `NA` and are
read as denies / positive / not asked (`rosStatusOf`). `cv_resp` on legacy rows feeds
both `cv` and `resp` when the new keys are absent.

`denies` prints the standard phrase from `lib/soap/soap-phrases.ts`
(for example "Denies fever, chills, weight change"). `positive` prints the findings
text. `not_asked` prints "Not asked".

### Physical exam (`ros_exam_data.exam`)

| Key | Printed label | Notes |
|---|---|---|
| general, skin, head, eyes, ears, nose, throat, neck | same | |
| cv | Cardiovascular | |
| respir | Respiratory | |
| abdomen | Abdomen | pregnant: "Gravid, soft, non-tender" |
| gu | GU | sensitive, `gu_chaperone` |
| rectal | Rectal | sensitive, `rectal_chaperone` |
| ms, neuro, psych | Musculoskeletal, Neuro, Psych | |

Values: `normal` | `abnormal` | `not_performed` | `deferred`. Legacy `N` / `A` / `NA`
read as normal / abnormal / not performed (`examStatusOf`). A normal row prints the
standard phrase; abnormal prints the findings; a performed sensitive exam prints
", chaperone: <name>" appended to the line.

The UI (`components/EncounterPhysicalExamPanel.tsx`) shows word buttons, "All Denies /
All Not asked" and "All Normal / All Not performed" bulk buttons, sex-filtered ROS rows,
and a chaperone box (amber while empty) on GU and rectal.

### Intake (`intake_form`)

New columns from migration 136: `pregnant` (boolean), `pregnancy_weeks` (0–45),
`lmp` (date). Shown in the intake form for non-male patients. Severity is hidden on
I-693 visits. On I-693 visits the chief complaint prints as
"Immigration medical exam (USCIS I-693)".

### I-693 labs

Read from the linked I-693 form: `tb_screening.quantiferon_t_spot`,
`tb_screening.chest_xray`, `syphilis_sti.syphilis_result`, `syphilis_sti.gonorrhea_result`.
Pregnancy falls back to the I-693 nurse screening when the intake has no answer.

## Conditional rules

- **Sex**: GYN rows only for female, Male GU only for male (`sex_rows` block).
- **Pregnancy**: weeks or LMP required (`pregnancy_weeks` block). HPI and GYN carry
  the pregnancy sentence. Abdomen normal phrase becomes gravid. On I-693 the chest
  X-ray must be deferred or performed with shielding (`chest_xray_choice` block). The
  model is told live vaccines are contraindicated.
- **I-693**: no severity score (warning if present), fixed chief complaint, Labs /
  Imaging block, Assessment diagnosis 1 is the immigration exam.
- **Sensitive exams**: a performed GU or rectal exam needs a chaperone name
  (`chaperone` block).

## Validation table

| Code | Level | Trigger |
|---|---|---|
| standalone_n | block | A bare "N" value anywhere in the note |
| ros_in_objective | block | ROS label at the start of an Objective line |
| exam_in_subjective | block | Exam label at the start of a Subjective line |
| cc_empty | block | Chief complaint empty or `[MISSING]` |
| hpi_empty | block | HPI empty or `[MISSING]` |
| ros_missing | block | Any ROS row for this sex has no status |
| exam_missing | block | Any exam row has no status |
| pregnancy_weeks | block | Pregnant with no weeks and no LMP |
| chest_xray_choice | block | Pregnant I-693 chest X-ray not deferred / shielded |
| chaperone | block | GU or rectal performed, chaperone empty |
| sex_rows | block | Male GU on a female or GYN on a male |
| not_signed | block | Provider has not saved the doctor SOAP |
| vitals_range | warn | A vital outside plausible range |
| bmi_mismatch | warn | Stored BMI differs from height / weight |
| severity_on_screening | warn | Severity recorded on an I-693 visit |
| medications_empty | warn | Medications empty |

Section builders also emit "X missing" warnings for every `[MISSING]` they print.

## Migration

`supabase/migrations/136_soap_template_intake_pregnancy.sql` is additive only: it adds
the three intake columns with `IF NOT EXISTS` and comments. No rows are updated. Legacy
`N` / `A` / `NA` statuses and `cv_resp` stay in the database and are translated on read.

## Tests

- `__tests__/lib/soap/soap-template.test.ts` — worked example and section order
- `__tests__/lib/soap/soap-validation.test.ts` — every block and warning
- `__tests__/lib/soap/generate-soap.test.ts` — prompt rules and chart rendering
- `__tests__/lib/encounter/ros-exam-status.test.ts` — legacy letter translation
