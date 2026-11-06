import { runMigrations } from '../db/migrate';
import { pool } from '../db/pool';

/**
 * Recreates the test database schema before the suite and applies migrations.
 * Runs against TEST_DATABASE_URL only (enforced by config.ts).
 */
export default async function globalSetup(): Promise<void> {

  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.USE_TEST_DB !== '1'
  ) {
    throw new Error('Test schema reset blocked: explicit test mode required.');
  }

  const testConnection = process.env.TEST_DATABASE_URL;
  const developmentConnection = process.env.DATABASE_URL;

  if (
    !testConnection ||
    !developmentConnection ||
    testConnection === developmentConnection
  ) {
    throw new Error('Test schema reset blocked: missing or overlapping database URLs.');
  }

  let target: URL;

  try {
    target = new URL(testConnection);
  } catch {
    throw new Error('Test schema reset blocked: invalid test database URL.');
  }

  if (
    target.protocol !== 'postgresql:' ||
    target.hostname !== '127.0.0.1' ||
    target.port !== '5432' ||
    target.username !== 'helpdesk_ticketing_test' ||
    target.pathname !== '/helpdesk_ticketing_test' ||
    !target.password ||
    target.search ||
    target.hash
  ) {
    throw new Error('Test schema reset blocked: unexpected connection target.');
  }

  const client = await pool.connect();
  try {
    const identity = await client.query<{
      db_name: string;
      role_name: string;
    }>(
      'SELECT current_database() AS db_name, current_user AS role_name'
    );

    if (
      identity.rows.length !== 1 ||
      identity.rows[0].db_name !== 'helpdesk_ticketing_test' ||
      identity.rows[0].role_name !== 'helpdesk_ticketing_test'
    ) {
      throw new Error('Test schema reset blocked: unexpected PostgreSQL identity.');
    }

    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    client.release();
  }
  await runMigrations();
  await pool.end();
}
