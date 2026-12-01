import sql from 'mssql';
import type { ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf, withDatabase } from './config';
import {
  inferSqlType,
  isAbortError,
  throwIfAborted,
  toJsonValue,
  type CloneJobOpts,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PackedWrite,
  type PackedWriteResult,
  type PrepareOpts,
  type SourceJobSession,
  type StreamOpts,
  type TargetJobSession,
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
 * Reads SQL Server columns on an open pool.
 *
 * @param pool - Open pool.
 * @param resource - Table.
 * @returns Column list.
 */
async function readMssqlSchemaOn(pool: sql.ConnectionPool, resource: SyncResource) {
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
  return result.recordset.map((r) => ({ name: r.name, type: r.type, nullable: Boolean(r.nullable) }));
}

/**
 * Streams SELECT * on an open pool without closing it.
 *
 * @param pool - Open pool.
 * @param resource - Table.
 * @param signal - Abort signal.
 * @returns Mapped row generator.
 */
async function* streamMssqlRows(
  pool: sql.ConnectionPool,
  resource: SyncResource,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const table = tableSql(resource);
  const request = pool.request();
  request.stream = true;
  let pending: Record<string, unknown>[] = [];
  let head = 0;
  let done = false;
  let error: unknown;
  let notify: (() => void) | undefined;

  request.on('row', (row: Record<string, unknown>) => {
    pending.push(row);
    if (pending.length - head > 8000) request.pause();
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
  throwIfAborted(signal);
  const onAbort = () => {
    try {
      request.cancel();
    } catch {
      // Query not active yet.
    }
    notify?.();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  void request.query(`SELECT * FROM ${table}`);

  try {
    while (true) {
      throwIfAborted(signal);
      if (error) throw error;
      if (head < pending.length) {
        const row = pending[head];
        head += 1;
        if (head >= pending.length) {
          pending = [];
          head = 0;
        }
        if (pending.length - head < 2000) request.resume();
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
    signal?.removeEventListener('abort', onAbort);
    try {
      request.cancel();
    } catch {
      // Query already finished.
    }
  }
}

/**
 * Creates a mapper-path SQL Server table on an open pool.
 *
 * @param pool - Open pool.
 * @param resource - Table.
 * @param opts - Prepare flags.
 */
async function prepareMssqlTargetOn(
  pool: sql.ConnectionPool,
  resource: SyncResource,
  opts: PrepareOpts,
  skipFk = false,
): Promise<void> {
  const schema = resource.schema ?? 'dbo';
  const table = tableSql(resource);
  if (opts.disableFk && !skipFk) {
    await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
  }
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
}

/**
 * Writes packed groups with a savepoint per table (SQL Server SAVE TRANSACTION).
 *
 * @param pool - Open pool.
 * @param batches - Per-table row groups.
 * @param opts - Abort and continue-on-error.
 * @returns Per-table results.
 */
async function writeMssqlPacked(
  pool: sql.ConnectionPool,
  batches: PackedWrite[],
  opts: { signal?: AbortSignal; continueOnError?: boolean },
): Promise<PackedWriteResult[]> {
  const results: PackedWriteResult[] = [];
  if (!batches.length) return results;
  await pool.request().query('BEGIN TRANSACTION');
  let sp = 0;
  try {
    for (const batch of batches) {
      const name = `sp${sp}`;
      sp += 1;
      try {
        throwIfAborted(opts.signal);
        await pool.request().query(`SAVE TRANSACTION ${name}`);
        if (batch.rows.length) await insertMssqlBatch(pool, tableSql(batch.resource), batch.rows, opts.signal);
        results.push({ resource: batch.resource, rowsWritten: batch.rows.length });
      } catch (error) {
        if (opts.signal?.aborted || isAbortError(error)) throw error;
        await pool.request().query(`ROLLBACK TRANSACTION ${name}`).catch(() => undefined);
        const message = error instanceof Error ? error.message : String(error);
        results.push({ resource: batch.resource, rowsWritten: 0, error: message });
        if (!opts.continueOnError) {
          await pool.request().query('ROLLBACK');
          throw error;
        }
      }
    }
    await pool.request().query('COMMIT');
    return results;
  } catch (error) {
    if (!opts.signal?.aborted && !isAbortError(error)) {
      await pool.request().query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Opens a per-table load session on an existing pool.
 *
 * @param pool - Open pool.
 * @param resource - Destination table.
 * @param opts - Load options.
 * @param sessionOpts - Whether to close the pool on finish.
 * @returns Load session.
 */
async function openMssqlLoadSession(
  pool: sql.ConnectionPool,
  resource: SyncResource,
  opts: LoadOpts,
  sessionOpts: { close: boolean; skipFk?: boolean },
): Promise<LoadSession> {
  const table = tableSql(resource);
  if (opts.disableFk && !sessionOpts.skipFk) {
    await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
  }
  await pool.request().query('BEGIN TRANSACTION');
  let finished = false;
  return {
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
      if (sessionOpts.close) await pool.close();
    },
    async abort() {
      if (finished) return;
      finished = true;
      if (!opts.signal?.aborted) {
        await pool.request().query('ROLLBACK').catch(() => undefined);
      }
      if (sessionOpts.close) await pool.close().catch(() => undefined);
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
    try {
      return await readMssqlSchemaOn(pool, resource);
    } finally {
      await pool.close();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    try {
      yield* streamMssqlRows(pool, resource, opts?.signal);
    } finally {
      await pool.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    try {
      await prepareMssqlTargetOn(pool, resource, opts);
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
    try {
      return await openMssqlLoadSession(pool, resource, opts, { close: true });
    } catch (error) {
      await pool.close().catch(() => undefined);
      throw error;
    }
  },

  async beginSourceJob(cfg, opts) {
    const pool = await sql.connect(poolConfig(cfg));
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await pool.close().catch(() => undefined);
    };
    return {
      readSchema: (resource) => readMssqlSchemaOn(pool, resource),
      streamRows: (resource, streamOpts) => streamMssqlRows(pool, resource, streamOpts?.signal ?? opts?.signal),
      finish: close,
      abort: close,
    };
  },

  async beginTargetJob(cfg, opts) {
    const pool = await sql.connect(poolConfig(cfg));
    if (opts.disableFk) {
      await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
    }
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await pool.close().catch(() => undefined);
    };
    return {
      prepareTarget: (resource, prepareOpts) => prepareMssqlTargetOn(pool, resource, prepareOpts, true),
      writePacked: (batches) => writeMssqlPacked(pool, batches, opts),
      beginLoad: (resource, loadOpts) => openMssqlLoadSession(pool, resource, loadOpts, { close: false, skipFk: true }),
      finish: close,
      abort: async () => {
        if (!opts.signal?.aborted) {
          await pool.request().query('ROLLBACK').catch(() => undefined);
        }
        await close();
      },
    };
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
