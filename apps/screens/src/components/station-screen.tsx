'use client';

import { useEffect, useRef, useState } from 'react';
import { connectStation } from '@/lib/socket';
import { getStationState, readyItem, startItem } from '@/lib/api';
import { playPing } from '@/lib/ping';
import { elapsedSeconds, mmss } from '@/lib/time';
import type { ItemView, StationState } from '@/lib/types';

/** A table's dishes on this station, grouped so a cook fires them together. */
interface TableGroup {
  tableNumber: string;
  ids: string[];
  dishes: { name: string; count: number }[];
  unmapped: boolean;
  comments: string[];
  earliestStart: string | null;
  maxPrepSeconds: number;
}

function groupByTable(items: ItemView[]): TableGroup[] {
  const map = new Map<string, TableGroup>();
  for (const it of items) {
    let g = map.get(it.tableNumber);
    if (!g) {
      g = {
        tableNumber: it.tableNumber,
        ids: [],
        dishes: [],
        unmapped: false,
        comments: [],
        earliestStart: null,
        maxPrepSeconds: 0,
      };
      map.set(it.tableNumber, g);
    }
    g.ids.push(it.id);
    if (it.unmapped) g.unmapped = true;
    if (it.comment && !g.comments.includes(it.comment)) g.comments.push(it.comment);
    if (it.actualStart && (!g.earliestStart || it.actualStart < g.earliestStart))
      g.earliestStart = it.actualStart;
    if (it.prepSeconds > g.maxPrepSeconds) g.maxPrepSeconds = it.prepSeconds;
    const d = g.dishes.find((x) => x.name === it.dishName);
    if (d) d.count += 1;
    else g.dishes.push({ name: it.dishName, count: 1 });
  }
  return [...map.values()];
}

export function StationScreen({ stationId }: { stationId: string }) {
  const [items, setItems] = useState<ItemView[]>([]);
  const [siblings, setSiblings] = useState<Record<string, string[]>>({});
  const [connected, setConnected] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef<Set<string>>(new Set());
  const firstLoad = useRef(true);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!stationId) return;
    let active = true;
    const apply = (state: StationState) => {
      if (!active) return;
      const next = state.items;
      const isNewCallout =
        !firstLoad.current && next.some((i) => i.status === 'CALLED' && !seen.current.has(i.id));
      next.forEach((i) => seen.current.add(i.id));
      firstLoad.current = false;
      if (isNewCallout) playPing();
      setItems(next);
      setSiblings(state.siblings ?? {});
    };
    getStationState(stationId)
      .then(apply)
      .catch(() => {});
    const socket = connectStation(stationId);
    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));
    socket.on('station:state', (s: StationState) => apply(s));
    return () => {
      active = false;
      socket.close();
    };
  }, [stationId]);

  async function act(table: string, ids: string[], fn: (id: string) => Promise<unknown>) {
    setPending((p) => new Set(p).add(table));
    try {
      await Promise.all(ids.map(fn));
    } catch {
      // socket push is authoritative
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(table);
        return n;
      });
    }
  }

  const inProgress = groupByTable(items.filter((i) => i.status === 'STARTED'));
  const fireNow = groupByTable(items.filter((i) => i.status === 'CALLED'));

  return (
    <main className="min-h-screen p-4 pb-10">
      <header className="mb-4 flex items-baseline justify-between">
        <h1 className="text-3xl font-black capitalize tracking-tight">{stationId}</h1>
        <span className={`text-sm font-semibold ${connected ? 'text-go' : 'text-neutral-500'}`}>
          {connected ? '● live' : '○ connecting…'}
        </span>
      </header>

      {/* IN PROGRESS — one card per table */}
      <Section title="In progress" count={inProgress.length}>
        {inProgress.length === 0 && <Empty>Nothing cooking</Empty>}
        <Grid>
          {inProgress.map((g) => {
            const el = elapsedSeconds(g.earliestStart, nowMs);
            const pct = Math.min(100, g.maxPrepSeconds ? (el / g.maxPrepSeconds) * 100 : 0);
            return (
              <Card key={g.tableNumber}>
                <Head
                  group={g}
                  siblingStations={siblings[g.tableNumber] ?? []}
                  right={<span className="font-mono text-3xl tabular-nums">{mmss(el)}</span>}
                />
                <div className="mt-3 h-2 overflow-hidden rounded bg-neutral-800">
                  <div className="h-full rounded bg-go transition-[width]" style={{ width: `${pct}%` }} />
                </div>
                <ActionButton
                  color="go"
                  label={g.ids.length > 1 ? `READY (${g.ids.length})` : 'READY'}
                  disabled={pending.has(g.tableNumber)}
                  onClick={() => act(g.tableNumber, g.ids, readyItem)}
                />
              </Card>
            );
          })}
        </Grid>
      </Section>

      {/* FIRE NOW — one card per table */}
      <Section title="Fire now" count={fireNow.length} highlight>
        {fireNow.length === 0 && <Empty>Nothing to fire</Empty>}
        <Grid>
          {fireNow.map((g) => (
            <Card key={g.tableNumber} highlight>
              <Head group={g} siblingStations={siblings[g.tableNumber] ?? []} />
              {g.comments.length > 0 && (
                <div className="mt-2 rounded bg-warn/20 px-3 py-2 font-semibold text-warn">
                  {g.comments.join(' · ')}
                </div>
              )}
              <ActionButton
                color="fire"
                label={g.ids.length > 1 ? `START (${g.ids.length})` : 'START'}
                disabled={pending.has(g.tableNumber)}
                onClick={() => act(g.tableNumber, g.ids, startItem)}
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

function Head({
  group,
  siblingStations,
  right,
}: {
  group: TableGroup;
  siblingStations: string[];
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-2xl font-bold leading-tight">Table {group.tableNumber}</div>
        <ul className="mt-1.5 space-y-1 text-lg text-neutral-200">
          {group.dishes.map((d) => (
            <li key={d.name} className="flex gap-2">
              <span className="text-neutral-600">•</span>
              <span>
                {d.name}
                {d.count > 1 && <span className="text-neutral-400"> ×{d.count}</span>}
              </span>
            </li>
          ))}
        </ul>
        {siblingStations.length > 0 && (
          <div className="mt-2 text-sm font-medium capitalize text-neutral-500">
            ↔ table also at: {siblingStations.join(' · ')}
          </div>
        )}
      </div>
      <div className="flex flex-col items-end gap-1">
        {group.unmapped && (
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
