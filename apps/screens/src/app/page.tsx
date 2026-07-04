import Link from 'next/link';
import { STATIONS } from '@/lib/env';

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-8 p-8">
      <header>
        <h1 className="text-3xl font-bold">Onslip KDS</h1>
        <p className="text-neutral-400">Pick a screen for this pad.</p>
      </header>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
          Station screens
        </h2>
        <div className="grid grid-cols-2 gap-4">
          {STATIONS.map((s) => (
            <Link
              key={s.id}
              href={`/station/${s.id}`}
              className="rounded-xl bg-neutral-900 p-6 text-xl font-semibold ring-1 ring-neutral-800 hover:bg-neutral-800"
            >
              {s.name}
            </Link>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-neutral-500">
          Pass
        </h2>
        <Link
          href="/pass"
          className="block rounded-xl bg-neutral-900 p-6 text-xl font-semibold ring-1 ring-neutral-800 hover:bg-neutral-800"
        >
          Pass / expo
        </Link>
      </section>
    </main>
  );
}
