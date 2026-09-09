import sql from 'mssql';
import type { ConnectionConfig } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf, withDatabase } from './config';
import {
  inferSqlType,
  throwIfAborted,
  toJsonValue,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

const MAINTENANCE_DB = 'master';

/**
 * Quotes a SQL Server identifier with brackets.
 *
 * @param ident - Database, schema, or table name.
 * @returns Bracket-quoted identifier.
 */
function quoteMssql(ident: string): string {
  return `[${ident.replaceAll(']', ']]')}]`;
}

/**
 * Quoted schema.table using SQL Server brackets.
 *
 * @param resource - Table resource.
 * @returns `[schema].[table]`.
 */
function tableSql(resource: { schema?: string; name: string }): string {
  return `${quoteMssql(resource.schema ?? 'dbo')}.${quoteMssql(resource.name)}`;
}

/**
 * SQL Server allows at most 2100 parameters per RPC. Chunk so multi-row INSERT stays legal.
 *
 * @param columnCount - Columns per row.
 * @returns Max rows per INSERT statement.
 */
function mssqlChunkSize(columnCount: number): number {
  if (columnCount <= 0) return 1;
  return Math.max(1, Math.floor(2000 / columnCount));
}

/**
 * Inserts rows with multi-value INSERT on an open pool, chunked for the 2100-parameter cap.
 *
 * @param pool - Open mssql pool.
 * @param table - Quoted table identifier.
 * @param rows - Batch to insert.
 * @param signal - Optional abort signal.
 */
async function insertMssqlBatch(
  pool: sql.ConnectionPool,
  table: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): Promise<void> {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const colList = keys.map((k) => quoteMssql(k)).join(', ');
  const chunkSize = mssqlChunkSize(keys.length);
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    throwIfAborted(signal);
    const chunk = rows.slice(offset, offset + chunkSize);
    const req = pool.request();
    const tuples: string[] = [];
    let i = 0;
    for (const row of chunk) {
      const placeholders: string[] = [];
      for (const key of keys) {
        const param = `p${i}`;
        req.input(param, serialize(row[key]));
        placeholders.push(`@${param}`);
        i += 1;
      }
      tuples.push(`(${placeholders.join(', ')})`);
    }
    await req.query(`INSERT INTO ${table} (${colList}) VALUES ${tuples.join(', ')}`);
  }
}

/**
 * Builds a mssql connection pool config.
 *
 * @param cfg - Runtime connection config.
 * @returns tedious/mssql config object.
 */
function poolConfig(cfg: ConnectionConfig): sql.config {
  if (cfg.uri) {
    return { ...( { connectionString: cfg.uri } as unknown as sql.config ) };
  }
  return {
    server: hostOf(cfg),
    port: portOf(cfg, 1433),
    database: cfg.database || MAINTENANCE_DB,
    user: cfg.username,
    password: cfg.password,
    options: {
      encrypt: cfg.ssl,
      trustServerCertificate: true,
    },
  };
}

/**
 * Microsoft SQL Server adapter.
 */
export const mssqlAdapter: DbAdapter = {
  id: 'mssql',
  label: 'SQL Server',
  family: 'sql',
  defaultPort: 1433,

  async test(cfg) {
    const pool = await sql.connect(poolConfig(cfg));
    await pool.request().query('SELECT 1 AS ok');
    await pool.close();
  },

  async introspect(cfg) {
    const pool = await sql.connect(poolConfig(cfg));
    const result = await pool.request().query<{ schema_name: string; name: string; row_count: number }>(`
      SELECT s.name AS schema_name, t.name AS name, SUM(p.rows) AS row_count
      FROM sys.tables t
      JOIN sys.schemas s ON s.schema_id = t.schema_id
      JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
      GROUP BY s.name, t.name
      ORDER BY s.name, t.name
    `);
    await pool.close();
    return result.recordset.map((r) => ({
      kind: 'table' as const,
      schema: r.schema_name,
      name: r.name,
      rows: Number(r.row_count) || 0,
    }));
  },

  async readSchema(cfg, resource) {
    const pool = await sql.connect(poolConfig(cfg));
    const result = await pool
      .request()
      .input('schema', resource.schema ?? 'dbo')
      .input('name', resource.name)
      .query<{ name: string; type: string; nullable: boolean }>(`
        SELECT c.name AS name, ty.name AS type, c.is_nullable AS nullable
        FROM sys.columns c
        JOIN sys.tables t ON t.object_id = c.object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        JOIN sys.types ty ON ty.user_type_id = c.user_type_id
        WHERE s.name = @schema AND t.name = @name
        ORDER BY c.column_id
      `);
    await pool.close();
    return result.recordset.map((r) => ({ name: r.name, type: r.type, nullable: Boolean(r.nullable) }));
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    const table = tableSql(resource);
    const request = pool.request();
    request.stream = true;
    const pending: Record<string, unknown>[] = [];
    let done = false;
    let error: unknown;
    let notify: (() => void) | undefined;

    request.on('row', (row: Record<string, unknown>) => {
      pending.push(row);
      if (pending.length > 2000) request.pause();
      notify?.();
    });
    request.on('error', (err: Error) => {
      error = err;
      notify?.();
    });
    request.on('done', () => {
      done = true;
      notify?.();
    });
    void request.query(`SELECT * FROM ${table}`);

    try {
      while (true) {
        throwIfAborted(opts?.signal);
        if (error) throw error;
        if (pending.length) {
          const row = pending.shift()!;
          if (pending.length < 500) request.resume();
          const mapped: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
          yield mapped;
          continue;
        }
        if (done) return;
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      try {
        request.cancel();
      } catch {
        // Query already finished.
      }
      await pool.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    const schema = resource.schema ?? 'dbo';
    const table = tableSql(resource);
    try {
      if (opts.disableFk) await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
      await pool.request().query(`IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = '${schema.replaceAll("'", "''")}') EXEC('CREATE SCHEMA ${quoteMssql(schema)}')`);
      if (opts.dropExisting) {
        await pool.request().query(`IF OBJECT_ID('${schema.replaceAll("'", "''")}.${resource.name.replaceAll("'", "''")}', 'U') IS NOT NULL DROP TABLE ${table}`);
      }
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns
          .map((c) => `${quoteMssql(c.name)} ${c.type || inferSqlType(null, 'mssql')}`)
          .join(', ');
        await pool.request().query(`IF OBJECT_ID('${schema.replaceAll("'", "''")}.${resource.name.replaceAll("'", "''")}', 'U') IS NULL CREATE TABLE ${table} (${cols})`);
      }
    } finally {
      await pool.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const pool = await sql.connect(poolConfig(cfg));
    try {
      throwIfAborted(opts?.signal);
      await insertMssqlBatch(pool, tableSql(resource), rows, opts?.signal);
      return { rowsWritten: rows.length };
    } finally {
      await pool.close();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    const table = tableSql(resource);
    try {
      if (opts.disableFk) {
        await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
      }
      await pool.request().query('BEGIN TRANSACTION');
      let finished = false;
      const session: LoadSession = {
        method: 'batched INSERT',
        async writeBatch(rows) {
          throwIfAborted(opts.signal);
          await insertMssqlBatch(pool, table, rows, opts.signal);
          return { rowsWritten: rows.length };
        },
        async finish() {
          if (finished) return;
          finished = true;
          await pool.request().query('COMMIT');
          await pool.close();
        },
        async abort() {
          if (finished) return;
          finished = true;
          await pool.request().query('ROLLBACK').catch(() => undefined);
          await pool.close().catch(() => undefined);
        },
      };
      return session;
    } catch (error) {
      await pool.close().catch(() => undefined);
      throw error;
    }
  },

  async listDatabases(cfg) {
    const pool = await sql.connect(poolConfig(withDatabase(cfg, MAINTENANCE_DB)));
    try {
      const result = await pool.request().query<{ name: string }>(
        `SELECT name FROM sys.databases ORDER BY name`,
      );
      return result.recordset.map((row) => row.name);
    } finally {
      await pool.close();
    }
  },

  async ensureDatabase(cfg, name) {
    const dbName = assertDatabaseName(name);
    const pool = await sql.connect(poolConfig(withDatabase(cfg, MAINTENANCE_DB)));
    try {
      const escaped = dbName.replaceAll("'", "''");
      await pool
        .request()
        .query(
          `IF DB_ID(N'${escaped}') IS NULL CREATE DATABASE ${quoteMssql(dbName)}`,
        );
    } finally {
      await pool.close();
    }
  },
};

/**
 * Converts JSON-mapped values for mssql parameters.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serialize(value: unknown): unknown {
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return JSON.stringify(value);
  }
  return value ?? null;
}
