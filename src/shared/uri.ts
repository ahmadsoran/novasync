import type { ConnectionInput, DbEngine } from './types';

/**
 * Discrete connection fields extracted from a URI. Password is never returned.
 */
export type ParsedConnectionUri = {
  host: string;
  port: string;
  database: string;
  username: string;
  ssl: boolean;
  redisDb?: number;
};

/**
 * Engines that can list catalogs and CREATE DATABASE on a server.
 */
export const SERVER_CATALOG_ENGINES: DbEngine[] = [
  'postgres',
  'mysql',
  'mssql',
  'mongodb',
];

/**
 * Sidebar folder color palette (hex). First color is the default.
 */
export const FOLDER_COLOR_PALETTE = [
  '#6366f1',
  '#22c55e',
  '#eab308',
  '#f97316',
  '#ef4444',
  '#06b6d4',
  '#a855f7',
  '#94a3b8',
] as const;

const SYSTEM_DATABASES: Partial<Record<DbEngine, readonly string[]>> = {
  postgres: ['postgres', 'template0', 'template1'],
  mysql: ['information_schema', 'performance_schema', 'mysql', 'sys'],
  mssql: ['master', 'model', 'msdb', 'tempdb'],
  mongodb: ['admin', 'local', 'config'],
};

/**
 * Returns whether an engine can list / create databases on a server.
 *
 * @param engine - Engine identifier.
 * @returns True for Postgres, MySQL, MSSQL, and MongoDB.
 */
export function engineHasServerCatalog(engine: DbEngine): boolean {
  return SERVER_CATALOG_ENGINES.includes(engine);
}

/**
 * Returns whether a catalog name is a built-in system database.
 *
 * @param engine - Engine identifier.
 * @param name - Database / catalog name.
 * @returns True when the name should be hidden from server import by default.
 */
export function isSystemDatabase(engine: DbEngine, name: string): boolean {
  if (engine === 'postgres' && /^template/i.test(name)) return true;
  const list = SYSTEM_DATABASES[engine];
  if (!list) return false;
  return list.some((n) => n.toLowerCase() === name.toLowerCase());
}

/**
 * Drops system catalogs from a server listing.
 *
 * @param engine - Engine identifier.
 * @param names - Raw database names from the adapter.
 * @returns User databases only.
 */
export function filterSystemDatabases(engine: DbEngine, names: string[]): string[] {
  return names.filter((name) => !isSystemDatabase(engine, name));
}

/**
 * Rejects empty or dangerous database names before CREATE DATABASE.
 *
 * @param name - Proposed database name.
 * @returns Trimmed name.
 * @throws When the name is empty, too long, or contains NUL / path separators.
 */
export function assertDatabaseName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Database name is required');
  }
  if (trimmed.length > 128) {
    throw new Error('Database name is too long');
  }
  if (/[\0\\/]/.test(trimmed)) {
    throw new Error('Database name contains invalid characters');
  }
  return trimmed;
}

/**
 * Builds a unique connection id from a display name.
 *
 * @param name - Human-readable name used as the slug prefix.
 * @returns Id like `production-m1abc123`.
 */
export function makeConnectionId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'connection';
  return `${slug}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Parses a connection URI into display / persist fields. Password is discarded.
 *
 * @param engine - Engine identifier (used for Redis DB index and ADO.NET MSSQL).
 * @param uri - Raw connection string from the form.
 * @returns Parsed fields, or null when the string is not a usable URI.
 */
export function parseConnectionUri(
  engine: DbEngine,
  uri: string,
): ParsedConnectionUri | null {
  const raw = uri.trim();
  if (!raw) return null;
  const ado = engine === 'mssql' ? parseAdoNet(raw) : null;
  if (ado) return ado;
  const url = tryUrl(raw);
  if (!url) return null;
  const database =
    engine === 'redis' || engine === 'elasticsearch'
      ? ''
      : decodeURIComponent(url.pathname.replace(/^\//, '').split('/')[0] ?? '');
  const redisPath = url.pathname.replace(/^\//, '');
  const redisDb =
    engine === 'redis' && redisPath && /^\d+$/.test(redisPath)
      ? Number(redisPath)
      : undefined;
  return {
    host: url.hostname || '',
    port: url.port || '',
    database,
    username: decodeURIComponent(url.username || ''),
    ssl: detectSsl(url),
    redisDb,
  };
}

/**
 * Fills empty host/port/username/ssl (and Redis DB) from a stored URI.
 * Database is left untouched so an empty name still means "import all catalogs".
 *
 * @param input - Connection payload from the form or IPC.
 * @returns Copy with missing discrete fields backfilled.
 */
export function backfillFromUri(input: ConnectionInput): ConnectionInput {
  if (!input.uri) return input;
  const parsed = parseConnectionUri(input.engine, input.uri);
  if (!parsed) return input;
  return {
    ...input,
    host: input.host.trim() || parsed.host,
    port: input.port.trim() || parsed.port,
    username: input.username.trim() || parsed.username,
    ssl: input.ssl || parsed.ssl,
    redisDb:
      input.engine === 'redis'
        ? (input.redisDb ?? parsed.redisDb ?? 0)
        : input.redisDb,
  };
}

/**
 * Returns a stored URI with the password stripped for display.
 *
 * @param uri - Full connection string (may include a password).
 * @returns Redacted URI, or the original string if it cannot be parsed.
 */
export function redactStoredUri(uri: string): string {
  try {
    const url = new URL(uri);
    url.password = '';
    return url.toString().replace(':@', '@');
  } catch {
    return uri.replace(/\/\/([^/@]+)@/, '//***@');
  }
}

/**
 * Rewrites the database (path) segment of a URL-style connection string.
 *
 * @param uri - Original URI.
 * @param database - Catalog name to place in the path (empty clears it).
 * @returns Updated URI, or the original string when parsing fails.
 */
export function replaceUriDatabase(uri: string, database: string): string {
  try {
    const url = new URL(uri);
    url.pathname = database ? `/${database}` : '/';
    return url.toString();
  } catch {
    return uri;
  }
}

/**
 * Parses a URL string without throwing.
 *
 * @param raw - Candidate URI.
 * @returns URL instance or null.
 */
function tryUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * Detects TLS from common query flags (`ssl`, `sslmode`, `tls`, `encrypt`).
 *
 * @param url - Parsed connection URL.
 * @returns True when the URI requests encryption.
 */
function detectSsl(url: URL): boolean {
  if (url.protocol === 'https:') return true;
  const params = url.searchParams;
  const ssl = params.get('ssl') ?? params.get('tls') ?? params.get('encrypt');
  if (ssl && /^(true|1|require)$/i.test(ssl)) return true;
  const sslmode = params.get('sslmode');
  if (sslmode && /^(require|verify-ca|verify-full)$/i.test(sslmode)) return true;
  return false;
}

/**
 * Parses ADO.NET / ODBC-style SQL Server connection strings.
 *
 * @param raw - `Server=...;Database=...` string.
 * @returns Parsed fields, or null when the string is not ADO.NET style.
 */
function parseAdoNet(raw: string): ParsedConnectionUri | null {
  if (!/(^|;)\s*(server|data source)\s*=/i.test(raw)) return null;
  const parts: Record<string, string> = {};
  for (const chunk of raw.split(';')) {
    const idx = chunk.indexOf('=');
    if (idx <= 0) continue;
    const key = chunk.slice(0, idx).trim().toLowerCase();
    const value = chunk.slice(idx + 1).trim();
    if (key) parts[key] = value;
  }
  const server = parts.server || parts['data source'] || '';
  const [host, portPart] = server.split(',');
  return {
    host: host.trim(),
    port: (portPart || parts.port || '').trim(),
    database: (parts.database || parts['initial catalog'] || '').trim(),
    username: (parts['user id'] || parts.uid || parts.user || '').trim(),
    ssl: /^(true|yes|1)$/i.test(parts.encrypt || ''),
  };
}
