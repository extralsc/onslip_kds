import { ArrowPathIcon } from '@heroicons/react/24/solid';

/** Connection indicator — a soft dot, not an emoji. */
export function LiveDot({ connected }: { connected: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold">
      <span className={`h-2 w-2 rounded-full ${connected ? 'bg-go' : 'bg-neutral-500'}`} />
      <span className={connected ? 'text-go' : 'text-neutral-500'}>{connected ? 'live' : 'connecting'}</span>
    </span>
  );
}

/** Flags an order that was sent back to the kitchen (re-cooked). */
export function RefiredBadge({ count, className = '' }: { count: number; className?: string }) {
  if (!count) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md bg-warn/20 px-1.5 py-0.5 text-xs font-bold text-warn ${className}`}
      title={`Sent back to the kitchen ${count}×`}
    >
      <ArrowPathIcon className="h-3.5 w-3.5" />
      re-fired{count > 1 ? ` ×${count}` : ''}
    </span>
  );
}
