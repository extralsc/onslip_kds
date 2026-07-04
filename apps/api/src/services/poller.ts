import type { KitchenTicket } from '@kds/core';
import type { IngestResult } from './ingestion-service.js';
import type { OrderSource } from './order-source.js';

/** Anything that can ingest a kitchen ticket (IngestionService satisfies this). */
export interface TicketIngester {
  ingestTicket(ticket: KitchenTicket): Promise<IngestResult>;
}

export interface PollResult {
  ingested: number;
  duplicate: number;
  skipped: number;
}

/**
 * Polls an OrderSource on an interval and feeds every ticket to the ingester.
 * Ingestion is idempotent (dedupe on order id), so re-polling the same orders is
 * safe. Overlapping ticks are skipped so a slow poll never stacks up.
 */
export class Poller {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly source: OrderSource,
    private readonly ingester: TicketIngester,
    private readonly intervalMs: number,
    private readonly onResult?: (result: PollResult) => void,
  ) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<PollResult> {
    if (this.busy) return { ingested: 0, duplicate: 0, skipped: 0 };
    this.busy = true;
    try {
      const tickets = await this.source.poll();
      const result: PollResult = { ingested: 0, duplicate: 0, skipped: 0 };
      for (const ticket of tickets) {
        const res = await this.ingester.ingestTicket(ticket);
        if (res.status === 'ingested') result.ingested++;
        else if (res.status === 'duplicate') result.duplicate++;
        else result.skipped++;
      }
      this.onResult?.(result);
      return result;
    } finally {
      this.busy = false;
    }
  }
}
