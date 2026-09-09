import { Client } from 'pg';
import type { ColumnOrField, ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName, parseConnectionUri, replaceUriDatabase } from '@shared/uri';
import { hostOf, portOf, withDatabase } from './config';
import { inferSqlType, quoteIdent, throwIfAborted, toJsonValue, type DbAdapter, type PrepareOpts, type StreamOpts, type WriteOpts } from './types';

const MAINTENANCE_DB = 'postgres';

/**
 * Builds a node-postgres client from connection config.
 *
 * @param cfg - Runtime connection config.
 * @returns Connected-ready pg Client.
 */
function clientOf(cfg: ConnectionConfig): Client {
  if (cfg.uri) {
    const parsed = parseConnectionUri('postgres', cfg.uri);
    const database = cfg.database || parsed?.database || MAINTENANCE_DB;
    return new Client({
      connectionString: replaceUriDatabase(cfg.uri, database),
      ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return new Client({
    host: hostOf(cfg),
    port: portOf(cfg, 5432),
    database: cfg.database || MAINTENANCE_DB,
    user: cfg.username,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
}

/**
 * Connects to the maintenance database so CREATE DATABASE / listing can run.
 *
 * @param cfg - Runtime connection config.
 * @returns Client aimed at `postgres`.
 */
function adminClient(cfg: ConnectionConfig): Client {
  return clientOf(withDatabase(cfg, MAINTENANCE_DB));
}

/**
 * PostgreSQL adapter using the `pg` driver (Neon, Supabase, RDS, Cockroach wire).
 */
export const postgresAdapter: DbAdapter = {
  id: 'postgres',
  label: 'PostgreSQL',
  family: 'sql',
  defaultPort: 5432,

  async test(cfg) {
    const client = clientOf(cfg);
    await client.connect();
    await client.query('SELECT 1');
    await client.end();
  },

  async introspect(cfg) {
    const client = clientOf(cfg);
    await client.connect();
    const result = await client.query<{
      schema: string;
      name: string;
      rows: string | number | null;
      size: string | number | null;
    }>(`
      SELECT n.nspname AS schema,
             c.relname AS name,
             COALESCE(c.reltuples, 0)::bigint AS rows,
             COALESCE(pg_total_relation_size(c.oid), 0) AS size
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY n.nspname, c.relname
    `);
    await client.end();
    return result.rows.map((row) => ({
      kind: 'table' as const,
      schema: row.schema,
      name: row.name,
      rows: Number(row.rows) || 0,
      sizeBytes: Number(row.size) || 0,
    }));
  },

  async readSchema(cfg, resource) {
    const client = clientOf(cfg);
    await client.connect();
    const result = await client.query<{ column_name: string; data_type: string; is_nullable: string }>(
      `SELECT column_name, data_type, is_nullable
       FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2
       ORDER BY ordinal_position`,
      [resource.schema ?? 'public', resource.name],
    );
    await client.end();
    return result.rows.map((r) => ({
      name: r.column_name,
      type: r.data_type,
      nullable: r.is_nullable === 'YES',
    }));
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      const table = `${quoteIdent(resource.schema ?? 'public')}.${quoteIdent(resource.name)}`;
      const result = await client.query(`SELECT * FROM ${table}`);
      for (const row of result.rows) {
        throwIfAborted(opts?.signal);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) {
          mapped[k] = toJsonValue(v);
        }
        yield mapped;
      }
    } finally {
      await client.end();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const client = clientOf(cfg);
    await client.connect();
    const schema = resource.schema ?? 'public';
    const table = `${quoteIdent(schema)}.${quoteIdent(resource.name)}`;
    try {
      if (opts.disableFk) {
        await client.query('SET session_replication_role = replica');
      }
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`);
      if (opts.dropExisting) {
        await client.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
      }
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns
          .map((c) => `${quoteIdent(c.name)} ${c.type || inferSqlType(null, 'postgres')}`)
          .join(', ');
        await client.query(`CREATE TABLE IF NOT EXISTS ${table} (${cols})`);
      }
    } finally {
      await client.end();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const client = clientOf(cfg);
    await client.connect();
    const table = `${quoteIdent(resource.schema ?? 'public')}.${quoteIdent(resource.name)}`;
    try {
      throwIfAborted(opts?.signal);
      if (opts?.disableFk) {
        await client.query('SET session_replication_role = replica');
      }
      const keys = Object.keys(rows[0]);
      const colList = keys.map((k) => quoteIdent(k)).join(', ');
      for (const row of rows) {
        throwIfAborted(opts?.signal);
        const values = keys.map((k) => serializePg(row[k]));
        const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
        await client.query(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`, values);
      }
      return { rowsWritten: rows.length };
    } finally {
      await client.end();
    }
  },

  async listDatabases(cfg) {
    const client = adminClient(cfg);
    await client.connect();
    try {
      const result = await client.query<{ datname: string }>(
        `SELECT datname FROM pg_database WHERE datallowconn = true ORDER BY datname`,
      );
      return result.rows.map((row) => row.datname);
    } finally {
      await client.end();
    }
  },

  async ensureDatabase(cfg, name) {
    const dbName = assertDatabaseName(name);
    const client = adminClient(cfg);
    await client.connect();
    try {
      const exists = await client.query<{ exists: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM pg_database WHERE datname = $1) AS exists`,
        [dbName],
      );
      if (exists.rows[0]?.exists) return;
      await client.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
    } finally {
      await client.end();
    }
  },
};

/**
 * Converts a JSON-mapped value into a pg parameter.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serializePg(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Ensures postgresAdapter is treated as implementing DbAdapter (unused type check).
 *
 * @param _adapter - Adapter instance.
 */
export function assertPostgres(_adapter: DbAdapter = postgresAdapter): void {
  void _adapter;
}
