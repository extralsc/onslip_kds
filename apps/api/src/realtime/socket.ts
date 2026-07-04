import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { corsOrigin, type Env } from '../env.js';
import { passView, stationView } from '../views.js';
import type { Broadcaster } from './broadcaster.js';

/**
 * Socket.IO broadcaster: per-station rooms (`station:<id>`) + a `pass` room.
 * Screens are stateless — on connect a client gets a full snapshot, and on any
 * later change it gets the fresh state. A dropped-wifi screen just reloads.
 */
export class SocketBroadcaster implements Broadcaster {
  constructor(private readonly io: Server) {}

  toStation(stationId: string, event: string, payload: unknown): void {
    this.io.to(`station:${stationId}`).emit(event, payload);
  }

  toPass(event: string, payload: unknown): void {
    this.io.to('pass').emit(event, payload);
  }

  async close(): Promise<void> {
    await this.io.close();
  }
}

/**
 * Attach Socket.IO to the Fastify server's HTTP server. A client joins a room by
 * handshake query: `?station=<id>` for a station screen, `?role=pass` for the
 * pass view, and immediately receives its snapshot.
 */
export function attachRealtime(app: FastifyInstance, env: Env): SocketBroadcaster {
  const io = new Server(app.server, { cors: { origin: corsOrigin(env) } });

  io.on('connection', (socket) => {
    const { station, role } = socket.handshake.query;
    void (async () => {
      try {
        if (typeof station === 'string' && station) {
          await socket.join(`station:${station}`);
          socket.emit('station:state', { stationId: station, items: await stationView(station) });
        } else if (role === 'pass') {
          await socket.join('pass');
          socket.emit('pass:state', { orders: await passView() });
        }
      } catch (err) {
        app.log.error(err, 'failed to send realtime snapshot');
      }
    })();
  });

  return new SocketBroadcaster(io);
}
