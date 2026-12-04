-- Reserve exactly one pending payment attempt per booking.
-- Booking locking and payment insertion happen in the same transaction.

CREATE OR REPLACE FUNCTION public.reserve_payment_attempt(
  p_booking_id uuid,
  p_customer_id uuid,
  p_provider public.payment_provider,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_payment_id uuid;
BEGIN
  -- Serialize attempts for the same booking.
  SELECT *
    INTO v_booking
    FROM public.bookings
   WHERE id = p_booking_id
   FOR UPDATE;

  IF NOT FOUND OR v_booking.customer_id <> p_customer_id THEN
    RAISE EXCEPTION 'booking_not_found';
  END IF;

  IF v_booking.status NOT IN ('held', 'pending_payment') THEN
    RAISE EXCEPTION 'booking_not_payable';
  END IF;

  IF v_booking.expires_at IS NOT NULL
     AND v_booking.expires_at <= now() THEN
    RAISE EXCEPTION 'hold_expired';
  END IF;

  IF v_booking.total_cents <= 0 THEN
    RAISE EXCEPTION 'free_booking_unsupported';
  END IF;

  -- Do not create another attempt while one is awaiting a result.
  IF EXISTS (
    SELECT 1
      FROM public.payments
     WHERE booking_id = p_booking_id
       AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'payment_in_progress';
  END IF;

  INSERT INTO public.payments (
    booking_id,
    customer_id,
    org_id,
    provider,
    amount_cents,
    phone
  )
  VALUES (
    v_booking.id,
    p_customer_id,
    v_booking.org_id,
    p_provider,
    v_booking.total_cents,
    p_phone
  )
  RETURNING id INTO v_payment_id;

  UPDATE public.bookings
     SET status = 'pending_payment'
   WHERE id = v_booking.id;

  RETURN v_payment_id;
END;
$$;

-- This function trusts its caller-supplied customer ID, so only the
-- trusted Edge Function service role may execute it.
REVOKE ALL ON FUNCTION public.reserve_payment_attempt(
  uuid, uuid, public.payment_provider, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_payment_attempt(
  uuid, uuid, public.payment_provider, text
) TO service_role;
