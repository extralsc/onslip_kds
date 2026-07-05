'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PlayIcon } from '@heroicons/react/24/solid';
import { CheckCircleIcon, ClockIcon } from '@heroicons/react/20/solid';
import { connectStation } from '@/lib/socket';
import { getStationState, readyItem, startItem } from '@/lib/api';
import { playPing } from '@/lib/ping';
import { elapsedSeconds, hhmm, mmss } from '@/lib/time';
import type { ItemStatus, ItemView, SiblingView, StationState, UpcomingView } from '@/lib/types';
import { LiveDot, RefiredBadge } from './ui';

interface TableGroup {
  tableNumber: string;
  ids: string[];
  dishes: { name: string; count: number }[];
  unmapped: boolean;
  refiredCount: number;
  comments: string[];
  receivedAt: string;
  earliestStart: string | null;
  maxPrepSeconds: number;
}

function groupByTable(items: ItemView[]): TableGroup[] {
  const map = new Map<string, TableGroup>();
  for (const it of items) {
    let g = map.get(it.tableNumber);
    if (!g) {
      g = { tableNumber: it.tableNumber, ids: [], dishes: [], unmapped: false, refiredCount: 0, comments: [], receivedAt: it.receivedAt, earliestStart: null, maxPrepSeconds: 0 };
      map.set(it.tableNumber, g);
    }
    g.ids.push(it.id);
    if (it.receivedAt < g.receivedAt) g.receivedAt = it.receivedAt;
    if (it.unmapped) g.unmapped = true;
    if (it.refiredCount > g.refiredCount) g.refiredCount = it.refiredCount;
    if (it.comment && !g.comments.includes(it.comment)) g.comments.push(it.comment);
    if (it.actualStart && (!g.earliestStart || it.actualStart < g.earliestStart)) g.earliestStart = it.actualStart;
    if (it.prepSeconds > g.maxPrepSeconds) g.maxPrepSeconds = it.prepSeconds;
    const d = g.dishes.find((x) => x.name === it.dishName);
    if (d) d.count += 1;
    else g.dishes.push({ name: it.dishName, count: 1 });
  }
  for (const g of map.values()) g.dishes.sort((a, b) => a.name.localeCompare(b.name));
  // Arrival order — oldest first, so new tickets APPEND at the end and never
  // shove the queue around. (Ties break on table number for stability.)
  return [...map.values()].sort((a, b) =>
    a.receivedAt < b.receivedAt
      ? -1
      : a.receivedAt > b.receivedAt
        ? 1
        : a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true }),
  );
}

interface UpcomingGroup {
  tableNumber: string;
  ids: string[];
  dishes: { name: string; count: number }[];
  startAt: string | null;
  reason: string | null;
  receivedAt: string;
}

function groupUpcoming(items: UpcomingView[]): UpcomingGroup[] {
  const map = new Map<string, UpcomingGroup>();
  for (const it of items) {
    let g = map.get(it.tableNumber);
    if (!g) {
      g = { tableNumber: it.tableNumber, ids: [], dishes: [], startAt: it.startAt, reason: it.reason, receivedAt: it.receivedAt };
      map.set(it.tableNumber, g);
    }
    g.ids.push(it.id);
    if (it.receivedAt < g.receivedAt) g.receivedAt = it.receivedAt;
    if (it.startAt && (!g.startAt || it.startAt < g.startAt)) g.startAt = it.startAt;
    const d = g.dishes.find((x) => x.name === it.dishName);
    if (d) d.count += 1;
    else g.dishes.push({ name: it.dishName, count: 1 });
  }
  for (const g of map.values()) g.dishes.sort((a, b) => a.name.localeCompare(b.name));
  return [...map.values()].sort((a, b) => {
    const at = a.startAt ?? '';
    const bt = b.startAt ?? '';
    return at < bt ? -1 : at > bt ? 1 : a.tableNumber.localeCompare(b.tableNumber, undefined, { numeric: true });
  });
}

const siblingClass = (status: ItemStatus): string => {
  if (status === 'READY') return 'bg-go/20 text-go';
  if (status === 'STARTED') return 'bg-fire/20 text-fire';
  if (status === 'CALLED') return 'bg-neutral-700 text-neutral-100';
  return 'bg-neutral-800 text-neutral-400'; // WAITING (held)
};

export function StationScreen({ stationId }: { stationId: string }) {
  const [items, setItems] = useState<ItemView[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingView[]>([]);
  const [siblings, setSiblings] = useState<Record<string, SiblingView[]>>({});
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
      const isNewCallout = !firstLoad.current && next.some((i) => i.status === 'CALLED' && !seen.current.has(i.id));
      next.forEach((i) => seen.current.add(i.id));
      firstLoad.current = false;
      if (isNewCallout) playPing();
      setItems(next);
      setUpcoming(state.upcoming ?? []);
      setSiblings(state.siblings ?? {});
    };
    getStationState(stationId).then(apply).catch(() => {});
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
      /* socket push is authoritative */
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
  const held = groupUpcoming(upcoming);
  // Cook-loads: identical dishes the dirigent fired together (same window = now).
  // A projection of the plan — it only ever groups what's already firing.
  const cookLoads = (() => {
    const m = new Map<string, { dish: string; count: number; tables: string[] }>();
    for (const it of items) {
      if (it.status !== 'CALLED') continue;
      const g = m.get(it.dishName) ?? { dish: it.dishName, count: 0, tables: [] };
      g.count += 1;
      if (!g.tables.includes(it.tableNumber)) g.tables.push(it.tableNumber);
      m.set(it.dishName, g);
    }
    return [...m.values()]
      .filter((g) => g.count >= 2)
      .sort((a, b) => b.count - a.count || a.dish.localeCompare(b.dish));
  })();

  return (
    <main className="min-h-screen p-4 pb-10">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-3xl font-black capitalize tracking-tight">{stationId}</h1>
        <div className="flex items-center gap-2 text-sm">
          <Link href="/history" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            History
          </Link>
          <Link href="/pass" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            Pass
          </Link>
          <Link href="/settings" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            Settings
          </Link>
          <Link href="/" className="rounded-lg bg-neutral-800 px-3 py-1 font-semibold hover:bg-neutral-700">
            Screens
          </Link>
          <LiveDot connected={connected} />
        </div>
      </header>

      {cookLoads.length > 0 && (
        <div className="mb-4 rounded-2xl border border-fire/40 bg-fire/5 p-3">
          <div className="mb-2 text-xs font-bold uppercase tracking-wide text-fire">Cook together now</div>
          <div className="flex flex-wrap gap-2">
            {cookLoads.map((cl) => (
              <span
                key={cl.dish}
                className="inline-flex items-center gap-2 rounded-lg bg-neutral-800 px-3 py-1.5"
              >
                <span className="rounded bg-fire/20 px-1.5 py-0.5 text-sm font-black text-fire">{cl.count}×</span>
                <span className="font-bold">{cl.dish}</span>
                <span className="text-xs text-neutral-500">
                  {cl.tables
                    .slice()
                    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                    .map((t) => `t${t}`)
                    .join(' · ')}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <Section title="In progress" count={inProgress.length}>
        {inProgress.length === 0 && <Empty>Nothing cooking</Empty>}
        <Grid>
          {inProgress.map((g) => {
            const el = elapsedSeconds(g.earliestStart, nowMs);
            const pct = Math.min(100, g.maxPrepSeconds ? (el / g.maxPrepSeconds) * 100 : 0);
            return (
              <Card key={g.tableNumber}>
                <Head group={g} siblings={siblings[g.tableNumber] ?? []} stationId={stationId} nowMs={nowMs} right={<span className="font-mono text-3xl tabular-nums">{mmss(el)}</span>} />
                <div className="mt-3 h-2 overflow-hidden rounded bg-neutral-800">
                  <div className="h-full rounded bg-go transition-[width]" style={{ width: `${pct}%` }} />
                </div>
                <ActionButton color="go" label={g.ids.length > 1 ? `READY (${g.ids.length})` : 'READY'} disabled={pending.has(g.tableNumber)} onClick={() => act(g.tableNumber, g.ids, readyItem)} />
              </Card>
            );
          })}
        </Grid>
      </Section>

      <Section title="Fire now" count={fireNow.length} highlight>
        {fireNow.length === 0 && <Empty>Nothing to fire</Empty>}
        <Grid>
          {fireNow.map((g) => (
            <Card key={g.tableNumber} highlight>
              <Head group={g} siblings={siblings[g.tableNumber] ?? []} stationId={stationId} nowMs={nowMs} />
              {g.comments.length > 0 && (
                <div className="mt-2 rounded bg-warn/20 px-3 py-2 font-semibold text-warn">{g.comments.join(' · ')}</div>
              )}
              <ActionButton color="fire" label={g.ids.length > 1 ? `START (${g.ids.length})` : 'START'} disabled={pending.has(g.tableNumber)} onClick={() => act(g.tableNumber, g.ids, startItem)} />
            </Card>
          ))}
        </Grid>
      </Section>

      {/* UPCOMING — dishes the dirigent is holding so the table finishes together. */}
      <Section title="Upcoming" count={held.length} dim>
        {held.length === 0 && <Empty>Nothing held</Empty>}
        <Grid>
          {held.map((g) => {
            const startMs = g.startAt ? Date.parse(g.startAt) : null;
            const inSec = startMs != null ? Math.round((startMs - nowMs) / 1000) : null;
            return (
              <div key={g.tableNumber} className="rounded-2xl border border-dashed border-neutral-800 bg-neutral-900/40 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xl font-bold text-neutral-300">Table {g.tableNumber}</div>
                    <div className="text-xs tabular-nums text-neutral-500">
                      in {hhmm(g.receivedAt)} · {mmss(elapsedSeconds(g.receivedAt, nowMs))} ago
                    </div>
                    <ul className="mt-1 space-y-0.5 text-neutral-400">
                      {g.dishes.map((d) => (
                        <li key={d.name} className="flex items-center gap-2">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-600" />
                          {d.count > 1 && <span className="font-black text-fire">{d.count}×</span>}
                          {d.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-2xl tabular-nums text-neutral-300">
                      {inSec == null ? '—' : inSec > 0 ? `in ${mmss(inSec)}` : 'now'}
                    </div>
                  </div>
                </div>
                {g.reason && (
                  <div className="mt-2 flex items-center gap-1 text-sm capitalize text-neutral-500">
                    <ClockIcon className="h-4 w-4 shrink-0" /> {g.reason}
                  </div>
                )}
                <button
                  onClick={() => act(g.tableNumber, g.ids, startItem)}
                  disabled={pending.has(g.tableNumber)}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-fire/50 py-2.5 text-sm font-bold text-fire transition active:scale-[0.98] disabled:opacity-50"
                >
                  <PlayIcon className="h-4 w-4" /> Start now (override)
                </button>
              </div>
            );
          })}
        </Grid>
      </Section>
    </main>
  );
}

function Head({ group, siblings, stationId, nowMs, right }: { group: TableGroup; siblings: SiblingView[]; stationId: string; nowMs: number; right?: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-2xl font-bold leading-tight">Table {group.tableNumber}</span>
            <RefiredBadge count={group.refiredCount} />
          </div>
          <div className="mt-0.5 text-xs tabular-nums text-neutral-500">
            in {hhmm(group.receivedAt)} · {mmss(elapsedSeconds(group.receivedAt, nowMs))} ago
          </div>
          <ul className="mt-1.5 space-y-1 text-lg text-neutral-200">
            {group.dishes.map((d) => (
              <li key={d.name} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-neutral-600" />
                <span>
                  {d.count > 1 && <span className="font-black text-fire">{d.count}× </span>}
                  {d.name}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col items-end gap-1">
          {group.unmapped && <span className="rounded bg-warn px-2 py-1 text-xs font-black text-black">UNMAPPED</span>}
          {right}
        </div>
      </div>
      {siblings.length > 0 && (
        <div className="mt-2 border-t border-neutral-800 pt-2">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">Other kitchens</div>
          <div className="flex flex-wrap gap-1.5">
            {siblings.map((s, i) => (
              <span key={`${s.stationId}-${s.dishName}-${i}`} className={`rounded-md px-2 py-1 text-sm font-medium ${siblingClass(s.status)}`} title={`${s.stationId} · ${s.status}`}>
                <span className="capitalize opacity-70">{s.stationId}</span> {s.dishName}
                {s.status === 'READY' && <CheckCircleIcon className="ml-0.5 inline h-4 w-4 align-text-bottom" />}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ActionButton({ color, label, disabled, onClick }: { color: 'fire' | 'go'; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} disabled={disabled} className={`mt-4 w-full rounded-xl py-5 text-2xl font-black text-black transition active:scale-[0.98] disabled:opacity-50 ${color === 'fire' ? 'bg-fire' : 'bg-go'}`}>
      {label}
    </button>
  );
}

function Section({ title, count, highlight, dim, children }: { title: string; count: number; highlight?: boolean; dim?: boolean; children: React.ReactNode }) {
  return (
    <section className={`mb-6 rounded-2xl p-3 ${highlight ? 'bg-fire/5 ring-1 ring-fire/30' : ''} ${dim ? 'opacity-70' : ''}`}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-neutral-500">
        {title}
        <span className="rounded-full bg-neutral-800 px-2 py-0.5 text-neutral-300">{count}</span>
      </h2>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
}

function Card({ highlight, children }: { highlight?: boolean; children: React.ReactNode }) {
  return <div className={`rounded-2xl border border-neutral-800 bg-neutral-900 p-5 shadow-lg shadow-black/20 ${highlight ? 'ring-2 ring-fire' : ''}`}>{children}</div>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 text-neutral-500">{children}</p>;
}
