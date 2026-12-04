// Daraja does not sign callbacks. The endpoint uses a secret token and
// persists every identifiable callback before attempting payment matching.

import { json, requireEnv } from '../_shared/http.ts';
import {
  persistMpesaCallback,
  processMpesaCallback,
} from '../_shared/mpesa_callback.ts';

// deno-lint-ignore no-explicit-any
export type Db = any;

const ack = () => json({ ResultCode: 0, ResultDesc: 'Accepted' });

export async function handleMpesaCallback(
  req: Request,
  getDb: () => Db,
): Promise<Response> {
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const token = new URL(req.url).searchParams.get('token');
  if (token !== requireEnv('MPESA_CALLBACK_SECRET')) {
    return json({ error: 'forbidden' }, 403);
  }

  try {
    const payload = await req.json();
    const callback = payload?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) return ack();

    const db = getDb();

    // Persist before matching. If the payment reference is not saved yet,
    // leave the event pending for create-payment to process later.
    const storedPayload = await persistMpesaCallback(
      db,
      callback.CheckoutRequestID,
      payload,
    );

    await processMpesaCallback(
      db,
      callback.CheckoutRequestID,
      storedPayload,
    );
  } catch (error) {
    console.error('mpesa-callback failed', error);
    return json({ error: 'processing_failed' }, 500);
  }

  return ack();
}
