'use client';

import { useEffect, useRef, useState } from 'react';
import { connectStation } from '@/lib/socket';
import { getStationState, readyItem, startItem } from '@/lib/api';
import { playPing } from '@/lib/ping';
import { elapsedSeconds, mmss } from '@/lib/time';
import type { ItemView, StationState } from '@/lib/types';

export function StationScreen({ stationId }: { stationId: string }) {
  const [items, setItems] = useState<ItemView[]>([]);
  const [connected, setConnected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef<Set<string>>(new Set());
  const firstLoad = useRef(true);

  // Live clock for the in-progress timers.
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!stationId) return;
    let active = true;

    const apply = (next: ItemView[]) => {
      if (!active) return;
      const isNewCallout =
        !firstLoad.current && next.some((i) => i.status === 'CALLED' && !seen.current.has(i.id));
      next.forEach((i) => seen.current.add(i.id));
      firstLoad.current = false;
      if (isNewCallout) playPing();
      setItems(next);
    };

    getStationState(stationId)
      .then((s) => apply(s.items))
      .catch(() => {});
    const socket = connectStation(stationId);
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('station:state', (s: StationState) => apply(s.items));
    return () => {
      active = false;
      socket.close();
    };
  }, [stationId]);

  async function act(id: string, fn: (id: string) => Promise<unknown>) {
    setPending((p) => new Set(p).add(id));
    try {
      await fn(id);
    } catch {
      // The socket push is authoritative; ignore transient errors.
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(id);
        return n;
      });
    }
  }

  const inProgress = items.filter((i) => i.status === 'STARTED');
  const fireNow = items.filter((i) => i.status === 'CALLED');

  return (
    <main className="min-h-screen p-4 pb-10">
      <header className="mb-4 flex items-baseline justify-between">
        <h1 className="text-3xl font-black capitalize tracking-tight">{stationId}</h1>
        <span className={`text-sm font-semibold ${connected ? 'text-go' : 'text-neutral-500'}`}>
          {connected ? '● live' : '○ connecting…'}
        </span>
      </header>

      {/* IN PROGRESS */}
      <Section title="In progress" count={inProgress.length}>
        {inProgress.length === 0 && <Empty>Nothing cooking</Empty>}
        <Grid>
          {inProgress.map((it) => {
            const el = elapsedSeconds(it.actualStart, nowMs);
            const pct = Math.min(100, it.prepSeconds ? (el / it.prepSeconds) * 100 : 0);
            return (
              <Card key={it.id}>
                <Head item={it} right={<span className="font-mono text-3xl tabular-nums">{mmss(el)}</span>} />
                <div className="mt-3 h-2 overflow-hidden rounded bg-neutral-800">
                  <div className="h-full rounded bg-go transition-[width]" style={{ width: `${pct}%` }} />
                </div>
                <ActionButton
                  color="go"
                  label="READY"
                  disabled={pending.has(it.id)}
                  onClick={() => act(it.id, readyItem)}
                />
              </Card>
            );
          })}
        </Grid>
      </Section>

      {/* FIRE NOW */}
      <Section title="Fire now" count={fireNow.length} highlight>
        {fireNow.length === 0 && <Empty>Nothing to fire</Empty>}
        <Grid>
          {fireNow.map((it) => (
            <Card key={it.id} highlight>
              <Head item={it} />
              {it.comment && (
                <div className="mt-2 rounded bg-warn/20 px-3 py-2 font-semibold text-warn">{it.comment}</div>
              )}
              <ActionButton
                color="fire"
                label="START"
                disabled={pending.has(it.id)}
                onClick={() => act(it.id, startItem)}
              />
            </Card>
          ))}
        </Grid>
      </Section>

      {/* UPCOMING — populated once backward planning is on (Step 2). */}
      <section className="mt-6 opacity-40">
        <SectionTitle title="Upcoming" count={0} />
        <p className="text-sm text-neutral-500">Shown with start times once scheduling is enabled.</p>
      </section>
    </main>
  );
}

function Head({ item, right }: { item: ItemView; right?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="text-2xl font-bold leading-tight">{item.dishName}</div>
        <div className="text-lg text-neutral-400">Table {item.tableNumber}</div>
      </div>
      <div className="flex flex-col items-end gap-1">
        {item.unmapped && (
          <span className="rounded bg-warn px-2 py-1 text-xs font-black text-black">UNMAPPED</span>
        )}
        {right}
      </div>
    </div>
  );
}

function ActionButton({
  color,
  label,
  disabled,
  onClick,
}: {
  color: 'fire' | 'go';
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`mt-4 w-full rounded-xl py-5 text-2xl font-black text-black transition active:scale-[0.98] disabled:opacity-50 ${
        color === 'fire' ? 'bg-fire' : 'bg-go'
      }`}
    >
      {label}
    </button>
  );
}

function Section({
  title,
  count,
  highlight,
  children,
}: {
  title: string;
  count: number;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className={`mb-6 rounded-2xl p-3 ${highlight ? 'bg-fire/5 ring-1 ring-fire/30' : ''}`}>
      <SectionTitle title={title} count={count} />
      {children}
    </section>
  );
}

function SectionTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-neutral-500">
      {title}
      <span className="rounded-full bg-neutral-800 px-2 py-0.5 text-neutral-300">{count}</span>
    </h2>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
}

function Card({ highlight, children }: { highlight?: boolean; children: React.ReactNode }) {
  return (
    <div className={`rounded-2xl bg-neutral-900 p-5 ${highlight ? 'ring-2 ring-fire' : ''}`}>
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 text-neutral-600">{children}</p>;
}
