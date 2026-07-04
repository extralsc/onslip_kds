'use client';

import { io, type Socket } from 'socket.io-client';
import { API_URL } from './env';

/** Connect a station screen to its room (receives station:state snapshots). */
export function connectStation(stationId: string): Socket {
  return io(API_URL, { query: { station: stationId }, transports: ['websocket'] });
}

/** Connect the pass view to the pass room (receives pass:state snapshots). */
export function connectPass(): Socket {
  return io(API_URL, { query: { role: 'pass' }, transports: ['websocket'] });
}
