import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireAuthentication } from '../../middleware/authenticate.js';
import { inUserTransaction } from '../../routes/helpers.js';
import { paginationSchema, uuidSchema } from '../../validation/common.js';
import { createEvent, getEventSpending, listEventEntries, listEvents, renameEvent, setTransactionEvent } from './repository.js';

const nameSchema = z.strictObject({ name: z.string().trim().min(1).max(100) });
const linkSchema = z.strictObject({ eventId: uuidSchema.nullable() });

export function createEventsRouter(pool: pg.Pool): Router {
  const router = Router();
  router.use(requireAuthentication(pool));
  router.get('/', async (request, response) => {
    const data = await inUserTransaction(pool, request, listEvents);
    response.json({ data });
  });
  router.post('/', async (request, response) => {
    const { name } = nameSchema.parse(request.body);
    const data = await inUserTransaction(pool, request, (client, userId) => createEvent(client, userId, name));
    response.status(201).json({ data });
  });
  router.get('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const data = await inUserTransaction(pool, request, client => getEventSpending(client, id));
    response.json({ data });
  });
  router.patch('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const { name } = nameSchema.parse(request.body);
    const data = await inUserTransaction(pool, request, client => renameEvent(client, id, name));
    response.json({ data });
  });
  router.get('/:id/entries', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const { limit, offset } = paginationSchema.parse(request.query);
    const data = await inUserTransaction(pool, request, client => listEventEntries(client, id, limit, offset));
    response.json({ data });
  });
  router.put('/transactions/:transactionId', async (request, response) => {
    const transactionId = uuidSchema.parse(request.params.transactionId);
    const { eventId } = linkSchema.parse(request.body);
    await inUserTransaction(pool, request, (client, userId) => setTransactionEvent(client, userId, transactionId, eventId));
    response.status(204).send();
  });
  return router;
}
