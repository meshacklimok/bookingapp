// Stand-in for the Supabase service-role client used by Edge Function tests.

// deno-lint-ignore no-explicit-any
type Row = any;

export function fakeDb(
  opts: {
    payment?: Row;
    payments?: Row[];
    refunds?: Row[];
    rpcErrors?: Record<string, unknown>;
    callbackEvents?: Row[];
  } = {},
) {
  const rpcCalls: { name: string; args: Row }[] = [];
  const updates: { table: string; values: Row }[] = [];
  const callbackEvents = new Map<string, Row>();

  for (const event of opts.callbackEvents ?? []) {
    callbackEvents.set(event.checkout_request_id, { ...event });
  }

  const db = {
    from(table: string) {
      // deno-lint-ignore no-explicit-any
      const q: any = {
        operation: 'select',
        values: null,
        filters: [] as { kind: string; column: string; value?: Row }[],

        select: () => q,

        eq: (column: string, value: Row) => {
          q.filters.push({ kind: 'eq', column, value });
          return q;
        },

        is: (column: string, value: Row) => {
          q.filters.push({ kind: 'is', column, value });
          return q;
        },

        not: () => q,
        lt: () => q,
        gt: () => q,
        order: () => q,
        limit: () => q,

        update: (values: Row) => {
          q.operation = 'update';
          q.values = values;
          updates.push({ table, values });

          if (table === 'payments' && opts.payment) {
            Object.assign(opts.payment, values);
          }

          return q;
        },

        upsert: (values: Row, _options?: Row) => {
          q.operation = 'upsert';
          q.values = values;
          return q;
        },

        maybeSingle: async () => {
          if (table === 'mpesa_callback_events') {
            const requestId = q.filters.find(
              (f: Row) => f.column === 'checkout_request_id',
            )?.value;

            return {
              data: callbackEvents.get(requestId) ?? null,
              error: null,
            };
          }

          if (table === 'payments') {
            return { data: opts.payment ?? null, error: null };
          }

          return { data: null, error: null };
        },

        then: (
          resolve: (value: Row) => unknown,
          reject?: (reason: unknown) => unknown,
        ) => {
          try {
            if (q.operation === 'upsert') {
              const event = q.values;
              const requestId = event.checkout_request_id;

              // Match Supabase ignoreDuplicates: retain the first payload.
              if (!callbackEvents.has(requestId)) {
                callbackEvents.set(requestId, { ...event });
              }

              return Promise.resolve({ data: null, error: null }).then(
                resolve,
                reject,
              );
            }

            if (q.operation === 'update') {
              if (table === 'mpesa_callback_events') {
                const requestId = q.filters.find(
                  (f: Row) => f.column === 'checkout_request_id',
                )?.value;
                const event = callbackEvents.get(requestId);
                const onlyIfNull = q.filters.some(
                  (f: Row) =>
                    f.kind === 'is' &&
                    f.column === 'processed_at' &&
                    f.value === null,
                );

                if (event && (!onlyIfNull || event.processed_at == null)) {
                  Object.assign(event, q.values);
                }
              }

              return Promise.resolve({ data: null, error: null }).then(
                resolve,
                reject,
              );
            }

            const data = table === 'refunds'
              ? opts.refunds ?? []
              : table === 'payments'
              ? opts.payments ?? []
              : [];

            return Promise.resolve({ data, error: null }).then(resolve, reject);
          } catch (error) {
            return Promise.reject(error).then(resolve, reject);
          }
        },
      };

      return q;
    },

    rpc(name: string, args: Row) {
      rpcCalls.push({ name, args });
      return Promise.resolve({ error: opts.rpcErrors?.[name] ?? null });
    },
  };

  return { db, rpcCalls, updates, callbackEvents };
}
