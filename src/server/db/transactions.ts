import type pg from 'pg';

export async function withTransaction<T>(
  source: pg.Pool | pg.PoolClient,
  operation: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  // A caller holding a session advisory lock can reuse that idle client.
  // Only release clients acquired here. Each operation still has its own BEGIN.
  const client = 'release' in source ? source : await source.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    if (client !== source) client.release();
  }
}

export async function withUserTransaction<T>(
  pool: pg.Pool | pg.PoolClient,
  userId: string,
  operation: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return withTransaction(pool, async (client) => {
    // Transaction-local state cannot leak when this pooled connection returns.
    // The authenticated server-derived ID remains a query parameter.
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
    return operation(client);
  });
}
