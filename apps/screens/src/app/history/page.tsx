'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUturnLeftIcon, ArrowUturnRightIcon, FireIcon } from '@heroicons/react/24/solid';
import { ArrowLeftIcon, CheckIcon, PlayIcon } from '@heroicons/react/20/solid';
import { getHistory, refireOrder, reopenOrder, serveTable, unreadyItem } from '@/lib/api';
import type { HistoryOrderView } from '@/lib/types';
import { RefiredBadge } from '@/components/ui';

const clock = (iso: string | null): string => (iso ? new Date(iso).toLocaleTimeString() : '—');

const STATUS_BADGE: Record<HistoryOrderView['status'], string> = {
  ACTIVE: 'bg-fire/20 text-fire',
  COMPLETE: 'bg-go/20 text-go',
  SERVED: 'bg-neutral-700 text-neutral-300',
  CANCELLED: 'bg-neutral-800 text-neutral-500',
};

export default function HistoryPage() {
  const [orders, setOrders] = useState<HistoryOrderView[]>([]);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());

  const refresh = useCallback(() => {
    getHistory()
      .then((s) => setOrders(s.orders))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  async function act(id: string, fn: () => Promise<unknown>) {
    setPending((p) => new Set(p).add(id));
    try {
      await fn();
      refresh();
    } catch {
      /* ignore */
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(id);
        return n;
      });
    }
  }

  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-black disabled:opacity-50';

  return (
    <main className="mx-auto min-h-screen max-w-4xl p-4 pb-10">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-3xl font-black tracking-tight">History</h1>
        <div className="flex items-center gap-3 text-sm">
          <button onClick={refresh} className="rounded-lg bg-neutral-800 px-3 py-1.5 font-semibold">
            Refresh
          </button>
          <Link href="/settings" className="rounded-lg bg-neutral-800 px-3 py-1.5 font-semibold hover:bg-neutral-700">
            Settings
          </Link>
          <Link href="/pass" className="inline-flex items-center gap-1 text-neutral-400 hover:text-neutral-200">
            <ArrowLeftIcon className="h-4 w-4" /> Pass
          </Link>
        </div>
      </header>

      {orders.length === 0 && <p className="text-neutral-500">No orders yet.</p>}

      <div className="space-y-3">
        {orders.map((o) => (
          <div key={o.id} className="rounded-2xl border border-neutral-800 bg-neutral-900 p-4 shadow-lg shadow-black/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="text-xl font-bold">Table {o.tableNumber}</span>
                <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${STATUS_BADGE[o.status]}`}>
                  {o.status}
                </span>
                <RefiredBadge count={o.refiredCount} />
                <span className="text-sm text-neutral-500">received {clock(o.receivedAt)}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {o.status === 'SERVED' && (
                  <button
                    onClick={() => act(o.id, () => reopenOrder(o.id))}
                    disabled={pending.has(o.id)}
                    className={`${btn} bg-fire text-black`}
                  >
                    <ArrowUturnLeftIcon className="h-4 w-4" /> Undo serve
                  </button>
                )}
                {o.status === 'COMPLETE' && (
                  <button
                    onClick={() => act(o.id, () => serveTable(o.tableNumber))}
                    disabled={pending.has(o.id)}
                    className={`${btn} bg-go text-black`}
                  >
                    <ArrowUturnRightIcon className="h-4 w-4" /> Serve again
                  </button>
                )}
                {(o.status === 'SERVED' || o.status === 'COMPLETE') && (
                  <button
                    onClick={() => act(o.id, () => refireOrder(o.id))}
                    disabled={pending.has(o.id)}
                    className={`${btn} bg-neutral-700 text-neutral-100`}
                  >
                    <FireIcon className="h-4 w-4" /> Back to kitchen
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-1 text-sm">
              {o.items.map((it) => (
                <div key={it.id} className="flex items-center gap-2">
                  <span className="flex-1 truncate">{it.dishName}</span>
                  <span className="w-20 shrink-0 text-right text-xs capitalize text-neutral-500">
                    {it.stationId}
                  </span>
                  <span className="flex w-44 shrink-0 items-center justify-end gap-3 text-xs tabular-nums text-neutral-400">
                    {it.actualStart && (
                      <span className="inline-flex items-center gap-1">
                        <PlayIcon className="h-3 w-3" />
                        {clock(it.actualStart)}
                      </span>
                    )}
                    {it.actualReady && (
                      <span className="inline-flex items-center gap-1 text-go">
                        <CheckIcon className="h-3.5 w-3.5" />
                        {clock(it.actualReady)}
                      </span>
                    )}
                  </span>
                  <span className="w-7 shrink-0">
                    {it.status === 'READY' && (
                      <button
                        onClick={() => act(it.id, () => unreadyItem(it.id))}
                        disabled={pending.has(it.id)}
                        title="Undo done — send this dish back to the station"
                        className="rounded-md bg-neutral-800 p-1 text-neutral-300 hover:bg-neutral-700 disabled:opacity-50"
                      >
                        <ArrowUturnLeftIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
