import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IngestionService } from '../services/ingestion-service.js';
import type { StatusService } from '../services/status-service.js';
import type { SchedulerService } from '../services/scheduler-service.js';
import { historyView, passView, settingsView, stationState } from '../views.js';
import * as repo from '../db/repositories.js';
import { HttpError } from '../lib/errors.js';

export interface RouteDeps {
  ingestion: IngestionService;
  status: StatusService;
  scheduler: SchedulerService;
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
    const result = await deps.ingestion.ingestOnslipOrder(parsed.data);
    await deps.scheduler.replan();
    return result;
  });

  app.post('/items/:id/start', async (req) => {
    const { id } = IdParams.parse(req.params);
    const result = await deps.status.startItem(id);
    await deps.scheduler.replan();
    return result;
  });

  app.post('/items/:id/unready', async (req) => {
    const { id } = IdParams.parse(req.params);
    const result = await deps.status.unreadyItem(id);
    await deps.scheduler.replan();
    return result;
  });

  app.post('/items/:id/ready', async (req) => {
    const { id } = IdParams.parse(req.params);
    const result = await deps.status.readyItem(id);
    await deps.scheduler.replan();
    return result;
  });

  app.post('/tables/:table/served', async (req) => {
    const { table } = TableParams.parse(req.params);
    const result = await deps.status.serveTable(table);
    await deps.scheduler.replan();
    return result;
  });

  app.get('/stations/:id/state', async (req) => {
    const { id } = IdParams.parse(req.params);
    return stationState(id);
  });

  app.get('/pass/state', async () => ({ orders: await passView() }));

  app.get('/history', async () => ({ orders: await historyView(50) }));

  // ---- Settings: stations + dish catalog (cooking times) ----
  app.get('/settings', async () => settingsView());

  const StationPatch = z.object({
    name: z.string().min(1).optional(),
    capacity: z.number().int().min(1).nullable().optional(),
    active: z.boolean().optional(),
  });
  app.patch('/stations/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const patch = StationPatch.parse(req.body);
    const station = await repo.updateStationSettings(id, patch);
    await deps.scheduler.replan();
    return station;
  });

  const DishPatch = z.object({
    prepSeconds: z.number().int().min(0).optional(),
    canBatch: z.boolean().optional(),
    maxBatch: z.number().int().min(1).optional(),
    holdWarmSeconds: z.number().int().min(0).optional(),
    stationId: z.string().min(1).optional(),
  });
  app.patch('/dishes/:id', async (req) => {
    const { id } = IdParams.parse(req.params);
    const patch = DishPatch.parse(req.body);
    const dish = await repo.updateDishSettings(id, patch);
    await deps.scheduler.replan(); // prep times / capacity affect planning
    return dish;
  });

  // Undo a serve — put the order back on the pass (food stays cooked).
  app.post('/orders/:id/reopen', async (req) => {
    const { id } = IdParams.parse(req.params);
    const result = await deps.status.reopenOrder(id);
    await deps.scheduler.replan();
    return result;
  });

  // Send an order back to the kitchen to be re-cooked (reappears on the KDS).
  app.post('/orders/:id/refire', async (req) => {
    const { id } = IdParams.parse(req.params);
    const order = await repo.getOrder(id);
    if (!order) throw new HttpError(404, 'order_not_found', `order ${id} not found`);
    await repo.refireOrder(id);
    await repo.appendEvent({ type: 'REFIRED', data: { orderId: id, table: order.tableNumber } });
    await deps.scheduler.replan();
    return { refired: true };
  });
}
