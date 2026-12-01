import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client } from 'pg';
import { from as copyFrom, to as copyTo } from 'pg-copy-streams';
import QueryStream from 'pg-query-stream';
import type { ColumnOrField, ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName, parseConnectionUri, replaceUriDatabase } from '@shared/uri';
import { copyRow } from '../sync/tsv';
import { hostOf, portOf, withDatabase } from './config';
import {
  abortError,
  inferSqlType,
  isAbortError,
  quoteIdent,
  throwIfAborted,
  toJsonValue,
  type CloneJobOpts,
  type CloneJobSession,
  type CloneOpts,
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
 * Quoted schema.table for Postgres SQL.
 *
 * @param resource - Table resource.
 * @returns `"schema"."table"`.
 */
function tableSql(resource: SyncResource): string {
  return `${quoteIdent(resource.schema ?? 'public')}.${quoteIdent(resource.name)}`;
}

/**
 * COPY ... FROM STDIN text rows into an open client (same transaction/session).
 *
 * @param client - Connected pg client.
 * @param table - Quoted table identifier.
 * @param columns - Column order matching each row's keys.
 * @param rows - Batch to ingest.
 * @returns Resolves when the COPY finishes.
 */
async function copyRows(client: Client, table: string, columns: string[], rows: Record<string, unknown>[]): Promise<void> {
  if (!rows.length) return;
  const colList = columns.map((c) => quoteIdent(c)).join(', ');
  const tsv = rows.map((row) => copyRow(columns.map((c) => serializePg(row[c])))).join('');
  const copyStream = client.query(copyFrom(`COPY ${table} (${colList}) FROM STDIN`));
  await pipeline(Readable.from([tsv], { encoding: 'utf8' }), copyStream);
}

/**
 * Drops secondary indexes and FKs on the target table so bulk COPY is not
 * updating indexes 1M times. Returns SQL to recreate them after COMMIT.
 *
 * @param client - Target client.
 * @param resource - Table whose indexes to suspend.
 * @returns Recreate statements (indexes then constraints).
 */
async function suspendIndexes(client: Client, resource: SyncResource): Promise<string[]> {
  const schema = resource.schema ?? 'public';
  const restore = await readIndexRestoreSql(client, resource);
  const fks = await client.query<{ conname: string }>(
    `SELECT c.conname
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1 AND t.relname = $2 AND c.contype = 'f'`,
    [schema, resource.name],
  );
  for (const fk of fks.rows) {
    await client.query(`ALTER TABLE ${tableSql(resource)} DROP CONSTRAINT IF EXISTS ${quoteIdent(fk.conname)}`);
  }
  const indexes = await client.query<{ index_name: string; schema: string }>(
    `SELECT idx.relname AS index_name, n.nspname AS schema
     FROM pg_index i
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_class idx ON idx.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1 AND t.relname = $2 AND NOT i.indisprimary`,
    [schema, resource.name],
  );
  for (const idx of indexes.rows) {
    try {
      await client.query(`DROP INDEX IF EXISTS ${quoteIdent(idx.schema)}.${quoteIdent(idx.index_name)}`);
    } catch {
      // Unique indexes referenced by leftover FKs stay; restore SQL still recreates dropped ones.
    }
  }
  return restore;
}

/**
 * Reads CREATE INDEX / ADD CONSTRAINT SQL from a live table (source or target).
 *
 * @param client - Connected client that can see the table.
 * @param resource - Table to inspect.
 * @returns Statements to run after data load (non-FK indexes, then PK/UNIQUE/CHECK, then FKs).
 */
async function readIndexRestoreSql(client: Client, resource: SyncResource): Promise<string[]> {
  const schema = resource.schema ?? 'public';
  const table = tableSql(resource);
  const indexes = await client.query<{ def: string }>(
    `SELECT pg_get_indexdef(i.indexrelid) AS def
     FROM pg_index i
     JOIN pg_class t ON t.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1 AND t.relname = $2
       AND NOT EXISTS (SELECT 1 FROM pg_constraint co WHERE co.conindid = i.indexrelid)`,
    [schema, resource.name],
  );
  const constraints = await client.query<{ conname: string; def: string; contype: string }>(
    `SELECT c.conname, pg_get_constraintdef(c.oid) AS def, c.contype
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1 AND t.relname = $2 AND c.contype IN ('p', 'u', 'c', 'f')
     ORDER BY CASE c.contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'c' THEN 2 ELSE 3 END`,
    [schema, resource.name],
  );
  const sql = indexes.rows.map((r) => r.def);
  for (const c of constraints.rows) {
    sql.push(`ALTER TABLE ${table} ADD CONSTRAINT ${quoteIdent(c.conname)} ${c.def}`);
  }
  return sql;
}

/**
 * Recreates indexes and constraints after a bulk load.
 *
 * @param client - Target client (after COMMIT is fine).
 * @param statements - Statements from {@link readIndexRestoreSql} or {@link suspendIndexes}.
 */
async function restoreIndexes(client: Client, statements: string[]): Promise<void> {
  for (const sql of statements) {
    try {
      await client.query(sql);
    } catch {
      // Duplicate constraint after a failed drop is harmless.
    }
  }
}

/**
 * Builds CREATE TABLE with columns only (no indexes/FKs) from source catalogs.
 *
 * @param client - Source client.
 * @param resource - Source table.
 * @returns CREATE TABLE SQL for the target.
 */
async function buildCreateTableSql(client: Client, resource: SyncResource): Promise<string> {
  const schema = resource.schema ?? 'public';
  const cols = await client.query<{
    name: string;
    type: string;
    not_null: boolean;
    default_expr: string | null;
    attidentity: string;
    attgenerated: string;
  }>(
    `SELECT a.attname AS name,
            pg_catalog.format_type(a.atttypid, a.atttypmod) AS type,
            a.attnotnull AS not_null,
            pg_get_expr(ad.adbin, ad.adrelid) AS default_expr,
            a.attidentity,
            a.attgenerated
     FROM pg_attribute a
     JOIN pg_class t ON t.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE n.nspname = $1 AND t.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
     ORDER BY a.attnum`,
    [schema, resource.name],
  );
  if (!cols.rows.length) {
    throw new Error(`No columns found for ${schema}.${resource.name}`);
  }
  const defs = cols.rows.map((c) => {
    let def = `${quoteIdent(c.name)} ${c.type}`;
    if (c.attidentity === 'a') def += ' GENERATED ALWAYS AS IDENTITY';
    else if (c.attidentity === 'd') def += ' GENERATED BY DEFAULT AS IDENTITY';
    else if (c.attgenerated === 's' && c.default_expr) def += ` GENERATED ALWAYS AS (${c.default_expr}) STORED`;
    else if (c.default_expr) def += ` DEFAULT ${c.default_expr}`;
    if (c.not_null && !c.attidentity) def += ' NOT NULL';
    return def;
  });
  return `CREATE TABLE ${tableSql(resource)} (${defs.join(', ')})`;
}

/**
 * Copyable column names (excludes generated columns that COPY cannot insert).
 *
 * @param client - Source client.
 * @param resource - Table.
 * @returns Column names in ordinal order.
 */
async function copyableColumns(client: Client, resource: SyncResource): Promise<string[]> {
  const schema = resource.schema ?? 'public';
  const result = await client.query<{ name: string }>(
    `SELECT a.attname AS name
     FROM pg_attribute a
     JOIN pg_class t ON t.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = $1 AND t.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
       AND a.attgenerated = ''
     ORDER BY a.attnum`,
    [schema, resource.name],
  );
  return result.rows.map((r) => r.name);
}

/**
 * Immediately tears down a Postgres client socket on cancellation so active
 * queries / COPY streams stop instead of hanging `end()` or `ROLLBACK`.
 *
 * @param client - Open pg Client.
 */
function forceClosePg(client: Client): void {
  const internal = client as unknown as { connection?: { stream?: { destroy: () => void } } };
  internal.connection?.stream?.destroy();
  void client.end().catch(() => undefined);
}

/**
 * Opens a bulk-load session: one connection, one transaction, indexes dropped.
 *
 * @param client - Already-connected target client (owned by the session).
 * @param resource - Destination table.
 * @param opts - FK / abort / columns.
 * @param sessionOpts - Whether to close the client on finish.
 * @returns Load session that COPY-ingests batches.
 */
async function openLoadSession(
  client: Client,
  resource: SyncResource,
  opts: LoadOpts,
  sessionOpts: { close: boolean } = { close: true },
): Promise<LoadSession> {
  const table = tableSql(resource);
  if (opts.disableFk) {
    await client.query('SET session_replication_role = replica');
  }
  await client.query('BEGIN');
  await client.query('SET LOCAL synchronous_commit = off');
  const restore = await suspendIndexes(client, resource);
  let columns = opts.columns?.map((c) => c.name).filter(Boolean);
  let finished = false;

  return {
    method: 'streaming COPY',
    async writeBatch(rows) {
      throwIfAborted(opts.signal);
      if (!rows.length) return { rowsWritten: 0 };
      if (!columns?.length) columns = Object.keys(rows[0]);
      await copyRows(client, table, columns, rows);
      return { rowsWritten: rows.length };
    },
    async finish() {
      if (finished) return;
      finished = true;
      await client.query('COMMIT');
      await restoreIndexes(client, restore);
      if (sessionOpts.close) await client.end();
    },
    async abort() {
      if (finished) return;
      finished = true;
      if (opts.signal?.aborted) {
        if (sessionOpts.close) forceClosePg(client);
        return;
      }
      await client.query('ROLLBACK').catch(() => undefined);
      if (sessionOpts.close) await client.end().catch(() => undefined);
    },
  };
}

/**
 * CREATE SCHEMA / DROP / CREATE TABLE on an open pair. Returns index restore SQL.
 *
 * @param src - Source client.
 * @param tgt - Target client.
 * @param resource - Table.
 * @param opts - Drop / schema flags.
 * @returns Statements to recreate indexes after load when includeSchema.
 */
async function preparePostgresCloneTable(
  src: Client,
  tgt: Client,
  resource: SyncResource,
  opts: { dropExisting: boolean; includeSchema: boolean },
): Promise<string[]> {
  if (!opts.includeSchema) return [];
  const table = tableSql(resource);
  await tgt.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(resource.schema ?? 'public')}`);
  if (opts.dropExisting) await tgt.query(`DROP TABLE IF EXISTS ${table} CASCADE`);
  const restore = await readIndexRestoreSql(src, resource);
  await tgt.query(await buildCreateTableSql(src, resource));
  return restore;
}

/**
 * Pipes COPY TO STDOUT into COPY FROM STDIN on already-open clients.
 *
 * @param src - Source client.
 * @param tgt - Target client.
 * @param resource - Table.
 * @param opts - Abort, progress, and index restore SQL from prepare.
 * @returns Rows written (counted from COPY text).
 */
async function copyPostgresLargeOn(
  src: Client,
  tgt: Client,
  resource: SyncResource,
  opts: {
    signal?: AbortSignal;
    onProgress?: (copied: number, total?: number) => void;
    includeSchema: boolean;
    restore: string[];
  },
): Promise<{ rowsWritten: number }> {
  const table = tableSql(resource);
  const cols = await copyableColumns(src, resource);
  if (!cols.length) {
    opts.onProgress?.(0, 0);
    await restoreIndexes(tgt, opts.restore);
    return { rowsWritten: 0 };
  }
  const colList = cols.map((c) => quoteIdent(c)).join(', ');
  await tgt.query('BEGIN');
  let restore = opts.restore;
  try {
    throwIfAborted(opts.signal);
    if (!opts.includeSchema) {
      restore = await suspendIndexes(tgt, resource);
    }
    let copied = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        for (let i = 0; i < chunk.length; i += 1) {
          if (chunk[i] === 10) copied += 1;
        }
        opts.onProgress?.(copied);
        cb(null, chunk);
      },
    });
    const out = src.query(copyTo(`COPY ${table} (${colList}) TO STDOUT`));
    const inn = tgt.query(copyFrom(`COPY ${table} (${colList}) FROM STDIN`));
    const onAbort = () => {
      out.destroy(abortError());
      inn.destroy();
      counter.destroy();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      throwIfAborted(opts.signal);
      await pipeline(out, counter, inn);
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
    await tgt.query('COMMIT');
    await restoreIndexes(tgt, restore);
    opts.onProgress?.(copied, copied);
    return { rowsWritten: copied };
  } catch (error) {
    if (!opts.signal?.aborted && !isAbortError(error)) {
      await tgt.query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Writes packed small-table COPY groups with savepoints inside one transaction.
 *
 * @param tgt - Target client.
 * @param batches - Per-table row groups.
 * @param opts - Abort and continue-on-error.
 * @returns Per-table results.
 */
async function writePostgresPacked(
  tgt: Client,
  batches: PackedWrite[],
  opts: { signal?: AbortSignal; continueOnError?: boolean },
): Promise<PackedWriteResult[]> {
  const results: PackedWriteResult[] = [];
  if (!batches.length) return results;
  await tgt.query('BEGIN');
  let sp = 0;
  try {
    for (const batch of batches) {
      const name = `sp_${sp}`;
      sp += 1;
      try {
        throwIfAborted(opts.signal);
        await tgt.query(`SAVEPOINT ${name}`);
        if (batch.rows.length) {
          await copyRows(tgt, tableSql(batch.resource), Object.keys(batch.rows[0]), batch.rows);
        }
        await tgt.query(`RELEASE SAVEPOINT ${name}`);
        results.push({ resource: batch.resource, rowsWritten: batch.rows.length });
      } catch (error) {
        if (opts.signal?.aborted || isAbortError(error)) throw error;
        await tgt.query(`ROLLBACK TO SAVEPOINT ${name}`).catch(() => undefined);
        const message = error instanceof Error ? error.message : String(error);
        results.push({ resource: batch.resource, rowsWritten: 0, error: message });
        if (!opts.continueOnError) {
          await tgt.query('ROLLBACK');
          throw error;
        }
      }
    }
    await tgt.query('COMMIT');
    return results;
  } catch (error) {
    if (!opts.signal?.aborted && !isAbortError(error)) {
      await tgt.query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  }
}

/**
 * Streams SELECT * on an open Postgres client without closing it.
 *
 * @param client - Open client.
 * @param resource - Table.
 * @param signal - Abort signal.
 * @returns Row generator (driver values).
 */
async function* streamPostgresRows(
  client: Client,
  resource: SyncResource,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  throwIfAborted(signal);
  const qs = new QueryStream(`SELECT * FROM ${tableSql(resource)}`, [], { batchSize: 5000 });
  const stream = client.query(qs);
  const onAbort = () => stream.destroy(abortError());
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for await (const row of stream as AsyncIterable<Record<string, unknown>>) {
      throwIfAborted(signal);
      yield row;
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    stream.destroy();
  }
}

/**
 * Opens a same-engine Postgres clone job on one source + one target client.
 *
 * @param sourceCfg - Source config.
 * @param targetCfg - Target config.
 * @param opts - Job flags.
 * @returns Clone session.
 */
async function openPostgresCloneJob(
  sourceCfg: ConnectionConfig,
  targetCfg: ConnectionConfig,
  opts: CloneJobOpts,
): Promise<CloneJobSession> {
  const src = clientOf(sourceCfg);
  const tgt = clientOf(targetCfg);
  await src.connect();
  await tgt.connect();
  let closed = false;
  const restoreByKey = new Map<string, string[]>();
  try {
    if (opts.disableFk) await tgt.query('SET session_replication_role = replica');

    /**
     * Ends both clients once.
     */
    const closeBoth = async () => {
      if (closed) return;
      closed = true;
      await src.end().catch(() => undefined);
      await tgt.end().catch(() => undefined);
    };

    /**
     * Map key for restore SQL.
     *
     * @param resource - Table.
     * @returns schema.name.
     */
    const keyOf = (resource: SyncResource) => `${resource.schema ?? 'public'}.${resource.name}`;

    return {
      packMethod: 'packed COPY',
      largeMethod: 'streaming COPY',
      async prepareTable(resource) {
        throwIfAborted(opts.signal);
        const restore = await preparePostgresCloneTable(src, tgt, resource, opts);
        restoreByKey.set(keyOf(resource), restore);
      },
      streamRows(resource) {
        return streamPostgresRows(src, resource, opts.signal);
      },
      async writePacked(batches) {
        return writePostgresPacked(tgt, batches, opts);
      },
      async finalizeTables(resources) {
        for (const resource of resources) {
          const restore = restoreByKey.get(keyOf(resource)) ?? [];
          if (restore.length) await restoreIndexes(tgt, restore);
        }
      },
      async copyLarge(resource, copyOpts) {
        throwIfAborted(opts.signal);
        return copyPostgresLargeOn(src, tgt, resource, {
          signal: opts.signal,
          onProgress: copyOpts?.onProgress,
          includeSchema: opts.includeSchema,
          restore: restoreByKey.get(keyOf(resource)) ?? [],
        });
      },
      finish: closeBoth,
      abort: async () => {
        if (closed) return;
        closed = true;
        forceClosePg(src);
        forceClosePg(tgt);
      },
    };
  } catch (error) {
    await src.end().catch(() => undefined);
    await tgt.end().catch(() => undefined);
    throw error;
  }
}

/**
 * Reads column metadata on an open Postgres client.
 *
 * @param client - Open client.
 * @param resource - Table.
 * @returns Column list.
 */
async function readPostgresSchemaOn(client: Client, resource: SyncResource) {
  const result = await client.query<{ column_name: string; data_type: string; is_nullable: string }>(
    `SELECT column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2
     ORDER BY ordinal_position`,
    [resource.schema ?? 'public', resource.name],
  );
  return result.rows.map((r) => ({
    name: r.column_name,
    type: r.data_type,
    nullable: r.is_nullable === 'YES',
  }));
}

/**
 * Mapper-path CREATE TABLE on an open client.
 *
 * @param client - Target client.
 * @param resource - Table.
 * @param opts - Prepare flags.
 */
async function preparePostgresTargetOn(client: Client, resource: SyncResource, opts: PrepareOpts): Promise<void> {
  const schema = resource.schema ?? 'public';
  const table = tableSql(resource);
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
}

/**
 * Opens a mapper-path source session.
 *
 * @param cfg - Source config.
 * @param opts - Abort signal.
 * @returns Source job session.
 */
async function openPostgresSourceJob(
  cfg: ConnectionConfig,
  opts?: { signal?: AbortSignal },
): Promise<SourceJobSession> {
  const client = clientOf(cfg);
  await client.connect();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await client.end().catch(() => undefined);
  };
  return {
    readSchema: (resource) => readPostgresSchemaOn(client, resource),
    async *streamRows(resource, streamOpts) {
      for await (const row of streamPostgresRows(client, resource, streamOpts?.signal ?? opts?.signal)) {
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    },
    finish: close,
    abort: async () => {
      if (closed) return;
      closed = true;
      forceClosePg(client);
    },
  };
}

/**
 * Opens a mapper-path target session.
 *
 * @param cfg - Target config.
 * @param opts - Job flags.
 * @returns Target job session.
 */
async function openPostgresTargetJob(cfg: ConnectionConfig, opts: CloneJobOpts): Promise<TargetJobSession> {
  const client = clientOf(cfg);
  await client.connect();
  let closed = false;
  try {
    if (opts.disableFk) await client.query('SET session_replication_role = replica');
    const close = async () => {
      if (closed) return;
      closed = true;
      await client.end().catch(() => undefined);
    };
    return {
      prepareTarget: (resource, prepareOpts) => preparePostgresTargetOn(client, resource, prepareOpts),
      writePacked: (batches) => writePostgresPacked(client, batches, opts),
      async beginLoad(resource, loadOpts) {
        return openLoadSession(client, resource, loadOpts, { close: false });
      },
      finish: close,
      abort: async () => {
        if (closed) return;
        closed = true;
        forceClosePg(client);
      },
    };
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
}

/**
 * Same-engine clone: CREATE TABLE from source catalogs, COPY TO/FROM pipe, then indexes.
 *
 * @param sourceCfg - Cloud source config.
 * @param targetCfg - Local target config.
 * @param resource - Table to clone.
 * @param opts - Drop/FK/schema flags plus abort + progress.
 * @returns Rows written.
 */
async function clonePostgresTable(
  sourceCfg: ConnectionConfig,
  targetCfg: ConnectionConfig,
  resource: SyncResource,
  opts: CloneOpts,
): Promise<{ rowsWritten: number }> {
  const session = await openPostgresCloneJob(sourceCfg, targetCfg, {
    dropExisting: opts.dropExisting,
    disableFk: opts.disableFk,
    includeSchema: opts.includeSchema,
    signal: opts.signal,
  });
  try {
    await session.prepareTable(resource);
    const stats = await session.copyLarge(resource, { onProgress: opts.onProgress ? (copied, total) => opts.onProgress?.(copied, total ?? copied) : undefined });
    await session.finish();
    return stats;
  } catch (error) {
    await session.abort().catch(() => undefined);
    throw error;
  }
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
    try {
      return await readPostgresSchemaOn(client, resource);
    } finally {
      await client.end();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const client = clientOf(cfg);
    await client.connect();
    const qs = new QueryStream(`SELECT * FROM ${tableSql(resource)}`, [], { batchSize: 5000 });
    const stream = client.query(qs);
    try {
      for await (const row of stream as AsyncIterable<Record<string, unknown>>) {
        throwIfAborted(opts?.signal);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    } finally {
      stream.destroy();
      await client.end();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      await preparePostgresTargetOn(client, resource, opts);
    } finally {
      await client.end();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const client = clientOf(cfg);
    await client.connect();
    try {
      throwIfAborted(opts?.signal);
      if (opts?.disableFk) await client.query('SET session_replication_role = replica');
      await copyRows(client, tableSql(resource), Object.keys(rows[0]), rows);
      return { rowsWritten: rows.length };
    } finally {
      await client.end();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const client = clientOf(cfg);
    await client.connect();
    try {
      return await openLoadSession(client, resource, opts, { close: true });
    } catch (error) {
      await client.end().catch(() => undefined);
      throw error;
    }
  },

  async cloneResource(sourceCfg, targetCfg, resource, opts) {
    return clonePostgresTable(sourceCfg, targetCfg, resource, opts);
  },

  async beginCloneJob(sourceCfg, targetCfg, opts) {
    return openPostgresCloneJob(sourceCfg, targetCfg, opts);
  },

  async beginSourceJob(cfg, opts) {
    return openPostgresSourceJob(cfg, opts);
  },

  async beginTargetJob(cfg, opts) {
    return openPostgresTargetJob(cfg, opts);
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
 * Converts a JSON-mapped value into a COPY / parameter value.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serializePg(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !Buffer.isBuffer(value)) {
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
