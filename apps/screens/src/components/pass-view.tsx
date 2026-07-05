'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CheckIcon, ClockIcon } from '@heroicons/react/20/solid';
import { connectPass } from '@/lib/socket';
import { getPassState, serveTable } from '@/lib/api';
import { elapsedSeconds, hhmm, mmss } from '@/lib/time';
import type { ItemStatus, PassOrderView, PassState } from '@/lib/types';
import { LiveDot, RefiredBadge } from './ui';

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
  // Stable order (by station) so chips never reshuffle between updates.
  return [...m.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([station, s]) => ({
      station,
      ready: s.ready,
      total: s.total,
      done: s.total > 0 && s.ready === s.total,
    }));
}

/** Collapse identical dish + status + station items into one "×N" row. */
function groupDishes(items: PassOrderView['items']) {
  const m = new Map<
    string,
    { key: string; dishName: string; status: ItemStatus; stationId: string; unmapped: boolean; count: number }
  >();
  for (const it of items) {
    const key = `${it.dishName}|${it.status}|${it.stationId}`;
    const g = m.get(key) ?? {
      key,
      dishName: it.dishName,
      status: it.status,
      stationId: it.stationId,
      unmapped: false,
      count: 0,
    };
    g.count += 1;
    if (it.unmapped) g.unmapped = true;
    m.set(key, g);
  }
  return [...m.values()].sort(
    (a, b) => a.stationId.localeCompare(b.stationId) || a.dishName.localeCompare(b.dishName),
  );
}

/** Human status label + colour per item state. */
const STATUS_META: Record<ItemStatus, { label: string; dot: string; text: string }> = {
  WAITING: { label: 'held', dot: 'bg-neutral-600', text: 'text-neutral-400' },
  CALLED: { label: 'firing', dot: 'bg-neutral-300', text: 'text-neutral-200' },
  STARTED: { label: 'cooking', dot: 'bg-fire', text: 'text-fire' },
  READY: { label: 'ready', dot: 'bg-go', text: 'text-go' },
  SERVED: { label: 'served', dot: 'bg-neutral-700', text: 'text-neutral-500' },
  HELD: { label: 'hold', dot: 'bg-neutral-600', text: 'text-neutral-400' },
  VOIDED: { label: 'void', dot: 'bg-neutral-700', text: 'text-neutral-500' },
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
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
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
          <Link href="/history" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            History
          </Link>
          <Link href="/settings" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            Settings
          </Link>
          <LiveDot connected={connected} />
        </div>
      </header>

      {sorted.length === 0 && <p className="text-neutral-500">No active tables.</p>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {sorted.map((o) => {
          const wait = elapsedSeconds(o.receivedAt, nowMs);
          const complete = o.status === 'COMPLETE';
          return (
            <div
              key={o.id}
              className={`rounded-2xl border border-neutral-800 bg-neutral-900 p-4 shadow-lg shadow-black/20 ${complete ? 'ring-2 ring-go' : ''}`}
            >
              <div className="flex items-baseline justify-between">
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold">Table {o.tableNumber}</span>
                  <RefiredBadge count={o.refiredCount} />
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="text-xs text-neutral-500">in {hhmm(o.receivedAt)}</div>
                  <div className="text-xl text-neutral-300">{mmss(wait)}</div>
                </div>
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
                    {k.station}{' '}
                    {k.done ? (
                      <CheckIcon className="inline h-4 w-4 align-text-bottom" />
                    ) : (
                      `${k.ready}/${k.total}`
                    )}
                  </span>
                ))}
              </div>

              {/* Per-dish status — identical dish+state collapsed to one "×N" row. */}
              <div className="mt-3 space-y-1">
                {groupDishes(o.items).map((g) => {
                  const meta = STATUS_META[g.status];
                  return (
                    <div key={g.key} className="flex items-center gap-2 text-sm">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dot}`} />
                      <span className="flex-1 truncate">
                        {g.count > 1 && <span className="font-black text-neutral-200">{g.count}× </span>}
                        {g.dishName}
                        {g.unmapped && <span className="text-warn"> *</span>}
                      </span>
                      <span className={`font-semibold ${meta.text}`}>{meta.label}</span>
                      <span className="w-20 shrink-0 text-right text-xs capitalize text-neutral-500">
                        {g.stationId}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Estimated time until the whole table is ready to serve. */}
              {!complete && (
                <div className="mt-3 flex items-center justify-center gap-1.5 text-sm text-neutral-400">
                  <ClockIcon className="h-4 w-4 shrink-0" />
                  {o.estimatedReadyAt && Date.parse(o.estimatedReadyAt) > nowMs ? (
                    <span>
                      ready in{' '}
                      <span className="font-mono font-semibold tabular-nums text-neutral-200">
                        {mmss(Math.round((Date.parse(o.estimatedReadyAt) - nowMs) / 1000))}
                      </span>
                    </span>
                  ) : (
                    <span className="text-neutral-500">finishing…</span>
                  )}
                </div>
              )}

              <button
                onClick={() => serve(o.tableNumber)}
                disabled={pending.has(o.tableNumber)}
                className={`mt-3 w-full rounded-xl py-4 text-xl font-black transition active:scale-[0.98] disabled:opacity-50 ${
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
