/**
 * Transport-agnostic fan-out to the screens. The ingestion/status services call
 * this; the Socket.IO layer implements it with per-station rooms + a pass room.
 * A recording implementation backs the tests.
 */
export interface Broadcaster {
  toStation(stationId: string, event: string, payload: unknown): void;
  toPass(event: string, payload: unknown): void;
}

export class RecordingBroadcaster implements Broadcaster {
  readonly station: { stationId: string; event: string; payload: unknown }[] = [];
  readonly pass: { event: string; payload: unknown }[] = [];

  toStation(stationId: string, event: string, payload: unknown): void {
    this.station.push({ stationId, event, payload });
  }

  toPass(event: string, payload: unknown): void {
    this.pass.push({ event, payload });
  }
}

/** Discards everything — used when no screens are connected / in scripts. */
export class NullBroadcaster implements Broadcaster {
  toStation(): void {}
  toPass(): void {}
}
