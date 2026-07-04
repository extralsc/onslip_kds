'use client';

import { useCallback, useEffect, useState } from 'react';
import { connectPass } from '@/lib/socket';
import { getPassState } from '@/lib/api';
import type { PassOrderView, PassState } from '@/lib/types';

export default function PassPage() {
  const [orders, setOrders] = useState<PassOrderView[]>([]);
  const [connected, setConnected] = useState(false);

  const refresh = useCallback(() => {
    getPassState()
      .then((s) => setOrders(s.orders))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const socket = connectPass();
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('pass:state', (s: PassState) => setOrders(s.orders));
    // New orders arrive as a light event — refetch the full state.
    socket.on('pass:order', refresh);
    return () => {
      socket.close();
    };
  }, [refresh]);

  return (
    <main className="min-h-screen p-6">
      <h1 className="text-2xl font-bold">Pass</h1>
      <p className="text-sm text-neutral-500">
        {connected ? 'live' : 'connecting…'} · {orders.length} tables
      </p>
      <ul className="mt-4 space-y-2">
        {orders.map((o) => (
          <li key={o.id} className="rounded-lg bg-neutral-900 p-4">
            <span className="text-lg font-semibold">Table {o.tableNumber}</span>{' '}
            <span className="text-neutral-400">
              {o.status} · {o.items.length} items
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
