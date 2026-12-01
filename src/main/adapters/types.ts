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
 * Job-level options shared by clone sessions and target load sessions.
 *
 * @property dropExisting - Drop destination objects before recreating them.
 * @property disableFk - Session-disable foreign key checks on the destination.
 * @property includeSchema - Recreate table DDL from the source engine.
 * @property signal - Abort signal for cancel.
 * @property continueOnError - Isolate per-table failures with savepoints / commits.
 */
export type CloneJobOpts = {
  dropExisting: boolean;
  disableFk: boolean;
  includeSchema: boolean;
  signal?: AbortSignal;
  continueOnError?: boolean;
};

/**
 * One table's rows inside a cross-table 5k flush.
 *
 * @property resource - Destination table.
 * @property rows - Rows to insert into that table only.
 */
export type PackedWrite = {
  resource: SyncResource;
  rows: Record<string, unknown>[];
};

/**
 * Result of writing one table inside a packed flush.
 *
 * @property resource - Table that was written (or skipped on error).
 * @property rowsWritten - Rows committed for this table.
 * @property error - Set when this table failed and was isolated from the rest.
 */
export type PackedWriteResult = {
  resource: SyncResource;
  rowsWritten: number;
  error?: string;
};

/**
 * Same-engine clone that keeps one source and one target connection for the
 * whole job, so tiny tables do not pay connect/teardown per object.
 */
export type CloneJobSession = {
  /** Method used for packed small-table flushes (`packed INSERT`, …). */
  packMethod: string;
  /** Method used for large-table bulk copy (`streaming COPY`, `LOAD DATA`, …). */
  largeMethod: string;
  /**
   * Creates (or replaces) the destination table. DDL only; no row copy.
   *
   * @param resource - Table to prepare on the target.
   */
  prepareTable(resource: SyncResource): Promise<void>;
  /**
   * Streams source rows on the shared source connection.
   *
   * @param resource - Source table.
   * @returns Row iterable (native driver values, not JSON-mapped).
   */
  streamRows(resource: SyncResource): AsyncIterable<Record<string, unknown>>;
  /**
   * Writes buffered small-table rows, grouped by table, in one flush.
   *
   * @param batches - Per-table row groups totaling about one write batch.
   * @returns Per-table write results (errors isolated when continueOnError).
   */
  writePacked(batches: PackedWrite[]): Promise<PackedWriteResult[]>;
  /**
   * Recreates indexes / FKs after a small table's rows are fully written.
   *
   * @param resources - Tables that just completed a packed flush.
   */
  finalizeTables?(resources: SyncResource[]): Promise<void>;
  /**
   * Native bulk copy for a large table on the shared connections.
   *
   * @param resource - Table to copy.
   * @param opts - Progress callback; totals may be estimates.
   * @returns Rows written.
   */
  copyLarge(
    resource: SyncResource,
    opts?: { onProgress?: (copied: number, total?: number) => void },
  ): Promise<WriteStats>;
  /**
   * Commits leftover work and closes both connections.
   */
  finish(): Promise<void>;
  /**
   * Rolls back in-flight work and closes both connections.
   */
  abort(): Promise<void>;
};

/**
 * Source connection held open for the whole mapper job.
 */
export type SourceJobSession = {
  /**
   * Reads column metadata on the shared source connection.
   *
   * @param resource - Source table or collection.
   * @returns Column list, or empty when the engine has no schema.
   */
  readSchema?(resource: SyncResource): Promise<ColumnOrField[]>;
  /**
   * Streams rows without opening a new source connection.
   *
   * @param resource - Source object.
   * @param opts - Abort signal.
   * @returns JSON-safe row iterable.
   */
  streamRows(resource: SyncResource, opts?: StreamOpts): AsyncIterable<Record<string, unknown>>;
  /**
   * Closes the source connection.
   */
  finish(): Promise<void>;
  /**
   * Closes the source connection after cancel.
   */
  abort(): Promise<void>;
};

/**
 * Target connection held open for the whole mapper job.
 */
export type TargetJobSession = {
  /**
   * Creates the destination object on the shared target connection.
   *
   * @param resource - Destination table.
   * @param opts - Drop / FK / column flags.
   */
  prepareTarget(resource: SyncResource, opts: PrepareOpts): Promise<void>;
  /**
   * Writes packed small-table groups without dropping indexes.
   *
   * @param batches - Per-table row groups.
   * @returns Per-table write results.
   */
  writePacked(batches: PackedWrite[]): Promise<PackedWriteResult[]>;
  /**
   * Opens a bulk-load session that does **not** close the job connection
   * on `finish` / `abort` (the job session owns the socket).
   *
   * @param resource - Destination table.
   * @param opts - Abort, FK, and optional column list.
   * @returns Load session for one large table.
   */
  beginLoad(resource: SyncResource, opts: LoadOpts): Promise<LoadSession>;
  /**
   * Closes the target connection after the job.
   */
  finish(): Promise<void>;
  /**
   * Rolls back in-flight work and closes the target connection.
   */
  abort(): Promise<void>;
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
   * Opens one source and one target connection for the whole same-engine job.
   *
   * @param sourceCfg - Source connection config.
   * @param targetCfg - Target connection config.
   * @param opts - Drop/FK/schema flags plus abort and continue-on-error.
   * @returns Session that copies many tables without reconnecting.
   */
  beginCloneJob?(
    sourceCfg: ConnectionConfig,
    targetCfg: ConnectionConfig,
    opts: CloneJobOpts,
  ): Promise<CloneJobSession>;
  /**
   * Opens one source connection reused for schema reads and row streams.
   *
   * @param cfg - Source connection config.
   * @param opts - Abort signal.
   * @returns Source session closed by `finish` / `abort`.
   */
  beginSourceJob?(cfg: ConnectionConfig, opts?: { signal?: AbortSignal }): Promise<SourceJobSession>;
  /**
   * Opens one target connection reused for prepare, packed writes, and loads.
   *
   * @param cfg - Target connection config.
   * @param opts - Drop/FK/schema flags plus abort and continue-on-error.
   * @returns Target session closed by `finish` / `abort`.
   */
  beginTargetJob?(cfg: ConnectionConfig, opts: CloneJobOpts): Promise<TargetJobSession>;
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
 * Returns true when an error represents job cancellation.
 *
 * @param error - Thrown value.
 * @returns Whether `error` is an `AbortError`.
 */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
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
 * Races an async operation against an AbortSignal so stalled driver calls
 * fail immediately when the user cancels a sync job.
 *
 * @param promise - Pending async operation.
 * @param signal - Optional abort signal.
 * @returns Resolved value of `promise`.
 * @throws AbortError immediately when `signal` aborts.
 */
export function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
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
