import type { DbEngine } from '@shared/types';
import { elasticsearchAdapter } from './elasticsearch';
import { duckdbAdapter } from './duckdb';
import { mongodbAdapter } from './mongodb';
import { mssqlAdapter } from './mssql';
import { mysqlAdapter } from './mysql';
import { postgresAdapter } from './postgres';
import { redisAdapter } from './redis';
import { sqliteAdapter } from './sqlite';
import type { DbAdapter } from './types';

const adapters: DbAdapter[] = [
  postgresAdapter,
  mysqlAdapter,
  sqliteAdapter,
  mongodbAdapter,
  mssqlAdapter,
  redisAdapter,
  elasticsearchAdapter,
  duckdbAdapter,
];

const byId = new Map<DbEngine, DbAdapter>(adapters.map((a) => [a.id, a]));

/**
 * Resolves a database adapter by engine id.
 *
 * @param engine - Engine identifier from the UI.
 * @returns Matching adapter.
 * @throws When the engine is not registered.
 */
export function getAdapter(engine: DbEngine): DbAdapter {
  const adapter = byId.get(engine);
  if (!adapter) {
    throw new Error(`No adapter registered for engine "${engine}"`);
  }
  return adapter;
}

/**
 * Lists every registered adapter.
 *
 * @returns Adapter instances.
 */
export function listAdapters(): DbAdapter[] {
  return adapters;
}
