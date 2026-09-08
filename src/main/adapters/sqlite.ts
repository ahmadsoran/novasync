import Database from 'better-sqlite3';
import type { ConnectionConfig } from '@shared/types';
import { inferSqlType, quoteIdent, throwIfAborted, toJsonValue, type DbAdapter, type PrepareOpts, type StreamOpts, type WriteOpts } from './types';

/**
 * Resolves the SQLite file path from config.
 *
 * @param cfg - Runtime connection config.
 * @returns Absolute or relative database file path.
 * @throws When no file path is provided.
 */
function fileOf(cfg: ConnectionConfig): string {
  const file = cfg.filePath || cfg.database || cfg.host;
  if (!file) {
    throw new Error('SQLite connection needs a database file path');
  }
  return file;
}

/**
 * SQLite adapter using better-sqlite3.
 */
export const sqliteAdapter: DbAdapter = {
  id: 'sqlite',
  label: 'SQLite',
  family: 'sql',

  async test(cfg) {
    const db = new Database(fileOf(cfg));
    db.prepare('SELECT 1').get();
    db.close();
  },

  async introspect(cfg) {
    const db = new Database(fileOf(cfg));
    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all() as Array<{ name: string }>;
    const resources = tables.map((t) => {
      const count = db.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(t.name)}`).get() as { c: number };
      return {
        kind: 'table' as const,
        schema: 'main',
        name: t.name,
        rows: Number(count.c) || 0,
      };
    });
    db.close();
    return resources;
  },

  async readSchema(cfg, resource) {
    const db = new Database(fileOf(cfg), { readonly: true, fileMustExist: true });
    const cols = db.prepare(`PRAGMA table_info(${quoteIdent(resource.name)})`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
    }>;
    db.close();
    return cols.map((c) => ({ name: c.name, type: c.type || 'TEXT', nullable: c.notnull === 0 }));
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const db = new Database(fileOf(cfg), { readonly: true, fileMustExist: true });
    try {
      const stmt = db.prepare(`SELECT * FROM ${quoteIdent(resource.name)}`);
      for (const row of stmt.iterate() as IterableIterator<Record<string, unknown>>) {
        throwIfAborted(opts?.signal);
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
        yield mapped;
      }
    } finally {
      db.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const db = new Database(fileOf(cfg));
    const table = quoteIdent(resource.name);
    try {
      if (opts.disableFk) db.pragma('foreign_keys = OFF');
      if (opts.dropExisting) db.exec(`DROP TABLE IF EXISTS ${table}`);
      if (opts.includeSchema && opts.columns?.length) {
        const cols = opts.columns
          .map((c) => `${quoteIdent(c.name)} ${c.type || inferSqlType(null, 'sqlite')}`)
          .join(', ');
        db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${cols})`);
      }
    } finally {
      db.close();
    }
  },

  async writeRows(cfg, resource, rows, opts?: WriteOpts) {
    if (!rows.length) return { rowsWritten: 0 };
    const db = new Database(fileOf(cfg));
    const table = quoteIdent(resource.name);
    try {
      throwIfAborted(opts?.signal);
      if (opts?.disableFk) db.pragma('foreign_keys = OFF');
      const keys = Object.keys(rows[0]);
      const colList = keys.map((k) => quoteIdent(k)).join(', ');
      const placeholders = keys.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
      const tx = db.transaction((batch: Record<string, unknown>[]) => {
        for (const row of batch) {
          throwIfAborted(opts?.signal);
          stmt.run(keys.map((k) => serialize(row[k])));
        }
      });
      tx(rows);
      return { rowsWritten: rows.length };
    } finally {
      db.close();
    }
  },
};

/**
 * Converts JSON-mapped values for better-sqlite3.
 *
 * @param value - Cell value.
 * @returns Driver-safe value.
 */
function serialize(value: unknown): unknown {
  if (value && typeof value === 'object') return JSON.stringify(value);
  return value ?? null;
}
