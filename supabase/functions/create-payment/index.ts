// Starts one payment attempt for a held booking.
// The database atomically reserves the attempt and supplies the amount.
// Uncertain provider outcomes remain pending to avoid duplicate charges.

import { corsHeaders, json, requireEnv } from '../_shared/http.ts';
import { adminClient, userFromRequest } from '../_shared/supabase.ts';
import { normalizeKenyanPhone, stkPush } from '../_shared/mpesa.ts';
import { processMpesaCallback } from '../_shared/mpesa_callback.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  try {
    const user = await userFromRequest(req);
    if (!user) return json({ error: 'unauthorized' }, 401);

    let input: { booking_id?: string; provider?: string; phone?: string };

    try {
      input = await req.json();
    } catch {
      return json({ error: 'invalid_request' }, 400);
    }

    const { booking_id, provider, phone } = input;

    if (
      typeof booking_id !== 'string' ||
      !booking_id ||
      (provider !== 'mpesa' && provider !== 'paystack')
    ) {
      return json({ error: 'invalid_request' }, 400);
    }

    const normalizedPhone =
      provider === 'mpesa'
        ? normalizeKenyanPhone(String(phone ?? ''))
        : null;

    if (provider === 'mpesa' && !normalizedPhone) {
      return json({ error: 'invalid_phone' }, 400);
    }

    const db = adminClient();

    // Read descriptive data only. The reservation RPC revalidates ownership,
    // status, expiry, amount and active attempts while locking the booking.
    const { data: booking, error: bookingError } = await db
      .from('bookings')
      .select('id, customer_id, status, expires_at, total_cents, services(title)')
      .eq('id', booking_id)
      .maybeSingle();

    if (bookingError) {
      console.error('Could not read booking', bookingError);
      return json({ error: 'booking_lookup_failed' }, 500);
    }

    if (!booking || booking.customer_id !== user.id) {
      return json({ error: 'booking_not_found' }, 404);
    }

    if (!['held', 'pending_payment'].includes(booking.status)) {
      return json({ error: 'booking_not_payable' }, 409);
    }

    if (booking.expires_at && new Date(booking.expires_at) <= new Date()) {
      return json({ error: 'hold_expired' }, 409);
    }

    if (booking.total_cents <= 0) {
      return json({ error: 'free_booking_unsupported' }, 400);
    }

    // Atomically create the attempt and move the booking to pending_payment.
    const { data: paymentId, error: reserveError } = await db.rpc(
      'reserve_payment_attempt',
      {
        p_booking_id: booking.id,
        p_customer_id: user.id,
        p_provider: provider,
        p_phone: normalizedPhone,
      },
    );

    if (reserveError || !paymentId) {
      const message = reserveError?.message ?? '';

      if (
        message.includes('payment_in_progress')
      ) {
        return json({ error: 'payment_in_progress' }, 409);
      }

      if (message.includes('hold_expired')) {
        return json({ error: 'hold_expired' }, 409);
      }

      if (message.includes('booking_not_payable')) {
        return json({ error: 'booking_not_payable' }, 409);
      }

      if (message.includes('booking_not_found')) {
        return json({ error: 'booking_not_found' }, 404);
      }

      if (message.includes('free_booking_unsupported')) {
        return json({ error: 'free_booking_unsupported' }, 400);
      }

      console.error('Could not reserve payment attempt', reserveError);
      return json({ error: 'payment_reservation_failed' }, 500);
    }

    const title =
      (booking.services as { title?: string } | null)?.title ?? 'Booking';

    if (provider === 'mpesa') {
      const callbackUrl =
        `${requireEnv('SUPABASE_URL')}/functions/v1/mpesa-callback` +
        `?token=${requireEnv('MPESA_CALLBACK_SECRET')}`;

      // Do not mark this failed automatically if the call throws:
      // a network failure can occur after Daraja has accepted the request.
      const { checkoutRequestId } = await stkPush({
        phone: normalizedPhone!,
        amountKes: Math.ceil(booking.total_cents / 100),
        accountReference: booking.id.replaceAll('-', ''),
        description: title,
        callbackUrl,
      });

      const { data: savedPayment, error: referenceError } = await db
        .from('payments')
        .update({ reference: checkoutRequestId })
        .eq('id', paymentId)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle();

      if (referenceError || !savedPayment) {
        console.error('STK push started but reference save failed', {
          paymentId,
          error: referenceError,
        });

        // Do not release the booking: the provider may still collect payment.
        return json({
          error: 'payment_started_reference_save_failed',
          payment_id: paymentId,
          status: 'pending',
          message: 'Payment status needs reconciliation. Do not retry yet.',
        }, 503);
      }

      // A callback may have arrived before the reference was saved.
      // If one is waiting, process it now. Never start another payment here.
      const { data: waitingEvent, error: eventLookupError } = await db
        .from('mpesa_callback_events')
        .select('payload')
        .eq('checkout_request_id', checkoutRequestId)
        .is('processed_at', null)
        .maybeSingle();

      if (eventLookupError) {
        console.error('Could not look up an early M-Pesa callback', {
          paymentId,
          error: eventLookupError,
        });
        return json({
          error: 'payment_started_callback_pending',
          payment_id: paymentId,
          status: 'pending',
          message: 'Payment started. Its callback is awaiting processing; do not retry yet.',
        }, 503);
      }

      if (waitingEvent?.payload) {
        try {
          await processMpesaCallback(db, checkoutRequestId, waitingEvent.payload);
        } catch (error) {
          console.error('Could not process early M-Pesa callback', {
            paymentId,
            error,
          });
          return json({
            error: 'payment_started_callback_pending',
            payment_id: paymentId,
            status: 'pending',
            message: 'Payment started. Its callback is awaiting processing; do not retry yet.',
          }, 503);
        }
      }

      return json({
        payment_id: paymentId,
        provider,
        checkout_request_id: checkoutRequestId,
      });
    }

    // Paystack uses our payment UUID as the provider reference.
    const res = await fetch(
      'https://api.paystack.co/transaction/initialize',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${requireEnv('PAYSTACK_SECRET_KEY')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: user.email ?? `${user.id}@users.invalid`,
          amount: booking.total_cents,
          currency: 'KES',
          reference: paymentId,
          metadata: {
            booking_id: booking.id,
            payment_id: paymentId,
          },
        }),
      },
    );

    const body = await res.json();

    if (!res.ok || !body.status || !body.data?.authorization_url) {
      // Keep the attempt pending until we know initialization was rejected.
      // This avoids permitting another charge after an ambiguous response.
      console.error('Paystack initialization did not return a usable checkout', {
        paymentId,
        httpStatus: res.status,
        message: body.message,
      });

      return json({
        error: 'payment_initialization_uncertain',
        payment_id: paymentId,
        status: 'pending',
        message: 'Payment status needs checking before retrying.',
      }, 502);
    }

    const { error: referenceError } = await db
      .from('payments')
      .update({ reference: paymentId })
      .eq('id', paymentId)
      .eq('status', 'pending');

    if (referenceError) {
      console.error('Paystack initialized but reference save failed', {
        paymentId,
        error: referenceError,
      });

      return json({
        error: 'payment_started_reference_save_failed',
        payment_id: paymentId,
        status: 'pending',
        message: 'Payment status needs reconciliation. Do not retry yet.',
      }, 503);
    }

    return json({
      payment_id: paymentId,
      provider,
      authorization_url: body.data.authorization_url,
    });
  } catch (e) {
    console.error('create-payment failed', e);
    return json({
      error: 'payment_initialization_uncertain',
      message: 'Check payment status before trying again.',
    }, 502);
  }
});
