-- ============================================================================
-- SECURITY AND INDEX FIXES (found in the whole-system review)
-- Idempotent. Apply to staging first.
-- ============================================================================

-- 1. device_tokens held every FCM push token with no row security, so anyone with the
--    public anon key could read them or point a victim's token elsewhere. The app only
--    touches this table with the service role.
ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.device_tokens FROM PUBLIC, anon, authenticated;

-- 2. cleanup_expired_rate_limits is SECURITY DEFINER and was callable by anon, which let
--    anyone wipe the throttle buckets (login and tracking limits) with one RPC call.
ALTER FUNCTION public.cleanup_expired_rate_limits(INTERVAL) SET search_path = public;
REVOKE ALL ON FUNCTION public.cleanup_expired_rate_limits(INTERVAL) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_rate_limits(INTERVAL) TO service_role;

-- 3. Indexes for columns used in hot filters and row-security checks. Each is created
--    only if its column exists, so a database that is behind on migrations still applies.
DO $$
DECLARE
  spec TEXT[];
  specs TEXT[][] := ARRAY[
    ARRAY['idx_quotations_request_id',        'quotations',      'request_id'],
    ARRAY['idx_quotations_ticket_number',     'quotations',      'ticket_number'],
    ARRAY['idx_payments_request_id',          'payments',        'request_id'],
    ARRAY['idx_payments_customer_id',         'payments',        'customer_id'],
    ARRAY['idx_payments_ticket_number',       'payments',        'ticket_number'],
    ARRAY['idx_request_history_ticket_number','request_history', 'ticket_number'],
    ARRAY['idx_service_requests_customer_phone','service_requests','customer_phone'],
    ARRAY['idx_messages_ticket_created',      'messages',        'ticket_number']
  ];
BEGIN
  FOREACH spec SLICE 1 IN ARRAY specs LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = spec[2] AND column_name = spec[3]
    ) THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (%I)', spec[1], spec[2], spec[3]);
    END IF;
  END LOOP;
END $$;
