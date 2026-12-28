-- What a partner login may open. Additive only: every existing login keeps 'full'.
-- full: book visits, see visit records and the statement. history: the statement only.
ALTER TABLE public.partner_users
  ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT 'full' CHECK (access IN ('full', 'history'));
