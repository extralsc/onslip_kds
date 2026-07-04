/**
 * Base URL of the KDS API (HTTP + WebSocket). Empty = same origin: in dev the
 * Next server proxies the API + /socket.io to the backend (see next.config), and
 * in production Caddy does — so the browser only ever talks to its own origin.
 * Set an explicit URL only when pointing at a remote API.
 */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '';

/** The kitchen stations a pad can display (matches the pilot config). */
export const STATIONS = [
  { id: 'stoneoven', name: 'Stone oven' },
  { id: 'grill', name: 'Grill' },
  { id: 'pasta', name: 'Pasta station' },
  { id: 'cold', name: 'Cold kitchen' },
] as const;
