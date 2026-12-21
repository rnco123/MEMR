-- SOAP note template (Oct 2026 spec): additive only, no existing data is rewritten.
--
-- 1. Pregnancy on the general intake (previously only on the I-693 nurse screening).
--    The note builder reads these first and falls back to the I-693 screening.
ALTER TABLE public.intake_form
  ADD COLUMN IF NOT EXISTS pregnant boolean,
  ADD COLUMN IF NOT EXISTS pregnancy_weeks integer,
  ADD COLUMN IF NOT EXISTS lmp date;

COMMENT ON COLUMN public.intake_form.pregnant IS
  'Patient-reported pregnancy (female patients). NULL = not asked.';
COMMENT ON COLUMN public.intake_form.pregnancy_weeks IS
  'Weeks of gestation when pregnant; required with lmp absent.';
COMMENT ON COLUMN public.intake_form.lmp IS
  'Last menstrual period when pregnant and weeks are unknown.';

-- 2. ROS / exam statuses are now stored as words inside the existing JSONB column.
--    Rows saved before this release keep their letters ("N" / "A" / "NA"); the
--    application reads both (rosStatusOf / examStatusOf) and new saves write the
--    words, so no UPDATE is run here.
COMMENT ON COLUMN public.encounter_physical_examinations.ros_exam_data IS
  'Structured ROS + Physical Exam data: { ros: {...}, exam: {...}, ros_findings, exam_findings, remarks }.
   ROS values: "denies" | "positive" | "not_asked"; exam values: "normal" | "abnormal" | "not_performed" | "deferred".
   Legacy values "N" / "A" / "NA" remain on older rows and are translated on read.
   New keys: ros.cv + ros.resp (split of the legacy ros.cv_resp), exam.psych,
   exam.gu_chaperone and exam.rectal_chaperone (chaperone name for a sensitive exam).';
