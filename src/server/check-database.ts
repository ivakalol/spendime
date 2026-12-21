import { loadConfig } from './config.js';
import { assertSafeRuntimeRole, createPool } from './db/pool.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl, 1);
try {
  await assertSafeRuntimeRole(pool);
  await pool.query('SELECT income_months, recurring_due_on FROM transactions LIMIT 0');
  console.log('Database runtime role and protected-table RLS checks passed.');
} catch {
  console.error('Database preflight failed. Check connectivity, runtime role and required schema/RLS.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
