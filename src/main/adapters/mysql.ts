import mysql from 'mysql2/promise';
import type { ColumnOrField, ConnectionConfig, SyncResource } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf, withDatabase } from './config';
import {
  inferSqlType,
  quoteIdent,
  throwIfAborted,
  toJsonValue,
  type CloneOpts,
  type DbAdapter,
  type PrepareOpts,
  type StreamOpts,
  type WriteOpts,
} from './types';

/** Matches the Go CLI batch size so large tables copy in chunked INSERTs. */
const CLONE_BATCH = 1000;

/**
 * Builds a mysql2 connection.
 *
 * @param cfg - Runtime connection config.
 * @returns mysql2 connection.
 */
async function connect(cfg: ConnectionConfig): Promise<mysql.Connection> {
  if (cfg.uri) {
    return mysql.createConnection({ uri: cfg.uri, ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined });
  }
  return mysql.createConnection({
    host: hostOf(cfg),
    port: portOf(cfg, 3306),
    ...(cfg.database ? { database: cfg.database } : {}),
    user: cfg.username,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
  });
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
 * @returns DDL without FKs, plus ALTER TABLE statements (unused; app migrations own FKs).
 */
export function stripForeignKeys(createStmt: string): { sql: string; fkStatements: string[] } {
  const fkStatements: string[] = [];
  const tableMatch = createStmt.match(/CREATE TABLE\s+`([^`]+)`/i);
  const tableName = tableMatch?.[1] ?? '';
  // Recreate the regex each call so `g` lastIndex cannot skip matches on the next table.
  const fkClause =
    /,?\s*CONSTRAINT\s+`[^`]+`\s+FOREIGN KEY\s*\([^)]*\)\s*REFERENCES\s+(?:`[^`]+`\.)?`[^`]+`\s*\([^)]*\)(?:\s+MATCH\s+(?:FULL|PARTIAL|SIMPLE))?(?:\s+ON\s+DELETE\s+(?:RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION))?(?:\s+ON\s+UPDATE\s+(?:RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT|NO\s+ACTION))?/gi;

  const stripped = createStmt.replace(fkClause, (constraint) => {
    if (tableName) {
      fkStatements.push(`ALTER TABLE ${q(tableName)} ADD ${constraint.trim()}`);
    }
    return '';
  });

  // Removing a middle FK can leave `,,` or a trailing comma before `) ENGINE=`.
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
  // Bare string types need a length; enum/set need values we do not have here.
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
 * Inserts a batch of rows with a single multi-value INSERT, like the Go CLI.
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
  const colList = keys.map((k) => q(k)).join(', ');
  const rowPh = `(${keys.map(() => '?').join(', ')})`;
  const placeholders = rows.map(() => rowPh).join(', ');
  const values = rows.flatMap((row) => keys.map((k) => serialize(row[k])));
  await conn.query(`INSERT INTO ${tableSql} (${colList}) VALUES ${placeholders}`, values);
}

/**
 * Copies one MySQL table using SHOW CREATE TABLE + batched INSERT (snb-sync algorithm).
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
  const tgt = await connect(targetCfg);
  const tableSql = q(resource.name);
  try {
    // One dest connection so FOREIGN_KEY_CHECKS sticks for the whole table, same as Go.
    if (opts.disableFk) await tgt.query('SET FOREIGN_KEY_CHECKS = 0');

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
      const { sql } = stripForeignKeys(ddl);
      const createSql = opts.dropExisting ? sql : sql.replace(/^CREATE TABLE/, 'CREATE TABLE IF NOT EXISTS');
      await tgt.query(createSql);
    }

    const [countRows] = await src.query(`SELECT COUNT(*) AS c FROM ${tableSql}`);
    const count = Number((countRows as Array<{ c: number }>)[0]?.c ?? 0);
    if (count === 0) {
      opts.onProgress?.(0, 0);
      return { rowsWritten: 0 };
    }

    let copied = 0;
    for (let offset = 0; offset < count; offset += CLONE_BATCH) {
      throwIfAborted(opts.signal);
      const [batch] = await src.query(`SELECT * FROM ${tableSql} LIMIT ? OFFSET ?`, [CLONE_BATCH, offset]);
      const rows = batch as Record<string, unknown>[];
      if (!rows.length) break;
      await insertBatch(tgt, tableSql, rows, opts.signal);
      copied += rows.length;
      opts.onProgress?.(copied, count);
    }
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
      // COLUMN_TYPE has varchar(255) / enum('a','b') / bigint unsigned — DATA_TYPE does not.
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
      const [rows] = await conn.query(`SELECT * FROM ${q(resource.name)}`);
      for (const row of rows as Record<string, unknown>[]) {
        throwIfAborted(opts?.signal);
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

  async cloneResource(sourceCfg, targetCfg, resource, opts) {
    return cloneMysqlTable(sourceCfg, targetCfg, resource, opts);
  },

  async listDatabases(cfg) {
    const conn = await connect(withDatabase(cfg, ''));
    try {
      const [rows] = await conn.query(`SHOW DATABASES`);
      return (rows as Record<string, unknown>[]).map((row) => {
        const value = row.Database ?? row.database ?? Object.values(row)[0];
        return String(value ?? '');
      }).filter(Boolean);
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
