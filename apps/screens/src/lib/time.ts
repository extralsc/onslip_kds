export const mmss = (seconds: number): string =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Whole seconds elapsed between an ISO timestamp and `nowMs`. */
export const elapsedSeconds = (fromIso: string | null, nowMs: number): number =>
  fromIso ? Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 1000)) : 0;
