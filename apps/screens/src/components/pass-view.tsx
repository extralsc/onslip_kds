'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { connectPass } from '@/lib/socket';
import { getPassState, serveTable } from '@/lib/api';
import { elapsedSeconds, mmss } from '@/lib/time';
import type { ItemStatus, PassOrderView, PassState } from '@/lib/types';

/** Per-station readiness for a table — the cross-kitchen sync indicator. */
function kitchenChips(order: PassOrderView) {
  const m = new Map<string, { total: number; ready: number }>();
  for (const it of order.items) {
    if (it.status === 'SERVED') continue;
    const s = m.get(it.stationId) ?? { total: 0, ready: 0 };
    s.total += 1;
    if (it.status === 'READY') s.ready += 1;
    m.set(it.stationId, s);
  }
  return [...m.entries()].map(([station, s]) => ({
    station,
    ready: s.ready,
    total: s.total,
    done: s.total > 0 && s.ready === s.total,
  }));
}

const chipClass = (status: ItemStatus): string => {
  switch (status) {
    case 'READY':
      return 'bg-go/20 text-go';
    case 'STARTED':
      return 'bg-fire/20 text-fire';
    case 'CALLED':
      return 'bg-neutral-700 text-neutral-100';
    case 'SERVED':
      return 'bg-neutral-800 text-neutral-500';
    default:
      return 'bg-neutral-800 text-neutral-400';
  }
};

export function PassView() {
  const [orders, setOrders] = useState<PassOrderView[]>([]);
  const [connected, setConnected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const refresh = useCallback(() => {
    getPassState()
      .then((s) => setOrders(s.orders))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    refresh();
    const socket = connectPass();
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('pass:state', (s: PassState) => setOrders(s.orders));
    socket.on('pass:order', refresh);
    return () => {
      socket.close();
    };
  }, [refresh]);

  async function serve(tableNumber: string) {
    setPending((p) => new Set(p).add(tableNumber));
    try {
      await serveTable(tableNumber);
    } catch {
      // pass:state push is authoritative
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(tableNumber);
        return n;
      });
    }
  }

  // Complete tables first (ready to serve), then longest-waiting.
  const sorted = useMemo(
    () =>
      [...orders].sort((a, b) => {
        const ac = a.status === 'COMPLETE' ? 0 : 1;
        const bc = b.status === 'COMPLETE' ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime();
      }),
    [orders],
  );

  const load = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of orders)
      for (const it of o.items)
        if (it.status === 'CALLED' || it.status === 'STARTED')
          m.set(it.stationId, (m.get(it.stationId) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [orders]);

  return (
    <main className="min-h-screen p-4 pb-10">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-black tracking-tight">Pass</h1>
        <div className="flex items-center gap-2 text-sm">
          {load.map(([station, n]) => (
            <span key={station} className="rounded-full bg-neutral-800 px-3 py-1 capitalize">
              {station} <span className="font-bold text-fire">{n}</span>
            </span>
          ))}
          <span className={`font-semibold ${connected ? 'text-go' : 'text-neutral-500'}`}>
            {connected ? '● live' : '○ …'}
          </span>
        </div>
      </header>

      {sorted.length === 0 && <p className="text-neutral-600">No active tables.</p>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {sorted.map((o) => {
          const wait = elapsedSeconds(o.receivedAt, nowMs);
          const complete = o.status === 'COMPLETE';
          return (
            <div
              key={o.id}
              className={`rounded-2xl bg-neutral-900 p-4 ${complete ? 'ring-2 ring-go' : ''}`}
            >
              <div className="flex items-baseline justify-between">
                <div className="text-2xl font-bold">Table {o.tableNumber}</div>
                <div className="font-mono text-xl tabular-nums text-neutral-400">{mmss(wait)}</div>
              </div>

              {/* Cross-kitchen sync: which stations are done vs still cooking. */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {kitchenChips(o).map((k) => (
                  <span
                    key={k.station}
                    className={`rounded-md px-2 py-1 text-sm font-bold capitalize ${
                      k.done ? 'bg-go/20 text-go' : 'bg-fire/20 text-fire'
                    }`}
                    title={k.done ? 'ready' : 'still cooking'}
                  >
                    {k.station} {k.done ? '✓' : `${k.ready}/${k.total}`}
                  </span>
                ))}
              </div>

              {/* Per-dish detail. */}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {o.items.map((it) => (
                  <span
                    key={it.id}
                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${chipClass(it.status)}`}
                    title={`${it.stationId} · ${it.status}`}
                  >
                    {it.dishName}
                    {it.unmapped && <span className="ml-1 text-warn">*</span>}
                  </span>
                ))}
              </div>

              <button
                onClick={() => serve(o.tableNumber)}
                disabled={pending.has(o.tableNumber)}
                className={`mt-4 w-full rounded-xl py-4 text-xl font-black transition active:scale-[0.98] disabled:opacity-50 ${
                  complete ? 'bg-go text-black' : 'bg-neutral-800 text-neutral-300'
                }`}
              >
                {complete ? 'SERVE' : 'Served'}
              </button>
            </div>
          );
        })}
      </div>
    </main>
  );
}
