/**
 * Shared types used by the Electron main process, preload bridge, and renderer UI.
 */

export type DbEngine =
  | 'postgres'
  | 'mysql'
  | 'sqlite'
  | 'mssql'
  | 'duckdb'
  | 'mongodb'
  | 'redis'
  | 'elasticsearch';

export type EngineFamily = 'sql' | 'document' | 'kv' | 'search';

export type ConnectionKind = 'cloud' | 'local';

export type ConnectionStatus = 'connected' | 'idle' | 'error';

export type ResourceKind = 'table' | 'view' | 'collection' | 'index' | 'keyspace' | 'bucket' | 'graph';

/**
 * A syncable object inside a database (table, collection, index, key group).
 */
export type SyncResource = {
  kind: ResourceKind;
  schema?: string;
  name: string;
  rows?: number;
  sizeBytes?: number;
};

export type ColumnOrField = {
  name: string;
  type: string;
  nullable?: boolean;
};

export type WriteStats = {
  rowsWritten: number;
};

/**
 * Connection fields collected from the UI. Password is never persisted in plaintext.
 */
export type ConnectionConfig = {
  host: string;
  port: string;
  database: string;
  username: string;
  password?: string;
  ssl: boolean;
  uri?: string;
  filePath?: string;
  authDatabase?: string;
  redisDb?: number;
  apiKey?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

/**
 * Saved connection as shown in the renderer. Secrets stay in the main process.
 */
export type Connection = {
  id: string;
  name: string;
  kind: ConnectionKind;
  engine: DbEngine;
  host: string;
  port: string;
  database: string;
  username: string;
  ssl: boolean;
  status: ConnectionStatus;
  provider?: string;
  uri?: string;
  filePath?: string;
  authDatabase?: string;
  redisDb?: number;
  lastError?: string;
  folderId?: string;
  tables: SyncResource[];
};

/**
 * User-created sidebar folder. Nested under Cloud or Local by `kind`.
 */
export type ConnectionFolder = {
  id: string;
  name: string;
  color: string;
  kind: ConnectionKind;
  collapsed?: boolean;
};

export type ConnectionInput = Omit<Connection, 'status' | 'tables' | 'lastError'> & {
  password?: string;
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

export type TestConnectionResult = {
  ok: boolean;
  error?: string;
};

export type IntrospectResult = {
  ok: boolean;
  resources: SyncResource[];
  error?: string;
};

export type SyncJobOptions = {
  sourceId: string;
  targetId: string;
  resources: SyncResource[];
  includeSchema: boolean;
  continueOnError: boolean;
  dropExisting: boolean;
  disableFk: boolean;
  /** When true, CREATE DATABASE on the target server then sync into it. */
  clone?: boolean;
  /** Catalog name to create / sync into when `clone` is set. */
  cloneDatabase?: string;
};

export type TermTone = 'cmd' | 'default' | 'muted' | 'success' | 'warn' | 'error';

export type TermLine = {
  text: string;
  tone: TermTone;
};

/**
 * Live sync progress. Percent is rows-copied / rows-remaining for the whole
 * job so the bar never jumps to 100% while tables are still transferring.
 */
export type SyncProgress = {
  resource: string;
  index: number;
  total: number;
  /** Rows written for the current table/collection. */
  rowsCopied: number;
  /** Expected rows for the current table, when known. */
  rowsTotal?: number;
  /** Rows written across every resource so far. */
  jobRowsCopied: number;
  /** Expected rows for the whole job (introspected counts, then COUNT adjustments). */
  jobRowsTotal: number;
  /** Rows still left to copy for the job. */
  remaining: number;
  /** 0–99 while running; the UI snaps to 100% only on `sync:done`. */
  percent: number;
};

export type SyncDone = {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  resourcesSynced: number;
  rowsCopied: number;
  /** New or reused local connection created after a clone sync. */
  clonedConnectionId?: string;
};

export type ListDatabasesResult = {
  ok: boolean;
  databases: string[];
  error?: string;
};

export type MappingWarning = {
  lossy: boolean;
  summary: string;
};

export type OpenFileFilter = {
  name: string;
  extensions: string[];
};

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error';

/**
 * Snapshot of the GitHub OTA auto-updater state shared with the renderer.
 */
export type UpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  availableVersion?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  downloadPercent?: number;
  /** False when the running build cannot apply updates in-place (e.g. .deb/.rpm or unsigned macOS). */
  canAutoInstall: boolean;
  error?: string;
  /** True when the latest check was explicitly triggered by the user. */
  manual?: boolean;
};
