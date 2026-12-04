-- Persist Daraja callbacks that arrive before create-payment saves the
-- CheckoutRequestID. Only trusted Edge Functions should access this inbox.

CREATE TABLE public.mpesa_callback_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checkout_request_id text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  processed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mpesa_callback_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mpesa_callback_events
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON TABLE public.mpesa_callback_events
  TO service_role;

CREATE INDEX mpesa_callback_events_unprocessed_idx
  ON public.mpesa_callback_events (created_at)
  WHERE processed_at IS NULL;
