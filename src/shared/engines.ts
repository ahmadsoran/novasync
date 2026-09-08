import type { DbEngine, EngineFamily, ResourceKind } from './types';

export type EngineMeta = {
  id: DbEngine;
  label: string;
  family: EngineFamily;
  defaultPort: string;
  resourceLabel: string;
  resourceKind: ResourceKind;
  usesHost: boolean;
  usesDatabase: boolean;
  usesAuth: boolean;
  usesFile: boolean;
  usesUri: boolean;
  usesRedisDb: boolean;
  usesApiKey: boolean;
};

/**
 * Catalog of engines shown in the connection picker, grouped by family.
 */
export const ENGINE_CATALOG: EngineMeta[] = [
  {
    id: 'postgres',
    label: 'PostgreSQL',
    family: 'sql',
    defaultPort: '5432',
    resourceLabel: 'Tables',
    resourceKind: 'table',
    usesHost: true,
    usesDatabase: true,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'mysql',
    label: 'MySQL / MariaDB',
    family: 'sql',
    defaultPort: '3306',
    resourceLabel: 'Tables',
    resourceKind: 'table',
    usesHost: true,
    usesDatabase: true,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'mssql',
    label: 'SQL Server',
    family: 'sql',
    defaultPort: '1433',
    resourceLabel: 'Tables',
    resourceKind: 'table',
    usesHost: true,
    usesDatabase: true,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'sqlite',
    label: 'SQLite',
    family: 'sql',
    defaultPort: '',
    resourceLabel: 'Tables',
    resourceKind: 'table',
    usesHost: false,
    usesDatabase: false,
    usesAuth: false,
    usesFile: true,
    usesUri: false,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'duckdb',
    label: 'DuckDB',
    family: 'sql',
    defaultPort: '',
    resourceLabel: 'Tables',
    resourceKind: 'table',
    usesHost: false,
    usesDatabase: false,
    usesAuth: false,
    usesFile: true,
    usesUri: false,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'mongodb',
    label: 'MongoDB',
    family: 'document',
    defaultPort: '27017',
    resourceLabel: 'Collections',
    resourceKind: 'collection',
    usesHost: true,
    usesDatabase: true,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: false,
    usesApiKey: false,
  },
  {
    id: 'redis',
    label: 'Redis / Valkey',
    family: 'kv',
    defaultPort: '6379',
    resourceLabel: 'Key groups',
    resourceKind: 'bucket',
    usesHost: true,
    usesDatabase: false,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: true,
    usesApiKey: false,
  },
  {
    id: 'elasticsearch',
    label: 'Elasticsearch / OpenSearch',
    family: 'search',
    defaultPort: '9200',
    resourceLabel: 'Indices',
    resourceKind: 'index',
    usesHost: true,
    usesDatabase: false,
    usesAuth: true,
    usesFile: false,
    usesUri: true,
    usesRedisDb: false,
    usesApiKey: true,
  },
];

export const ENGINE_LABELS: Record<DbEngine, string> = Object.fromEntries(
  ENGINE_CATALOG.map((e) => [e.id, e.label]),
) as Record<DbEngine, string>;

export const ENGINE_DEFAULT_PORT: Record<DbEngine, string> = Object.fromEntries(
  ENGINE_CATALOG.map((e) => [e.id, e.defaultPort]),
) as Record<DbEngine, string>;

export const FAMILY_LABELS: Record<EngineFamily, string> = {
  sql: 'SQL',
  document: 'Document',
  kv: 'Key-value',
  search: 'Search',
};

/**
 * Looks up catalog metadata for an engine id.
 *
 * @param engine - Engine identifier.
 * @returns Matching catalog entry.
 * @throws When the engine is unknown.
 */
export function getEngineMeta(engine: DbEngine): EngineMeta {
  const meta = ENGINE_CATALOG.find((e) => e.id === engine);
  if (!meta) {
    throw new Error(`Unknown engine: ${engine}`);
  }
  return meta;
}

/**
 * Returns a display URI with the password stripped.
 *
 * @param engine - Engine identifier.
 * @param username - Optional username.
 * @param host - Hostname or file path.
 * @param port - Port string.
 * @param database - Database / index / keyspace name.
 * @param ssl - Whether TLS is required.
 * @returns Redacted connection URI.
 */
export function redactUri(
  engine: DbEngine,
  username: string,
  host: string,
  port: string,
  database: string,
  ssl: boolean,
): string {
  const scheme =
    engine === 'postgres'
      ? 'postgresql'
      : engine === 'elasticsearch'
        ? 'https'
        : engine;
  if (engine === 'sqlite' || engine === 'duckdb') {
    return `${scheme}://${host || database}`;
  }
  const auth = username ? `${username}@` : '';
  const portPart = port ? `:${port}` : '';
  const dbPart = database ? `/${database}` : '';
  const sslPart = ssl ? '?ssl=true' : '';
  return `${scheme}://${auth}${host}${portPart}${dbPart}${sslPart}`;
}

/**
 * Builds a stable resource key used by the sync table picker.
 *
 * @param schema - Optional schema / namespace.
 * @param name - Resource name.
 * @returns `schema.name` or just `name`.
 */
export function resourceKey(schema: string | undefined, name: string): string {
  return schema ? `${schema}.${name}` : name;
}
