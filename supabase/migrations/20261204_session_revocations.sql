-- ============================================================================
-- SESSION REVOCATIONS
-- Lets the server invalidate signed portal cookie sessions (customer/plumber):
--   kind = 'jti'     -> one token (logout). Row can be deleted after expires_at.
--   kind = 'subject' -> every token for "<role>:<id>" issued before valid_after
--                       (password change, forced sign-out).
-- Service role only. Application code fails open if this table is missing, so
-- it is safe to deploy the code before the migration, but revocation is not
-- enforced until the migration is applied.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.session_revocations (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('jti', 'subject')),
  key TEXT NOT NULL,
  valid_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (kind, key)
);

CREATE INDEX IF NOT EXISTS idx_session_revocations_expires
  ON public.session_revocations (expires_at)
  WHERE expires_at IS NOT NULL;

ALTER TABLE public.session_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.session_revocations FROM PUBLIC, anon, authenticated;
