-- ============================================================================
-- ACCOUNT CLAIMS
-- A guest booking leaves a passwordless customer row (keyed by phone). Anyone who
-- "registers" with that phone used to inherit it, with all its bookings, without proving
-- anything. Now they must enter a one-time code emailed to the address on that booking.
-- Service role only.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.account_claims (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_claims_customer_created
  ON public.account_claims (customer_id, created_at DESC);

ALTER TABLE public.account_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_claims FROM PUBLIC, anon, authenticated;
