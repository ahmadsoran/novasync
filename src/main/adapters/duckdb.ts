import { promisify } from 'node:util';
import type { ConnectionConfig } from '@shared/types';
import {
  inferSqlType,
  quoteIdent,
  throwIfAborted,
  toJsonValue,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

type DuckDbModule = typeof import('duckdb');

/**
 * Lazy-loads the DuckDB native addon so a failed Electron rebuild does not
 * crash the rest of the app at import time.
 *
 * @returns The duckdb module.
 * @throws When the native binding is missing or built for the wrong ABI.
 */
function loadDuckDb(): DuckDbModule {
  try {
    // Native addon is optional; other engines keep working if this require fails.
    return require('duckdb') as DuckDbModule;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `DuckDB native addon is unavailable in this Electron build. Use SQLite as a local target, or rebuild duckdb for Electron. (${detail})`,
    );
  }
}

/**
 * Resolves the DuckDB file path (or `:memory:`).
 *
 * @param cfg - Runtime connection config.
 * @returns Database file path.
 */
function fileOf(cfg: ConnectionConfig): string {
  return cfg.filePath || cfg.database || cfg.host || ':memory:';
}

/**
 * Opens a DuckDB database and returns a promisified connection.
 *
 * @param cfg - Runtime connection config.
 * @returns Database handle plus all/run helpers.
 */
function open(cfg: ConnectionConfig): {
  db: InstanceType<DuckDbModule['Database']>;
  all: (sql: string, ...params: unknown[]) => Promise<Record<string, unknown>[]>;
  run: (sql: string, ...params: unknown[]) => Promise<void>;
  close: () => Promise<void>;
} {
  const duckdb = loadDuckDb();
  const db = new duckdb.Database(fileOf(cfg));
  const conn = db.connect();
  const all = promisify(conn.all.bind(conn)) as (
    sql: string,
    ...params: unknown[]
  ) => Promise<Record<string, unknown>[]>;
  const run = promisify(conn.run.bind(conn)) as (sql: string, ...params: unknown[]) => Promise<void>;
  const close = promisify(db.close.bind(db)) as () => Promise<void>;
  return { db, all, run, close };
}

type DuckHandle = ReturnType<typeof open>;

/**
 * Multi-row INSERT on an open DuckDB connection.
 *
 * @param run - Promisified run helper.
 * @param table - Quoted table identifier.
 * @param rows - Batch to insert.
 * @param signal - Optional abort signal.
 */
async function insertDuckBatch(
  run: DuckHandle['run'],
  table: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): Promise<void> {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const colList = keys.map((k) => quoteIdent(k)).join(', ');
  const rowPh = `(${keys.map(() => '?').join(', ')})`;
  const chunkSize = Math.max(1, Math.floor(500 / Math.max(keys.length, 1)));
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    throwIfAborted(signal);
    const chunk = rows.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => rowPh).join(', ');
    const values = chunk.flatMap((row) => keys.map((k) => serialize(row[k])));
    await run(`INSERT INTO ${table} (${colList}) VALUES ${placeholders}`, ...values);
  }
}

/**
 * DuckDB adapter for local analytics targets.
 */
export const duckdbAdapter: DbAdapter = {
  id: 'duckdb',
  label: 'DuckDB',
  family: 'sql',

  async test(cfg) {
    const { all, close } = open(cfg);
    await all('SELECT 1');
    await close();
  },

  async introspect(cfg) {
    const { all, close } = open(cfg);
    try {
      const tables = await all(
        `SELECT table_schema AS schema, table_name AS name
         FROM information_schema.tables
         WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('information_schema', 'pg_catalog')
         ORDER BY table_schema, table_name`,
      );
      const resources = [];
      for (const t of tables) {
        const schema = String(t.schema ?? 'main');
        const name = String(t.name);
        const countRows = await all(`SELECT COUNT(*) AS c FROM ${quoteIdent(schema)}.${quoteIdent(name)}`);
        resources.push({
          kind: 'table' as const,
          schema,
          name,
          rows: Number(countRows[0]?.c ?? 0),
        });
      }
      return resources;
    } finally {
      await close();
    }
  },

  async readSchema(cfg, resource) {
    const { all, close } = open(cfg);
    try {
      const cols = await all(
        `SELECT column_name AS name, data_type AS type, is_nullable AS nullable
         FROM information_schema.columns
         WHERE table_schema = ? AND table_name = ?
         ORDER BY ordinal_position`,
        resource.schema ?? 'main',
        resource.name,
      );
      return cols.map((c) => ({
        name: String(c.name),
        type: String(c.type),
        nullable: String(c.nullable) !== 'NO',
      }));
    } finally {
      await close();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const { all, close } = open(cfg);
    try {
      const table = `${quoteIdent(resource.schema ?? 'main')}.${quoteIdent(resource.name)}`;
      const rows = await all(`SELECT * FROM ${table}`);
      for (const row of rows) {
        throwIfAborted(opts?.signal);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    } finally {
      await close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const { run, close } = open(cfg);
    const schema = resource.schema ?? 'main';
    const table = `${quoteIdent(schema)}.${quoteIdent(resource.name)}`;
    try {
      await run(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`);
      if (opts.dropExisting) await run(`DROP TABLE IF EXISTS ${table}`);
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns
          .map((c) => `${quoteIdent(c.name)} ${c.type || inferSqlType(null, 'duckdb')}`)
          .join(', ');
        await run(`CREATE TABLE IF NOT EXISTS ${table} (${cols})`);
      }
    } finally {
      await close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const { run, close } = open(cfg);
    const table = `${quoteIdent(resource.schema ?? 'main')}.${quoteIdent(resource.name)}`;
    try {
      throwIfAborted(opts?.signal);
      await insertDuckBatch(run, table, rows, opts?.signal);
      return { rowsWritten: rows.length };
    } finally {
      await close();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const handle = open(cfg);
    const table = `${quoteIdent(resource.schema ?? 'main')}.${quoteIdent(resource.name)}`;
    try {
      await handle.run('BEGIN TRANSACTION');
      let finished = false;
      const session: LoadSession = {
        method: 'batched INSERT',
        async writeBatch(rows) {
          throwIfAborted(opts.signal);
          await insertDuckBatch(handle.run, table, rows, opts.signal);
          return { rowsWritten: rows.length };
        },
        async finish() {
          if (finished) return;
          finished = true;
          await handle.run('COMMIT');
          await handle.close();
        },
        async abort() {
          if (finished) return;
          finished = true;
          await handle.run('ROLLBACK').catch(() => undefined);
          await handle.close().catch(() => undefined);
        },
      };
      return session;
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  },
};

/**
 * Converts JSON-mapped values for DuckDB parameters.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serialize(value: unknown): unknown {
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value ?? null;
}
