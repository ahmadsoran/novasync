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
  tables: SyncResource[];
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
  resources: Array<{ schema?: string; name: string; kind: ResourceKind }>;
  includeSchema: boolean;
  continueOnError: boolean;
  dropExisting: boolean;
  disableFk: boolean;
};

export type TermTone = 'cmd' | 'default' | 'muted' | 'success' | 'warn' | 'error';

export type TermLine = {
  text: string;
  tone: TermTone;
};

export type SyncProgress = {
  resource: string;
  index: number;
  total: number;
  rowsCopied: number;
  rowsTotal?: number;
};

export type SyncDone = {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  resourcesSynced: number;
  rowsCopied: number;
};

export type MappingWarning = {
  lossy: boolean;
  summary: string;
};

export type OpenFileFilter = {
  name: string;
  extensions: string[];
};
