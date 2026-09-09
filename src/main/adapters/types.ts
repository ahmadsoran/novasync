import type {
  ColumnOrField,
  ConnectionConfig,
  DbEngine,
  EngineFamily,
  SyncResource,
  WriteStats,
} from '@shared/types';

export type StreamOpts = {
  signal?: AbortSignal;
};

export type PrepareOpts = {
  dropExisting: boolean;
  disableFk: boolean;
  includeSchema: boolean;
  columns?: ColumnOrField[];
};

export type WriteOpts = {
  signal?: AbortSignal;
  disableFk: boolean;
};

/**
 * Options for a long-lived bulk-load session on the target.
 *
 * @property signal - Abort signal for cancel.
 * @property disableFk - Session-disable foreign key checks on the destination.
 * @property columns - Column order for COPY / LOAD DATA when already known.
 */
export type LoadOpts = WriteOpts & {
  columns?: ColumnOrField[];
};

/**
 * One open target connection used to ingest many batches without reconnecting.
 */
export type LoadSession = {
  /** Human-readable path shown in the sync terminal (`COPY`, `LOAD DATA`, …). */
  method: string;
  writeBatch(rows: Record<string, unknown>[]): Promise<WriteStats>;
  finish(): Promise<void>;
  abort(): Promise<void>;
};

/**
 * Options for same-engine native clone (native DDL + bulk load).
 *
 * @property dropExisting - Drop the destination table before recreating it.
 * @property disableFk - Session-disable foreign key checks on the destination.
 * @property includeSchema - Recreate table DDL from the source engine.
 * @property signal - Abort signal for cancel.
 * @property onProgress - Called after each inserted batch with copied/total row counts.
 */
export type CloneOpts = {
  dropExisting: boolean;
  disableFk: boolean;
  includeSchema: boolean;
  signal?: AbortSignal;
  onProgress?: (copied: number, total: number) => void;
};

/**
 * Database adapter contract. Each engine implements this in the main process.
 */
export interface DbAdapter {
  id: DbEngine;
  label: string;
  family: EngineFamily;
  defaultPort?: number;
  test(cfg: ConnectionConfig): Promise<void>;
  introspect(cfg: ConnectionConfig): Promise<SyncResource[]>;
  readSchema?(cfg: ConnectionConfig, resource: SyncResource): Promise<ColumnOrField[]>;
  streamRows(
    cfg: ConnectionConfig,
    resource: SyncResource,
    opts?: StreamOpts,
  ): AsyncIterable<Record<string, unknown>>;
  prepareTarget(cfg: ConnectionConfig, resource: SyncResource, opts: PrepareOpts): Promise<void>;
  writeRows(
    cfg: ConnectionConfig,
    resource: SyncResource,
    rows: Record<string, unknown>[],
    opts?: WriteOpts,
  ): Promise<WriteStats>;
  /**
   * Opens one target connection for the whole table so bulk COPY / LOAD DATA /
   * INSERT can reuse a transaction instead of reconnecting every batch.
   *
   * @param cfg - Target connection config.
   * @param resource - Destination table.
   * @param opts - Abort, FK, and optional column list.
   * @returns Session whose `finish` commits and whose `abort` rolls back.
   */
  beginLoad?(
    cfg: ConnectionConfig,
    resource: SyncResource,
    opts: LoadOpts,
  ): Promise<LoadSession>;
  /**
   * Wipes the destination store once per job (Redis FLUSHDB, etc.).
   * Called before resource copies when the user turns on Clear data.
   *
   * @param cfg - Target connection config.
   * @returns Resolves when the store is empty.
   * @throws When the destination is unreachable.
   */
  clearData?(cfg: ConnectionConfig): Promise<void>;
  /**
   * Same-engine native clone. Copies DDL + rows without the JSON mapper.
   *
   * @param sourceCfg - Source connection config.
   * @param targetCfg - Target connection config.
   * @param resource - Table to clone.
   * @param opts - Drop/FK/schema flags plus abort + progress.
   * @returns Rows written to the target.
   */
  cloneResource?(
    sourceCfg: ConnectionConfig,
    targetCfg: ConnectionConfig,
    resource: SyncResource,
    opts: CloneOpts,
  ): Promise<WriteStats>;
  /**
   * Lists catalog names on the server. Connects via a maintenance database
   * when `cfg.database` is empty.
   *
   * @param cfg - Server connection (database name optional).
   * @returns Database / catalog names (including system catalogs).
   */
  listDatabases?(cfg: ConnectionConfig): Promise<string[]>;
  /**
   * Creates a database on the server if it does not already exist.
   *
   * @param cfg - Server connection used to reach a maintenance catalog.
   * @param name - Database name to create.
   */
  ensureDatabase?(cfg: ConnectionConfig, name: string): Promise<void>;
  close?(cfg: ConnectionConfig): Promise<void>;
}

/**
 * Throws if an abort signal has already fired.
 *
 * @param signal - Optional abort signal.
 * @throws When the sync job was cancelled.
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw abortError();
  }
}

/**
 * Builds a named abort error for cancelled sync jobs.
 *
 * @returns Error with `name` set to `AbortError`.
 */
export function abortError(): Error {
  const err = new Error('Sync cancelled');
  err.name = 'AbortError';
  return err;
}

/**
 * Formats byte counts for introspection UI.
 *
 * @param bytes - Size in bytes.
 * @returns Human-readable size.
 */
export function formatSize(bytes: number): string {
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(1)} GB`;
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/**
 * Quotes an identifier for generic SQL engines.
 *
 * @param ident - Table or column name.
 * @param quote - Quote character.
 * @returns Quoted identifier.
 */
export function quoteIdent(ident: string, quote = '"'): string {
  return `${quote}${ident.replaceAll(quote, quote + quote)}${quote}`;
}

/**
 * Infers a loose SQL column type from a JS value for heterogeneous sync.
 *
 * @param value - Sample cell value.
 * @param dialect - Target SQL dialect family.
 * @returns SQL type name.
 */
export function inferSqlType(value: unknown, dialect: 'postgres' | 'mysql' | 'sqlite' | 'mssql' | 'duckdb'): string {
  if (value === null || value === undefined) {
    return dialect === 'postgres' ? 'TEXT' : 'TEXT';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? (dialect === 'postgres' ? 'BIGINT' : 'INTEGER') : 'DOUBLE PRECISION';
  }
  if (typeof value === 'boolean') {
    return dialect === 'mysql' ? 'TINYINT(1)' : dialect === 'mssql' ? 'BIT' : 'BOOLEAN';
  }
  if (value instanceof Date) {
    return dialect === 'mssql' ? 'DATETIME2' : 'TIMESTAMP';
  }
  if (typeof value === 'object') {
    if (dialect === 'postgres') return 'JSONB';
    if (dialect === 'mysql') return 'JSON';
    if (dialect === 'mssql') return 'NVARCHAR(MAX)';
    return 'TEXT';
  }
  if (dialect === 'mssql') return 'NVARCHAR(MAX)';
  if (dialect === 'mysql') return 'LONGTEXT';
  return 'TEXT';
}

/**
 * Serializes a value so it can round-trip through the JSON mapper.
 *
 * @param value - Cell or document field.
 * @returns JSON-safe value.
 */
export function toJsonValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return { $binary: value.toString('base64') };
  if (typeof value === 'bigint') return value.toString();
  return value;
}
