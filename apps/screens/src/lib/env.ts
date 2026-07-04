/** Base URL of the KDS API (HTTP + WebSocket). */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8080';

/** The kitchen stations a pad can display (matches the pilot config). */
export const STATIONS = [
  { id: 'stoneoven', name: 'Stone oven' },
  { id: 'grill', name: 'Grill' },
  { id: 'pasta', name: 'Pasta station' },
  { id: 'cold', name: 'Cold kitchen' },
] as const;
