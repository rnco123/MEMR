/**
 * Standard wording for the SOAP note template (AI SOAP Note Template spec,
 * Oct 2026). The note never prints the single letter "N": a ROS row marked
 * "denies" prints "Denies" + the standard symptom list for that system, and an
 * exam row marked "normal" prints the standard normal phrase or "Normal".
 */

/** Symptoms printed after "Denies" for each ROS system. */
export const ROS_DENIES_SYMPTOMS: Record<string, string> = {
  cons: 'fever, chills, weight loss, fatigue',
  skin: 'rash, lesions',
  eyes: 'vision changes',
  ears: 'hearing loss, ear pain',
  nose: 'congestion, epistaxis',
  throat: 'sore throat',
  cv: 'chest pain, palpitations',
  resp: 'cough, shortness of breath',
  gi: 'nausea, vomiting, abdominal pain, diarrhea',
  gu: 'dysuria, hematuria',
  gyn: 'vaginal bleeding, discharge',
  male: 'testicular pain, discharge',
  hemat_lymph: 'easy bruising, swollen glands',
  ms: 'joint pain, swelling',
  neu: 'headache, numbness, weakness',
  psych: 'depression, anxiety',
}

/** Standard phrase for an exam row the provider marked normal; others print "Normal". */
export const EXAM_NORMAL_PHRASES: Record<string, string> = {
  general: 'Well-appearing, no acute distress',
  head: 'Normocephalic, atraumatic',
  neck: 'Supple, no lymphadenopathy',
  cv: 'Regular rate and rhythm, no murmurs',
  respir: 'Lungs clear bilaterally',
  abdomen: 'Soft, non-tender',
}

export const EXAM_NORMAL_ABDOMEN_PREGNANT = 'Gravid, soft, non-tender'

/** Printed for a field the chart does not hold; never replaced with "Normal" or "Denies". */
export const MISSING = '[MISSING]'

export const I693_CHIEF_COMPLAINT = 'Immigration medical exam (USCIS I-693)'

/** Lab / imaging result words. */
export const LAB_RESULT_WORDS: Record<string, string> = {
  pending: 'Pending',
  negative: 'Negative',
  positive: 'Positive',
  not_indicated: 'Not indicated',
  deferred: 'Deferred',
}
