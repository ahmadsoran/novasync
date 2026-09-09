import sql from 'mssql';
import type { ConnectionConfig } from '@shared/types';
import { assertDatabaseName } from '@shared/uri';
import { hostOf, portOf, withDatabase } from './config';
import { inferSqlType, quoteIdent, throwIfAborted, toJsonValue, type DbAdapter, type PrepareOpts, type StreamOpts, type WriteOpts } from './types';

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
    try {
      const table = `${quoteIdent(resource.schema ?? 'dbo')}.${quoteIdent(resource.name)}`;
      const result = await pool.request().query(`SELECT * FROM ${table}`);
      for (const row of result.recordset as Record<string, unknown>[]) {
        throwIfAborted(opts?.signal);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    } finally {
      await pool.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const pool = await sql.connect(poolConfig(cfg));
    const schema = resource.schema ?? 'dbo';
    const table = `${quoteIdent(schema)}.${quoteIdent(resource.name)}`;
    try {
      if (opts.disableFk) await pool.request().query('EXEC sp_msforeachtable "ALTER TABLE ? NOCHECK CONSTRAINT all"');
      await pool.request().query(`IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = '${schema.replaceAll("'", "''")}') EXEC('CREATE SCHEMA ${quoteIdent(schema)}')`);
      if (opts.dropExisting) {
        await pool.request().query(`IF OBJECT_ID('${schema}.${resource.name}', 'U') IS NOT NULL DROP TABLE ${table}`);
      }
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns
          .map((c) => `${quoteIdent(c.name)} ${c.type || inferSqlType(null, 'mssql')}`)
          .join(', ');
        await pool.request().query(`IF OBJECT_ID('${schema}.${resource.name}', 'U') IS NULL CREATE TABLE ${table} (${cols})`);
      }
    } finally {
      await pool.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const pool = await sql.connect(poolConfig(cfg));
    const table = `${quoteIdent(resource.schema ?? 'dbo')}.${quoteIdent(resource.name)}`;
    try {
      throwIfAborted(opts?.signal);
      const keys = Object.keys(rows[0]);
      const colList = keys.map((k) => quoteIdent(k)).join(', ');
      for (const row of rows) {
        throwIfAborted(opts?.signal);
        const req = pool.request();
        keys.forEach((k, i) => req.input(`p${i}`, serialize(row[k])));
        const placeholders = keys.map((_, i) => `@p${i}`).join(', ');
        await req.query(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
      }
      return { rowsWritten: rows.length };
    } finally {
      await pool.close();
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
