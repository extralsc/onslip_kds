'use client';

import { io, type Socket } from 'socket.io-client';
import { API_URL } from './env';

// Empty API_URL = same origin (behind Caddy) → connect to the current host.
const target = API_URL || undefined;

// Default transports: start on HTTP polling, then upgrade to WebSocket when the
// connection is healthy. Forcing websocket-only has no fallback and fails hard
// through the WSL2/Windows localhost bridge or a dev-server reload.
export function connectStation(stationId: string): Socket {
  return io(target, { query: { station: stationId } });
}

/** Connect the pass view to the pass room (receives pass:state snapshots). */
export function connectPass(): Socket {
  return io(target, { query: { role: 'pass' } });
}
