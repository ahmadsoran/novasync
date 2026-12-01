import type BetterSqlite3 from 'better-sqlite3';
import type { ConnectionConfig, SyncResource } from '@shared/types';
import {
  inferSqlType,
  isAbortError,
  quoteIdent,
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
 * Reads SQLite columns on an open database.
 *
 * @param db - Open database.
 * @param resource - Table.
 * @returns Column list.
 */
function readSqliteSchemaOn(db: BetterSqlite3.Database, resource: SyncResource) {
  const cols = db.prepare(`PRAGMA table_info(${quoteIdent(resource.name)})`).all() as Array<{
    name: string;
    type: string;
    notnull: number;
  }>;
  return cols.map((c) => ({ name: c.name, type: c.type || 'TEXT', nullable: c.notnull === 0 }));
}

/**
 * Yields mapped rows from an open SQLite database.
 *
 * @param db - Open database.
 * @param resource - Table.
 * @param signal - Abort signal.
 * @returns Row generator.
 */
function* iterateSqliteRows(
  db: BetterSqlite3.Database,
  resource: SyncResource,
  signal?: AbortSignal,
): Generator<Record<string, unknown>> {
  const stmt = db.prepare(`SELECT * FROM ${quoteIdent(resource.name)}`);
  for (const row of stmt.iterate() as IterableIterator<Record<string, unknown>>) {
    throwIfAborted(signal);
    const mapped: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) mapped[k] = toJsonValue(v);
    yield mapped;
  }
}

/**
 * Creates a mapper-path SQLite table on an open database.
 *
 * @param db - Open database.
 * @param resource - Table.
 * @param opts - Prepare flags.
 */
function prepareSqliteTargetOn(db: BetterSqlite3.Database, resource: SyncResource, opts: PrepareOpts): void {
  const table = quoteIdent(resource.name);
  if (opts.disableFk) db.pragma('foreign_keys = OFF');
  if (opts.dropExisting) db.exec(`DROP TABLE IF EXISTS ${table}`);
  if (opts.includeSchema && opts.columns?.length) {
    const cols = opts.columns
      .map((c) => `${quoteIdent(c.name)} ${c.type || inferSqlType(null, 'sqlite')}`)
      .join(', ');
    db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${cols})`);
  }
}

/**
 * Writes packed small-table groups with savepoints inside one transaction.
 *
 * @param db - Open database.
 * @param batches - Per-table row groups.
 * @param opts - Abort and continue-on-error.
 * @returns Per-table results.
 */
function writeSqlitePacked(
  db: BetterSqlite3.Database,
  batches: PackedWrite[],
  opts: { signal?: AbortSignal; continueOnError?: boolean },
): PackedWriteResult[] {
  const results: PackedWriteResult[] = [];
  if (!batches.length) return results;
  db.exec('BEGIN');
  let sp = 0;
  try {
    for (const batch of batches) {
      const name = `sp_${sp}`;
      sp += 1;
      try {
        throwIfAborted(opts.signal);
        db.exec(`SAVEPOINT ${name}`);
        if (batch.rows.length) insertSqliteRows(db, batch.resource.name, batch.rows, opts.signal);
        db.exec(`RELEASE SAVEPOINT ${name}`);
        results.push({ resource: batch.resource, rowsWritten: batch.rows.length });
      } catch (error) {
        if (opts.signal?.aborted || isAbortError(error)) throw error;
        try {
          db.exec(`ROLLBACK TO SAVEPOINT ${name}`);
        } catch {
          // No savepoint.
        }
        const message = error instanceof Error ? error.message : String(error);
        results.push({ resource: batch.resource, rowsWritten: 0, error: message });
        if (!opts.continueOnError) {
          db.exec('ROLLBACK');
          throw error;
        }
      }
    }
    db.exec('COMMIT');
    return results;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Already rolled back.
    }
    throw error;
  }
}

/**
 * Opens a source job session on one SQLite handle.
 *
 * @param cfg - Source config.
 * @param opts - Abort signal.
 * @returns Source session.
 */
function openSqliteSourceJob(cfg: ConnectionConfig, opts?: { signal?: AbortSignal }): SourceJobSession {
  const db = openDb(cfg, { readonly: true, fileMustExist: true });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      db.close();
    } catch {
      // Already closed.
    }
  };
  return {
    async readSchema(resource) {
      return readSqliteSchemaOn(db, resource);
    },
    async *streamRows(resource, streamOpts) {
      yield* iterateSqliteRows(db, resource, streamOpts?.signal ?? opts?.signal);
    },
    finish: close,
    abort: close,
  };
}

/**
 * Opens a target job session on one SQLite handle (WAL, sync off for the job).
 *
 * @param cfg - Target config.
 * @param opts - Job flags.
 * @returns Target session.
 */
function openSqliteTargetJob(cfg: ConnectionConfig, opts: CloneJobOpts): TargetJobSession {
  const db = openDb(cfg);
  const previousSync = String(db.pragma('synchronous', { simple: true }) ?? '2');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = OFF');
  if (opts.disableFk) db.pragma('foreign_keys = OFF');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      db.pragma(`synchronous = ${previousSync}`);
      db.close();
    } catch {
      // Already closed.
    }
  };
  return {
    async prepareTarget(resource, prepareOpts) {
      prepareSqliteTargetOn(db, resource, prepareOpts);
    },
    async writePacked(batches) {
      return writeSqlitePacked(db, batches, opts);
    },
    async beginLoad(resource, loadOpts) {
      return openSqliteLoadSession(db, resource, loadOpts, { close: false, restoreSync: false });
    },
    finish: close,
    abort: async () => {
      try {
        db.exec('ROLLBACK');
      } catch {
        // No transaction.
      }
      await close();
    },
  };
}

/**
 * Opens a per-table SQLite load session.
 *
 * @param db - Open database.
 * @param resource - Destination table.
 * @param opts - Load options.
 * @param sessionOpts - Whether to close and restore synchronous on finish.
 * @returns Load session.
 */
function openSqliteLoadSession(
  db: BetterSqlite3.Database,
  resource: SyncResource,
  opts: LoadOpts,
  sessionOpts: { close: boolean; restoreSync: boolean; previousSync?: string },
): LoadSession {
  if (sessionOpts.restoreSync && sessionOpts.previousSync == null) {
    sessionOpts.previousSync = String(db.pragma('synchronous', { simple: true }) ?? '2');
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = OFF');
  }
  if (opts.disableFk) db.pragma('foreign_keys = OFF');
  db.exec('BEGIN');
  const restore = suspendSqliteIndexes(db, resource.name);
  let stmt: BetterSqlite3.Statement | undefined;
  let keys: string[] | undefined = opts.columns?.map((c) => c.name).filter(Boolean);
  let params: unknown[] = [];
  let finished = false;
  return {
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
        params = new Array(keys.length);
      }
      const keyCount = keys.length;
      for (let i = 0; i < rows.length; i += 1) {
        if ((i & 511) === 0) throwIfAborted(opts.signal);
        const row = rows[i];
        for (let k = 0; k < keyCount; k += 1) {
          params[k] = serialize(row[keys[k]]);
        }
        stmt.run(params);
      }
      return { rowsWritten: rows.length };
    },
    async finish() {
      if (finished) return;
      finished = true;
      db.exec('COMMIT');
      restoreSqliteIndexes(db, restore);
      if (sessionOpts.restoreSync && sessionOpts.previousSync != null) {
        db.pragma(`synchronous = ${sessionOpts.previousSync}`);
      }
      if (sessionOpts.close) db.close();
    },
    async abort() {
      if (finished) return;
      finished = true;
      try {
        db.exec('ROLLBACK');
      } catch {
        // Already closed or no transaction.
      }
      if (sessionOpts.close) {
        try {
          db.close();
        } catch {
          // Ignore.
        }
      }
    },
  };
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
    try {
      return readSqliteSchemaOn(db, resource);
    } finally {
      db.close();
    }
  },

  async *streamRows(cfg, resource, opts?: StreamOpts) {
    const db = openDb(cfg, { readonly: true, fileMustExist: true });
    try {
      yield* iterateSqliteRows(db, resource, opts?.signal);
    } finally {
      db.close();
    }
  },

  async prepareTarget(cfg, resource, opts: PrepareOpts) {
    const db = openDb(cfg);
    try {
      prepareSqliteTargetOn(db, resource, opts);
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
      return openSqliteLoadSession(db, resource, opts, { close: true, restoreSync: true });
    } catch (error) {
      db.close();
      throw error;
    }
  },

  async beginSourceJob(cfg, opts) {
    return openSqliteSourceJob(cfg, opts);
  },

  async beginTargetJob(cfg, opts) {
    return openSqliteTargetJob(cfg, opts);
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
  const tx = db.transaction((batch: Record<string, unknown>[]) => {
    insertSqliteRows(db, tableName, batch, signal);
  });
  tx(rows);
}

/**
 * Inserts rows with a prepared statement (caller owns the transaction).
 *
 * @param db - Open database.
 * @param tableName - Unquoted table name.
 * @param rows - Rows to insert.
 * @param signal - Optional abort signal.
 */
function insertSqliteRows(
  db: BetterSqlite3.Database,
  tableName: string,
  rows: Record<string, unknown>[],
  signal?: AbortSignal,
): void {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const table = quoteIdent(tableName);
  const colList = keys.map((k) => quoteIdent(k)).join(', ');
  const placeholders = keys.map(() => '?').join(', ');
  const stmt = db.prepare(`INSERT INTO ${table} (${colList}) VALUES (${placeholders})`);
  for (const row of rows) {
    throwIfAborted(signal);
    stmt.run(keys.map((k) => serialize(row[k])));
  }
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
