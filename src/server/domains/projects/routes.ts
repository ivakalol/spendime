import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireAuthentication } from '../../middleware/authenticate.js';
import { inUserTransaction, requireRow } from '../../routes/helpers.js';
import { currencySchema, paginationSchema, positiveMoneySchema, uuidSchema } from '../../validation/common.js';
import { createProject, getProject, listProjectEntries, listProjects, setTransactionProject, updateProject } from './repository.js';

const projectFields = {
  name: z.string().trim().min(1).max(100),
  budget: positiveMoneySchema,
};
const createSchema = z.strictObject({ ...projectFields, currency: currencySchema });
const updateSchema = z.strictObject({ ...projectFields, isArchived: z.boolean() }).partial();
const linkSchema = z.strictObject({ projectId: uuidSchema.nullable() });

export function createProjectsRouter(pool: pg.Pool): Router {
  const router = Router();
  router.use(requireAuthentication(pool));

  router.get('/', async (request, response) => {
    const data = await inUserTransaction(pool, request, listProjects);
    response.json({ data });
  });
  router.post('/', async (request, response) => {
    const input = createSchema.parse(request.body);
    const data = await inUserTransaction(pool, request, (client, userId) => createProject(client, userId, input));
    response.status(201).json({ data });
  });
  router.get('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const data = await inUserTransaction(pool, request, async client => requireRow(await getProject(client, id)));
    response.json({ data });
  });
  router.patch('/:id', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const input = updateSchema.parse(request.body);
    const data = await inUserTransaction(pool, request, client => updateProject(client, id, input));
    response.json({ data });
  });
  router.get('/:id/entries', async (request, response) => {
    const id = uuidSchema.parse(request.params.id);
    const { limit, offset } = paginationSchema.parse(request.query);
    const data = await inUserTransaction(pool, request, async client => {
      requireRow((await client.query('SELECT id FROM projects WHERE id = $1', [id])).rows[0]);
      return listProjectEntries(client, id, limit, offset);
    });
    response.json({ data });
  });
  router.put('/transactions/:transactionId', async (request, response) => {
    const transactionId = uuidSchema.parse(request.params.transactionId);
    const { projectId } = linkSchema.parse(request.body);
    await inUserTransaction(pool, request, (client, userId) => setTransactionProject(client, userId, transactionId, projectId));
    response.status(204).send();
  });
  return router;
}
