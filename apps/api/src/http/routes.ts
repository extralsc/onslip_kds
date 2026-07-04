import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IngestionService } from '../services/ingestion-service.js';
import type { StatusService } from '../services/status-service.js';
import { passView, stationView } from '../views.js';
import { HttpError } from '../lib/errors.js';

export interface RouteDeps {
  ingestion: IngestionService;
  status: StatusService;
}

/** Manual/webhook order payload (an Onslip order shape). */
const OrderBody = z
  .object({
    id: z.union([z.number(), z.string()]).optional(),
    name: z.string().optional(),
    state: z.string().optional(),
    created: z.string().optional(),
    tags: z.array(z.string()).optional(),
    items: z
      .array(
        z
          .object({
            'product-name': z.string().optional(),
            'product-group': z.number().optional(),
            quantity: z.number().optional(),
            comment: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

const IdParams = z.object({ id: z.string().min(1) });
const TableParams = z.object({ table: z.string().min(1) });

export function registerApiRoutes(app: FastifyInstance, deps: RouteDeps): void {
  // Manual/webhook order intake (the poller is the primary path).
  app.post('/orders', async (req) => {
    const parsed = OrderBody.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'invalid_body', 'invalid order payload');
    return deps.ingestion.ingestOnslipOrder(parsed.data);
  });

  app.post('/items/:id/start', async (req) => {
    const { id } = IdParams.parse(req.params);
    return deps.status.startItem(id);
  });

  app.post('/items/:id/ready', async (req) => {
    const { id } = IdParams.parse(req.params);
    return deps.status.readyItem(id);
  });

  app.post('/tables/:table/served', async (req) => {
    const { table } = TableParams.parse(req.params);
    return deps.status.serveTable(table);
  });

  app.get('/stations/:id/state', async (req) => {
    const { id } = IdParams.parse(req.params);
    return { stationId: id, items: await stationView(id) };
  });

  app.get('/pass/state', async () => ({ orders: await passView() }));
}
