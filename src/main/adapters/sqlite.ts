import type BetterSqlite3 from 'better-sqlite3';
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

type SqliteCtor = typeof import('better-sqlite3');

let sqliteCtor: SqliteCtor | undefined;

/**
 * Lazy-loads better-sqlite3 so a missing native addon does not crash the app
 * at import time (webpack leaves this module as a runtime require).
 *
 * @returns The better-sqlite3 constructor.
 * @throws When the native binding is missing or built for the wrong ABI.
 */
function loadSqlite(): SqliteCtor {
  if (sqliteCtor) return sqliteCtor;
  try {
    // External native addon; packaged via forge packageAfterCopy, not webpack.
    sqliteCtor = require('better-sqlite3') as SqliteCtor;
    return sqliteCtor;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `SQLite native addon is unavailable in this Electron build. Rebuild better-sqlite3 for Electron. (${detail})`,
    );
  }
}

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
 * Opens a SQLite database with the native addon.
 *
 * @param cfg - Runtime connection config.
 * @param options - better-sqlite3 open options.
 * @returns Live database handle.
 */
function openDb(cfg: ConnectionConfig, options?: BetterSqlite3.Options): BetterSqlite3.Database {
  const Database = loadSqlite();
  return new Database(fileOf(cfg), options);
}

/**
 * SQLite adapter using better-sqlite3.
 */
export const sqliteAdapter: DbAdapter = {
  id: 'sqlite',
  label: 'SQLite',
  family: 'sql',

  async test(cfg) {
    const db = openDb(cfg);
    db.prepare('SELECT 1').get();
    db.close();
  },

  async introspect(cfg) {
    const db = openDb(cfg);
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
    const db = openDb(cfg, { readonly: true, fileMustExist: true });
    const cols = db.prepare(`PRAGMA table_info(${quoteIdent(resource.name)})`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
    }>;
    db.close();
    return cols.map((c) => ({ name: c.name, type: c.type || 'TEXT', nullable: c.notnull === 0 }));
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const db = openDb(cfg, { readonly: true, fileMustExist: true });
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
    const db = openDb(cfg);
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
    const db = openDb(cfg);
    try {
      throwIfAborted(opts?.signal);
      if (opts?.disableFk) db.pragma('foreign_keys = OFF');
      insertSqliteBatch(db, resource.name, rows, opts?.signal);
      return { rowsWritten: rows.length };
    } finally {
      db.close();
    }
  },

  async beginLoad(cfg, resource, opts: LoadOpts) {
    const db = openDb(cfg);
    try {
      const previousSync = String(db.pragma('synchronous', { simple: true }) ?? '2');
      db.pragma('journal_mode = WAL');
      db.pragma('synchronous = OFF');
      if (opts.disableFk) db.pragma('foreign_keys = OFF');
      db.exec('BEGIN');
      const restore = suspendSqliteIndexes(db, resource.name);
      let stmt: BetterSqlite3.Statement | undefined;
      let keys: string[] | undefined = opts.columns?.map((c) => c.name).filter(Boolean);
      let finished = false;

      const session: LoadSession = {
        method: 'SQLite transaction',
        async writeBatch(rows) {
          throwIfAborted(opts.signal);
          if (!rows.length) return { rowsWritten: 0 };
          if (!keys?.length) keys = Object.keys(rows[0]);
          if (!stmt) {
            const table = quoteIdent(resource.name);
            const colList = keys.map((k) => quoteIdent(k)).join(', ');
            const placeholders = keys.map(() => '?').join(', ');
            stmt = db.prepare(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
          }
          for (const row of rows) {
            throwIfAborted(opts.signal);
            stmt.run(keys.map((k) => serialize(row[k])));
          }
          return { rowsWritten: rows.length };
        },
        async finish() {
          if (finished) return;
          finished = true;
          db.exec('COMMIT');
          restoreSqliteIndexes(db, restore);
          db.pragma(`synchronous = ${previousSync}`);
          db.close();
        },
        async abort() {
          if (finished) return;
          finished = true;
          try {
            db.exec('ROLLBACK');
          } catch {
            // Already closed or no transaction.
          }
          try {
            db.close();
          } catch {
            // Ignore.
          }
        },
      };
      return session;
    } catch (error) {
      db.close();
      throw error;
    }
  },
};

/**
 * Inserts a batch inside one better-sqlite3 transaction (fallback path).
 *
 * @param db - Open database.
 * @param tableName - Unquoted table name.
 * @param rows - Rows to insert.
 * @param signal - Optional abort signal.
 */
function insertSqliteBatch(
  db: BetterSqlite3.Database,
  tableName: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): void {
  const keys = Object.keys(rows[0]);
  const table = quoteIdent(tableName);
  const colList = keys.map((k) => quoteIdent(k)).join(', ');
  const placeholders = keys.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
  const tx = db.transaction((batch: Record<string, unknown>[]) => {
    for (const row of batch) {
      throwIfAborted(signal);
      stmt.run(keys.map((k) => serialize(row[k])));
    }
  });
  tx(rows);
}

/**
 * Drops user-created secondary indexes so the load is not updating them per row.
 *
 * @param db - Open database.
 * @param tableName - Unquoted table name.
 * @returns CREATE INDEX SQL to run after COMMIT.
 */
function suspendSqliteIndexes(db: BetterSqlite3.Database, tableName: string): string[] {
  const indexes = db
    .prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`,
    )
    .all(tableName) as Array<{ name: string; sql: string }>;
  const restore: string[] = [];
  for (const idx of indexes) {
    restore.push(idx.sql);
    db.exec(`DROP INDEX IF EXISTS ${quoteIdent(idx.name)}`);
  }
  return restore;
}

/**
 * Recreates dropped SQLite indexes.
 *
 * @param db - Open database.
 * @param statements - CREATE INDEX SQL from sqlite_master.
 */
function restoreSqliteIndexes(db: BetterSqlite3.Database, statements: string[]): void {
  for (const sql of statements) {
    try {
      db.exec(sql);
    } catch {
      // Duplicate index after a partial drop is harmless.
    }
  }
}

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
