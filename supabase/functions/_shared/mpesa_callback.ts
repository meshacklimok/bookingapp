// deno-lint-ignore no-explicit-any
type Db = any;

export type CallbackProcessResult = 'processed' | 'unmatched' | 'already_processed';


/**
 * Processes a previously persisted callback.
 *
 * Unmatched callbacks deliberately remain unprocessed so create-payment can
 * retry them after the CheckoutRequestID has been saved.
 */
export async function processMpesaCallback(
  db: Db,
  checkoutRequestId: string,
  payload: Record<string, unknown>,
): Promise<CallbackProcessResult> {
  const { data: event, error: eventError } = await db
    .from('mpesa_callback_events')
    .select('processed_at')
    .eq('checkout_request_id', checkoutRequestId)
    .maybeSingle();

  if (eventError) throw eventError;
  if (event?.processed_at) return 'already_processed';

  const { data: payment, error: paymentError } = await db
    .from('payments')
    .select('id, amount_cents, status')
    .eq('provider', 'mpesa')
    .eq('reference', checkoutRequestId)
    .maybeSingle();

  if (paymentError) throw paymentError;
  if (!payment) return 'unmatched';

  if (payment.status !== 'pending') {
    await markProcessed(db, checkoutRequestId);
    return 'processed';
  }

  const callback = (payload as any)?.Body?.stkCallback;
  if (!callback) throw new Error('invalid_stored_callback');

  if (callback.ResultCode !== 0) {
    const { error } = await db.rpc('fail_payment_attempt', {
      p_payment_id: payment.id,
      p_raw: payload,
    });
    if (error) throw error;

    await markProcessed(db, checkoutRequestId);
    return 'processed';
  }

  const items: { Name: string; Value?: string | number }[] =
    callback.CallbackMetadata?.Item ?? [];

  const amount = Number(items.find((item) => item.Name === 'Amount')?.Value);
  const receipt = String(
    items.find((item) => item.Name === 'MpesaReceiptNumber')?.Value ?? '',
  );

  if (amount !== Math.ceil(payment.amount_cents / 100)) {
    console.error('mpesa amount mismatch', {
      payment: payment.id,
      amount,
    });

    const { error } = await db
      .from('payments')
      .update({ needs_review: true, raw_payload: payload })
      .eq('id', payment.id);

    if (error) throw error;

    await markProcessed(db, checkoutRequestId);
    return 'processed';
  }

  if (!receipt.trim()) {
    console.error('mpesa receipt missing', { payment: payment.id });

    const { error } = await db
      .from('payments')
      .update({ needs_review: true, raw_payload: payload })
      .eq('id', payment.id);

    if (error) throw error;

    await markProcessed(db, checkoutRequestId);
    return 'processed';
  }

  const { error } = await db.rpc('confirm_booking_payment', {
    p_payment_id: payment.id,
    p_receipt: receipt,
    p_raw: payload,
  });

  if (error) throw error;

  await markProcessed(db, checkoutRequestId);
  return 'processed';
}

async function markProcessed(db: Db, checkoutRequestId: string) {
  const { error } = await db
    .from('mpesa_callback_events')
    .update({
      processed_at: new Date().toISOString(),
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('checkout_request_id', checkoutRequestId)
    .is('processed_at', null);

  if (error) throw error;
}

/** Persist first; never replace an existing event's original payload. */
export async function persistMpesaCallback(
  db: Db,
  checkoutRequestId: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { error: insertError } = await db
    .from('mpesa_callback_events')
    .upsert(
      { checkout_request_id: checkoutRequestId, payload },
      { onConflict: 'checkout_request_id', ignoreDuplicates: true },
    );

  if (insertError) throw insertError;

  const { data, error } = await db
    .from('mpesa_callback_events')
    .select('payload')
    .eq('checkout_request_id', checkoutRequestId)
    .maybeSingle();

  if (error) throw error;
  if (!data?.payload) throw new Error('callback_persistence_not_confirmed');

  return data.payload as Record<string, unknown>;
}
