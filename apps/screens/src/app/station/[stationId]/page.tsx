'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { connectStation } from '@/lib/socket';
import { getStationState } from '@/lib/api';
import type { ItemView, StationState } from '@/lib/types';

export default function StationPage() {
  const params = useParams<{ stationId: string }>();
  const stationId = params.stationId;
  const [items, setItems] = useState<ItemView[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!stationId) return;
    let active = true;
    getStationState(stationId)
      .then((s) => active && setItems(s.items))
      .catch(() => {});
    const socket = connectStation(stationId);
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('station:state', (s: StationState) => setItems(s.items));
    return () => {
      active = false;
      socket.close();
    };
  }, [stationId]);

  return (
    <main className="min-h-screen p-6">
      <h1 className="text-2xl font-bold capitalize">{stationId}</h1>
      <p className="text-sm text-neutral-500">
        {connected ? 'live' : 'connecting…'} · {items.length} items
      </p>
      <ul className="mt-4 space-y-2">
        {items.map((it) => (
          <li key={it.id} className="rounded-lg bg-neutral-900 p-4">
            <span className="text-lg font-semibold">{it.dishName}</span>{' '}
            <span className="text-neutral-400">
              table {it.tableNumber} · {it.status}
            </span>
            {it.unmapped && (
              <span className="ml-2 rounded bg-warn px-2 font-semibold text-black">UNMAPPED</span>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
