-- Special hours: dates on which a clinic departs from its weekly opening hours
-- (holiday closures, a day with different times). Edited in the EMR admin and
-- written by the Google hours sync; mcm-bridge copies it to the portal verbatim.

ALTER TABLE public.locations
  ADD COLUMN IF NOT EXISTS special_hours TEXT;

COMMENT ON COLUMN public.locations.special_hours IS
  'JSON text {"v":1,"days":[{"date":"YYYY-MM-DD","closed":bool,"start":"HH:mm","end":"HH:mm","label":"...","source":"manual"|"google"}]}: '
  'one entry per date, sorted ascending, each overriding that date''s weekly hours (closed, or open only start–end). '
  'start/end only when open; label optional (<= 60 chars); max 60 entries, <= 8000 chars; past dates are dropped on save. NULL = no exceptions.';
