'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon } from '@heroicons/react/20/solid';
import { getSettings, updateDish, updateStation } from '@/lib/api';
import type { DishSettingView, SettingsState } from '@/lib/types';

/** Inline number editor — saves on blur / Enter when the value changed. */
function NumberField({
  value,
  onSave,
  suffix,
  step = 1,
  min = 0,
  width = 'w-16',
  placeholder,
}: {
  value: number | null;
  onSave: (n: number | null) => void;
  suffix?: string;
  step?: number;
  min?: number;
  width?: string;
  placeholder?: string;
}) {
  const [v, setV] = useState(value == null ? '' : String(value));
  useEffect(() => setV(value == null ? '' : String(value)), [value]);
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        value={v}
        step={step}
        min={min}
        placeholder={placeholder}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        onBlur={() => {
          if (v === '') return onSave(null);
          const n = Number(v);
          if (!Number.isNaN(n) && n !== value) onSave(n);
        }}
        className={`${width} rounded-md border border-neutral-700 bg-neutral-950 px-2 py-1 text-right tabular-nums outline-none focus:border-fire`}
      />
      {suffix && <span className="text-neutral-500">{suffix}</span>}
    </span>
  );
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-xs font-bold transition ${
        on ? 'bg-go/20 text-go' : 'bg-neutral-800 text-neutral-500'
      }`}
    >
      {on ? 'on' : 'off'}
    </button>
  );
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsState | null>(null);

  const refresh = useCallback(() => {
    getSettings()
      .then(setData)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const saveStation = async (id: string, changes: Parameters<typeof updateStation>[1]) => {
    await updateStation(id, changes).catch(() => {});
    refresh();
  };
  const saveDish = async (id: string, changes: Parameters<typeof updateDish>[1]) => {
    await updateDish(id, changes).catch(() => {});
    refresh();
  };

  if (!data) return <main className="p-6 text-neutral-500">Loading settings…</main>;

  const byStation = new Map<string, DishSettingView[]>();
  for (const d of data.dishes) {
    const a = byStation.get(d.stationId) ?? [];
    a.push(d);
    byStation.set(d.stationId, a);
  }

  return (
    <main className="mx-auto min-h-screen max-w-4xl p-4 pb-16">
      <header className="mb-5 flex items-center justify-between">
        <h1 className="text-3xl font-black tracking-tight">Settings</h1>
        <div className="flex items-center gap-3 text-sm">
          {data.config && (
            <span className="text-neutral-500">config v{data.config.version}</span>
          )}
          <Link href="/pass" className="inline-flex items-center gap-1 text-neutral-400 hover:text-neutral-200">
            <ArrowLeftIcon className="h-4 w-4" /> Pass
          </Link>
        </div>
      </header>

      {/* Stations */}
      <section className="mb-8">
        <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-neutral-500">Stations</h2>
        <div className="overflow-hidden rounded-2xl border border-neutral-800">
          <table className="w-full text-sm">
            <thead className="bg-neutral-900 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Station</th>
                <th className="px-4 py-2 font-semibold">Dishes</th>
                <th className="px-4 py-2 font-semibold">Capacity</th>
                <th className="px-4 py-2 font-semibold">Active</th>
              </tr>
            </thead>
            <tbody>
              {data.stations.map((s) => (
                <tr key={s.id} className="border-t border-neutral-800">
                  <td className="px-4 py-3">
                    <div className="font-bold capitalize">{s.name}</div>
                    <div className="text-xs text-neutral-500">{s.id}</div>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-neutral-400">{s.dishCount}</td>
                  <td className="px-4 py-3">
                    <NumberField
                      value={s.capacity}
                      min={1}
                      placeholder="∞"
                      suffix="slots"
                      onSave={(n) => saveStation(s.id, { capacity: n })}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Toggle on={s.active} onClick={() => saveStation(s.id, { active: !s.active })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Capacity = how many of this station&apos;s dishes can cook at once (drives batching). Blank = unlimited.
        </p>
      </section>

      {/* Cooking times per dish */}
      <section>
        <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-neutral-500">
          Cooking times &amp; batching
        </h2>
        <div className="space-y-5">
          {[...byStation.entries()].map(([stationId, dishes]) => (
            <div key={stationId} className="overflow-hidden rounded-2xl border border-neutral-800">
              <div className="bg-neutral-900 px-4 py-2 text-sm font-bold capitalize">{stationId}</div>
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-1.5 font-semibold">Dish</th>
                    <th className="px-4 py-1.5 font-semibold">Cook time</th>
                    <th className="px-4 py-1.5 font-semibold">Batch</th>
                    <th className="px-4 py-1.5 font-semibold">Max / batch</th>
                  </tr>
                </thead>
                <tbody>
                  {dishes.map((d) => (
                    <tr key={d.id} className="border-t border-neutral-800">
                      <td className="px-4 py-2.5">
                        {d.name}
                        {d.source === 'fallback' && (
                          <span className="ml-2 rounded bg-warn/20 px-1.5 py-0.5 text-xs text-warn">
                            unmapped
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <NumberField
                          value={Math.round((d.prepSeconds / 60) * 10) / 10}
                          step={0.5}
                          suffix="min"
                          onSave={(n) => saveDish(d.id, { prepSeconds: Math.round((n ?? 0) * 60) })}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <Toggle on={d.canBatch} onClick={() => saveDish(d.id, { canBatch: !d.canBatch })} />
                      </td>
                      <td className="px-4 py-2.5">
                        <NumberField
                          value={d.maxBatch}
                          min={1}
                          width="w-14"
                          onSave={(n) => saveDish(d.id, { maxBatch: Math.max(1, n ?? 1) })}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
