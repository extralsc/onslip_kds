'use client';

import { io, type Socket } from 'socket.io-client';
import { API_URL } from './env';

// Empty API_URL = same origin (behind Caddy) → connect to the current host.
const target = API_URL || undefined;

/** Connect a station screen to its room (receives station:state snapshots). */
export function connectStation(stationId: string): Socket {
  return io(target, { query: { station: stationId }, transports: ['websocket'] });
}

/** Connect the pass view to the pass room (receives pass:state snapshots). */
export function connectPass(): Socket {
  return io(target, { query: { role: 'pass' }, transports: ['websocket'] });
}
