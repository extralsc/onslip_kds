export const mmss = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Whole seconds elapsed between an ISO timestamp and `nowMs`. */
export const elapsedSeconds = (fromIso: string | null, nowMs: number): number =>
  fromIso ? Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 1000)) : 0;

/** Wall-clock HH:MM for an ISO timestamp (when the order came in). */
export const hhmm = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
