-- Use only when the payment provider definitively rejects an attempt.
-- Network errors and uncertain provider outcomes must remain pending.

CREATE OR REPLACE FUNCTION public.fail_payment_attempt(
  p_payment_id uuid,
  p_raw jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking_id uuid;
BEGIN
  SELECT booking_id
    INTO v_booking_id
    FROM public.payments
   WHERE id = p_payment_id
     AND status = 'pending'
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.payments
     SET status = 'failed',
         raw_payload = COALESCE(p_raw, raw_payload),
         updated_at = now()
   WHERE id = p_payment_id
     AND status = 'pending';

  UPDATE public.bookings
     SET status = 'held'
   WHERE id = v_booking_id
     AND status = 'pending_payment'
     AND (expires_at IS NULL OR expires_at > now())
     AND NOT EXISTS (
       SELECT 1
         FROM public.payments
        WHERE booking_id = v_booking_id
          AND status = 'pending'
     );
END;
$$;

REVOKE ALL ON FUNCTION public.fail_payment_attempt(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.fail_payment_attempt(uuid, jsonb)
  TO service_role;
