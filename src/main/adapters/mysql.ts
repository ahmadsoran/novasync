import { Readable } from 'node:stream';
import mysql from 'mysql2/promise';
import type { Connection as CallbackConnection } from 'mysql2';
import type { ColumnOrField, ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { loadDataRow } from '../sync/tsv';
import { hostOf, portOf, withDatabase } from './config';
import {
  inferSqlType,
  quoteIdent,
  throwIfAborted,
  toJsonValue,
  type CloneOpts,
  type DbAdapter,
  type LoadOpts,
  type LoadSession,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

/** Fallback INSERT chunk when LOAD DATA is unavailable. */
const INSERT_BATCH = 1000;

/**
 * Builds mysql2 connection options from NovaSync config.
 *
 * @param cfg - Runtime connection config.
 * @param opts - Optional LOCAL INFILE client support for bulk load.
 * @returns mysql2 connection options.
 */
function connectionOptions(
  cfg: ConnectionConfig,
  opts?: { localInfile?: boolean; infileStreamFactory?: (path: string) => Readable },
): mysql.ConnectionOptions {
  const extra = opts?.localInfile
    ? { infileStreamFactory: opts.infileStreamFactory ?? (() => Readable.from([])) }
    : {};
  if (cfg.uri) {
    return { uri: cfg.uri, ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined, ...extra };
  }
  return {
    host: hostOf(cfg),
    port: portOf(cfg, 3306),
    ...(cfg.database ? { database: cfg.database } : {}),
    user: cfg.username,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    ...extra,
  };
}

/**
 * Builds a mysql2 connection.
 *
 * @param cfg - Runtime connection config.
 * @param opts - Optional LOCAL INFILE client support for bulk load.
 * @returns mysql2 connection.
 */
async function connect(
  cfg: ConnectionConfig,
  opts?: { localInfile?: boolean; infileStreamFactory?: (path: string) => Readable },
): Promise<mysql.Connection> {
  return mysql.createConnection(connectionOptions(cfg, opts));
}

/**
 * Promise connections wrap a callback Connection; streaming SELECT needs the raw handle.
 *
 * @param conn - mysql2/promise connection.
 * @returns Underlying callback connection.
 */
function callbackConnection(conn: mysql.Connection): CallbackConnection {
  return (conn as unknown as { connection: CallbackConnection }).connection;
}

/**
 * Quotes a MySQL identifier with backticks.
 *
 * @param ident - Table or column name.
 * @returns Backtick-quoted identifier.
 */
function q(ident: string): string {
  return quoteIdent(ident, '`');
}

/**
 * Reads a field from a mysql2 row, trying common alias / original-name casings.
 * information_schema aliases are ignored on some MySQL/MariaDB servers.
 *
 * @param row - Driver row object.
 * @param keys - Keys to try in order.
 * @returns First defined string value, or empty string.
 */
function col(row: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

/**
 * Strips FOREIGN KEY CONSTRAINT clauses from a SHOW CREATE TABLE statement.
 *
 * @param createStmt - Full CREATE TABLE from SHOW CREATE TABLE.
 * @returns DDL without FKs, plus ALTER TABLE statements to re-apply them after load.
 */
export function stripForeignKeys(createStmt: string): { sql: string; fkStatements: string[] } {
  const fkStatements: string[] = [];
  const tableMatch = createStmt.match(/CREATE TABLE\s+`([^`]+)`/i);
  const tableName = tableMatch?.[1] ?? '';
  const fkClause =
    /,?\s*CONSTRAINT\s+`[^`]+`\s+FOREIGN KEY\s*\([^)]*\)\s*REFERENCES\s+(?:`[^`]+`\.)?`[^`]+`\s*\([^)]*\)(?:\s+MATCH\s+(?:FULL|PARTIAL|SIMPLE))?(?:\s+ON\s+DELETE\s+(?:RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION))?(?:\s+ON\s+UPDATE\s+(?:RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION))?/gi;

  const stripped = createStmt.replace(fkClause, (constraint) => {
    if (tableName) {
      fkStatements.push(`ALTER TABLE ${q(tableName)} ADD ${constraint.trim().replace(/^,/, '').trim()}`);
    }
    return '';
  });

  const sql = stripped.replace(/,(\s*,)+/g, ',').replace(/,(\s*\))/g, '$1');
  return { sql, fkStatements };
}

/**
 * Turns a reconstructed column into a valid MySQL column definition.
 * DATA_TYPE-only values like `varchar` / `enum` are illegal without length or values.
 *
 * @param column - Column name + type from schema introspection or row inference.
 * @returns SQL fragment like `` `username` varchar(255) ``, or empty if the name is missing.
 */
function mysqlColumnDef(column: ColumnOrField): string {
  const name = column.name?.trim();
  if (!name) return '';
  let type = (column.type || '').trim();
  if (!type) type = inferSqlType(null, 'mysql');
  if (/^(varchar|char|varbinary|binary)$/i.test(type)) type = `${type}(255)`;
  if (/^(enum|set)$/i.test(type)) type = 'TEXT';
  const nullSql = column.nullable === false ? ' NOT NULL' : '';
  return `${q(name)} ${type}${nullSql}`;
}

/**
 * Converts JSON-mapped or driver values into mysql2 parameters.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serialize(value: unknown): unknown {
  if (value === undefined) return null;
  if (Buffer.isBuffer(value) || value instanceof Date) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

/**
 * Inserts a batch of rows with a single multi-value INSERT.
 *
 * @param conn - Open mysql2 connection.
 * @param tableSql - Already-quoted table identifier.
 * @param rows - Rows sharing the same key set.
 * @param signal - Optional abort signal.
 */
async function insertBatch(
  conn: mysql.Connection,
  tableSql: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): Promise<void> {
  if (!rows.length) return;
  throwIfAborted(signal);
  const keys = Object.keys(rows[0]);
  if (!keys.length) return;
  for (let offset = 0; offset < rows.length; offset += INSERT_BATCH) {
    throwIfAborted(signal);
    const chunk = rows.slice(offset, offset + INSERT_BATCH);
    const colList = keys.map((k) => q(k)).join(', ');
    const rowPh = `(${keys.map(() => '?').join(', ')})`;
    const placeholders = chunk.map(() => rowPh).join(', ');
    const values = chunk.flatMap((row) => keys.map((k) => serialize(row[k])));
    await conn.query(`INSERT INTO ${tableSql} (${colList}) VALUES ${placeholders}`, values);
  }
}

/**
 * True when LOAD DATA LOCAL INFILE is disabled on the server or client.
 * MySQL 8 error 3948 is: "Loading local data is disabled; this must be enabled
 * on both the client and server sides" — it does not contain the word INFILE.
 *
 * @param err - mysql2 / server error.
 * @returns Whether we should fall back to INSERT.
 */
function isLoadDataDisabled(err: unknown): boolean {
  const obj = typeof err === 'object' && err ? (err as { code?: string; errno?: number }) : {};
  const code = String(obj.code ?? '');
  const errno = obj.errno;
  const msg = err instanceof Error ? err.message : String(err);
  return (
    errno === 3948 ||
    errno === 1148 ||
    code === 'ER_NOT_ALLOWED_COMMAND' ||
    code === 'ER_LOAD_INFILE_NOT_ALLOWED' ||
    code === 'ER_LOAD_INFILE_CAPABILITY_DISABLED' ||
    /loading local data is disabled|local.?infile|LOAD DATA|INFILE/i.test(msg)
  );
}

/**
 * Reads `local_infile` so we can skip LOAD DATA when the local server forbids it.
 *
 * @param conn - Open target connection.
 * @returns True when the server reports local_infile ON.
 */
async function mysqlAllowsLocalInfile(conn: mysql.Connection): Promise<boolean> {
  try {
    const [rows] = await conn.query(`SHOW VARIABLES LIKE 'local_infile'`);
    const row = (rows as Array<Record<string, unknown>>)[0];
    const value = String(row?.Value ?? row?.value ?? '').toUpperCase();
    return value === 'ON' || value === '1';
  } catch {
    return false;
  }
}

/**
 * Ingests a batch via LOAD DATA LOCAL INFILE from an in-memory TSV stream.
 *
 * @param conn - Target connection.
 * @param tableSql - Quoted table name.
 * @param columns - Column order.
 * @param rows - Batch to load.
 */
async function loadDataBatch(
  conn: mysql.Connection,
  tableSql: string,
  columns: string[],
  rows: Record<string, unknown>[],
): Promise<void> {
  const colList = columns.map((c) => q(c)).join(', ');
  const tsv = rows.map((row) => loadDataRow(columns.map((c) => row[c]))).join('');
  const stream = Readable.from([tsv], { encoding: 'utf8' });
  await conn.query({
    sql: `LOAD DATA LOCAL INFILE 'novasync.tsv' INTO TABLE ${tableSql}
          CHARACTER SET utf8mb4
          FIELDS TERMINATED BY '\\t' ESCAPED BY '\\\\' LINES TERMINATED BY '\\n'
          (${colList})`,
    infileStreamFactory: () => stream,
  });
}

/**
 * Streams SELECT * without buffering the whole table.
 *
 * @param conn - Open connection used only for this query.
 * @param sql - SELECT statement.
 * @param signal - Optional abort signal.
 * @returns Row generator.
 */
async function* streamSelect(
  conn: mysql.Connection,
  sql: string,
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const stream = callbackConnection(conn).query(sql).stream({ highWaterMark: 1000, objectMode: true });
  try {
    for await (const row of stream as AsyncIterable<Record<string, unknown>>) {
      throwIfAborted(signal);
      yield row;
    }
  } finally {
    if (!stream.destroyed) stream.destroy();
  }
}

/**
 * Drops secondary indexes (keeps PRIMARY KEY) and returns ALTER TABLE ADD SQL.
 *
 * @param conn - Target connection.
 * @param tableName - Unquoted table name.
 * @returns Statements that recreate dropped indexes.
 */
async function suspendMysqlIndexes(conn: mysql.Connection, tableName: string): Promise<string[]> {
  const [rows] = await conn.query(`SHOW INDEX FROM ${q(tableName)}`);
  const byKey = new Map<string, { unique: boolean; cols: string[]; type: string }>();
  for (const r of rows as Array<Record<string, unknown>>) {
    const name = String(r.Key_name ?? r.key_name ?? '');
    if (!name || name === 'PRIMARY') continue;
    if (!byKey.has(name)) {
      byKey.set(name, {
        unique: Number(r.Non_unique ?? r.non_unique) === 0,
        cols: [],
        type: String(r.Index_type ?? r.index_type ?? 'BTREE'),
      });
    }
    const info = byKey.get(name)!;
    const colName = String(r.Column_name ?? r.column_name ?? '');
    const sub = r.Sub_part ?? r.sub_part;
    info.cols.push(sub ? `${q(colName)}(${sub})` : q(colName));
  }
  const restore: string[] = [];
  for (const [name, info] of byKey) {
    const kind =
      info.type === 'FULLTEXT'
        ? 'FULLTEXT INDEX'
        : info.type === 'SPATIAL'
          ? 'SPATIAL INDEX'
          : info.unique
            ? 'UNIQUE INDEX'
            : 'INDEX';
    restore.push(`ALTER TABLE ${q(tableName)} ADD ${kind} ${q(name)} (${info.cols.join(', ')})`);
    await conn.query(`ALTER TABLE ${q(tableName)} DROP INDEX ${q(name)}`);
  }
  return restore;
}

/**
 * Recreates indexes / FKs after a bulk load.
 *
 * @param conn - Target connection.
 * @param statements - ALTER TABLE / CREATE INDEX SQL.
 */
async function restoreMysqlIndexes(conn: mysql.Connection, statements: string[]): Promise<void> {
  for (const sql of statements) {
    try {
      await conn.query(sql);
    } catch {
      // Duplicate key after a partial drop is harmless.
    }
  }
}

/**
 * Writes batches with LOAD DATA, falling back to INSERT for the rest of the session.
 *
 * @param conn - Open target connection (caller owns lifetime).
 * @param tableSql - Quoted table.
 * @param opts - Abort signal.
 * @param initialColumns - Optional fixed column order.
 * @returns writeBatch function plus the method name actually used.
 */
function createMysqlWriter(
  conn: mysql.Connection,
  tableSql: string,
  opts: { signal?: AbortSignal; useLoad?: boolean },
  initialColumns?: string[],
): { writeBatch: (rows: Record<string, unknown>[]) => Promise<{ rowsWritten: number }>; method: () => string } {
  let mode: 'load' | 'insert' = opts.useLoad === false ? 'insert' : 'load';
  let columns = initialColumns;

  /**
   * Ingests one batch using the current mode.
   *
   * @param rows - Rows sharing a key set.
   * @returns Write stats.
   */
  async function writeBatch(rows: Record<string, unknown>[]): Promise<{ rowsWritten: number }> {
    throwIfAborted(opts.signal);
    if (!rows.length) return { rowsWritten: 0 };
    if (!columns?.length) columns = Object.keys(rows[0]);
    const hasBinary = rows.some((row) => columns!.some((c) => Buffer.isBuffer(row[c])));
    if (hasBinary) mode = 'insert';

    if (mode === 'load') {
      try {
        await loadDataBatch(conn, tableSql, columns, rows);
        return { rowsWritten: rows.length };
      } catch (err) {
        if (!isLoadDataDisabled(err)) throw err;
        mode = 'insert';
      }
    }
    await insertBatch(conn, tableSql, rows, opts.signal);
    return { rowsWritten: rows.length };
  }

  return { writeBatch, method: () => (mode === 'load' ? 'LOAD DATA' : 'batched INSERT') };
}

/**
 * Copies one MySQL table using SHOW CREATE TABLE + streamed bulk load.
 *
 * @param sourceCfg - Cloud source config.
 * @param targetCfg - Local target config.
 * @param resource - Table to clone.
 * @param opts - Drop/FK/schema flags plus abort + progress.
 * @returns Rows written.
 */
async function cloneMysqlTable(
  sourceCfg: ConnectionConfig,
  targetCfg: ConnectionConfig,
  resource: SyncResource,
  opts: CloneOpts,
): Promise<{ rowsWritten: number }> {
  const src = await connect(sourceCfg);
  const tgt = await connect(targetCfg, { localInfile: true });
  const tableSql = q(resource.name);
  try {
    if (opts.disableFk) {
      await tgt.query('SET FOREIGN_KEY_CHECKS = 0');
      await tgt.query('SET UNIQUE_CHECKS = 0');
    }

    let fkStatements: string[] = [];
    if (opts.includeSchema) {
      const [createRows] = await src.query(`SHOW CREATE TABLE ${tableSql}`);
      const createRow = (createRows as Record<string, unknown>[])[0];
      if (!createRow) {
        throw new Error(`SHOW CREATE TABLE returned no DDL for ${resource.name}`);
      }
      const ddl = col(createRow, 'Create Table', 'Create View');
      if (!ddl) {
        throw new Error(`Could not read CREATE TABLE for ${resource.name}`);
      }
      if (opts.dropExisting) {
        await tgt.query(`DROP TABLE IF EXISTS ${tableSql}`);
      }
      const stripped = stripForeignKeys(ddl);
      fkStatements = stripped.fkStatements;
      const createSql = opts.dropExisting ? stripped.sql : stripped.sql.replace(/^CREATE TABLE/, 'CREATE TABLE IF NOT EXISTS');
      await tgt.query(createSql);
    }

    const restore = await suspendMysqlIndexes(tgt, resource.name);
    const useLoad = await mysqlAllowsLocalInfile(tgt);
    await tgt.query('START TRANSACTION');

    const [countRows] = await src.query(`SELECT COUNT(*) AS c FROM ${tableSql}`);
    const count = Number((countRows as Array<{ c: number }>)[0]?.c ?? 0);
    if (count === 0) {
      await tgt.query('COMMIT');
      await restoreMysqlIndexes(tgt, [...restore, ...fkStatements]);
      opts.onProgress?.(0, 0);
      return { rowsWritten: 0 };
    }

    const writer = createMysqlWriter(tgt, tableSql, { signal: opts.signal, useLoad });
    let copied = 0;
    let batch: Record<string, unknown>[] = [];
    try {
      for await (const row of streamSelect(src, `SELECT * FROM ${tableSql}`, opts.signal)) {
        batch.push(row);
        if (batch.length >= 5000) {
          await writer.writeBatch(batch);
          copied += batch.length;
          opts.onProgress?.(copied, count);
          batch = [];
        }
      }
      if (batch.length) {
        await writer.writeBatch(batch);
        copied += batch.length;
        opts.onProgress?.(copied, count);
      }
      await tgt.query('COMMIT');
    } catch (error) {
      await tgt.query('ROLLBACK').catch(() => undefined);
      await restoreMysqlIndexes(tgt, [...restore, ...fkStatements]).catch(() => undefined);
      throw error;
    }

    await restoreMysqlIndexes(tgt, [...restore, ...fkStatements]);
    opts.onProgress?.(copied, count);
    return { rowsWritten: copied };
  } finally {
    await src.end();
    await tgt.end();
  }
}

/**
 * MySQL / MariaDB adapter (PlanetScale, TiDB, RDS).
 */
export const mysqlAdapter: DbAdapter = {
  id: 'mysql',
  label: 'MySQL / MariaDB',
  family: 'sql',
  defaultPort: 3306,

  async test(cfg) {
    const conn = await connect(cfg);
    await conn.query('SELECT 1');
    await conn.end();
  },

  async introspect(cfg) {
    const conn = await connect(cfg);
    const [rows] = await conn.query(
      `SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS name,
              TABLE_ROWS AS row_count, DATA_LENGTH + INDEX_LENGTH AS size_bytes
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
       ORDER BY TABLE_NAME`,
    );
    await conn.end();
    return (rows as Array<{ schema_name: string; name: string; row_count: number; size_bytes: number }>).map((r) => ({
      kind: 'table' as const,
      schema: r.schema_name,
      name: r.name,
      rows: Number(r.row_count) || 0,
      sizeBytes: Number(r.size_bytes) || 0,
    }));
  },

  async readSchema(cfg, resource) {
    const conn = await connect(cfg);
    try {
      const [rows] = await conn.query(
        `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
         ORDER BY ORDINAL_POSITION`,
        [resource.name],
      );
      return (rows as Record<string, unknown>[])
        .map((r) => {
          const name = col(r, 'COLUMN_NAME', 'column_name', 'Field');
          const type = col(r, 'COLUMN_TYPE', 'column_type', 'Type');
          const nullable = col(r, 'IS_NULLABLE', 'is_nullable', 'Null');
          return {
            name,
            type,
            nullable: nullable.toUpperCase() !== 'NO',
          };
        })
        .filter((c) => c.name);
    } finally {
      await conn.end();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const conn = await connect(cfg);
    try {
      for await (const row of streamSelect(conn, `SELECT * FROM ${q(resource.name)}`, opts?.signal)) {
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    } finally {
      await conn.end();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const conn = await connect(cfg);
    const tableSql = q(resource.name);
    try {
      if (opts.disableFk) await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      if (opts.dropExisting) await conn.query(`DROP TABLE IF EXISTS ${tableSql}`);
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns.map(mysqlColumnDef).filter(Boolean).join(', ');
        if (!cols) {
          throw new Error(`No valid columns to create table ${resource.name}`);
        }
        await conn.query(`CREATE TABLE IF NOT EXISTS ${tableSql} (${cols})`);
      }
    } finally {
      await conn.end();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const conn = await connect(cfg);
    try {
      throwIfAborted(opts?.signal);
      if (opts?.disableFk) await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      await insertBatch(conn, q(resource.name), rows, opts?.signal);
      return { rowsWritten: rows.length };
    } finally {
      await conn.end();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const conn = await connect(cfg, { localInfile: true });
    const tableSql = q(resource.name);
    try {
      if (opts.disableFk) {
        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        await conn.query('SET UNIQUE_CHECKS = 0');
      }
      const restore = await suspendMysqlIndexes(conn, resource.name);
      const useLoad = await mysqlAllowsLocalInfile(conn);
      await conn.query('START TRANSACTION');
      const writer = createMysqlWriter(
        conn,
        tableSql,
        { signal: opts.signal, useLoad },
        opts.columns?.map((c) => c.name).filter(Boolean),
      );
      let finished = false;
      return {
        get method() {
          return writer.method();
        },
        writeBatch: writer.writeBatch,
        async finish() {
          if (finished) return;
          finished = true;
          await conn.query('COMMIT');
          await restoreMysqlIndexes(conn, restore);
          await conn.end();
        },
        async abort() {
          if (finished) return;
          finished = true;
          await conn.query('ROLLBACK').catch(() => undefined);
          // MySQL DDL auto-commits, so dropped indexes are not rolled back with the data.
          await restoreMysqlIndexes(conn, restore).catch(() => undefined);
          await conn.end().catch(() => undefined);
        },
      } satisfies LoadSession;
    } catch (error) {
      await conn.end().catch(() => undefined);
      throw error;
    }
  },

  async cloneResource(sourceCfg, targetCfg, resource, opts) {
    return cloneMysqlTable(sourceCfg, targetCfg, resource, opts);
  },

  async listDatabases(cfg) {
    const conn = await connect(withDatabase(cfg, ''));
    try {
      const [rows] = await conn.query(`SHOW DATABASES`);
      return (rows as Record<string, unknown>[])
        .map((row) => {
          const value = row.Database ?? row.database ?? Object.values(row)[0];
          return String(value ?? '');
        })
        .filter(Boolean);
    } finally {
      await conn.end();
    }
  },

  async ensureDatabase(cfg, name) {
    const dbName = assertDatabaseName(name);
    const conn = await connect(withDatabase(cfg, ''));
    try {
      await conn.query(`CREATE DATABASE IF NOT EXISTS ${q(dbName)}`);
    } finally {
      await conn.end();
    }
  },
};
