export type DbEngine = 'postgres' | 'mysql' | 'mongodb' | 'sqlite'
export type ConnectionKind = 'cloud' | 'local'
export type ConnectionStatus = 'connected' | 'idle' | 'error'

export type TableInfo = {
  name: string
  schema: string
  rows: number
  size: string
}

export type Connection = {
  id: string
  name: string
  kind: ConnectionKind
  engine: DbEngine
  host: string
  port: string
  database: string
  username: string
  ssl: boolean
  status: ConnectionStatus
  provider?: string
  tables: TableInfo[]
}

export const ENGINE_LABELS: Record<DbEngine, string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mongodb: 'MongoDB',
  sqlite: 'SQLite',
}

export const ENGINE_DEFAULT_PORT: Record<DbEngine, string> = {
  postgres: '5432',
  mysql: '3306',
  mongodb: '27017',
  sqlite: '',
}

function tables(defs: [string, number, string][], schema = 'public'): TableInfo[] {
  return defs.map(([name, rows, size]) => ({ name, schema, rows, size }))
}

export const INITIAL_CONNECTIONS: Connection[] = [
  {
    id: 'neon-prod',
    name: 'Production',
    kind: 'cloud',
    engine: 'postgres',
    provider: 'Neon',
    host: 'ep-cool-darkness-12345.us-east-2.aws.neon.tech',
    port: '5432',
    database: 'harbor_prod',
    username: 'harbor_admin',
    ssl: true,
    status: 'connected',
    tables: tables([
      ['users', 84210, '112 MB'],
      ['organizations', 4120, '8.4 MB'],
      ['projects', 18902, '41 MB'],
      ['subscriptions', 4980, '6.1 MB'],
      ['invoices', 62110, '88 MB'],
      ['audit_logs', 1204553, '2.3 GB'],
      ['sessions', 251004, '310 MB'],
      ['feature_flags', 142, '96 KB'],
    ]),
  },
  {
    id: 'supabase-staging',
    name: 'Staging',
    kind: 'cloud',
    engine: 'postgres',
    provider: 'Supabase',
    host: 'db.abcdxyzstaging.supabase.co',
    port: '5432',
    database: 'postgres',
    username: 'postgres',
    ssl: true,
    status: 'connected',
    tables: tables([
      ['users', 3820, '5.2 MB'],
      ['organizations', 210, '480 KB'],
      ['projects', 1902, '3.1 MB'],
      ['subscriptions', 190, '210 KB'],
      ['invoices', 2410, '2.9 MB'],
      ['feature_flags', 142, '96 KB'],
    ]),
  },
  {
    id: 'planetscale-analytics',
    name: 'Analytics',
    kind: 'cloud',
    engine: 'mysql',
    provider: 'PlanetScale',
    host: 'aws.connect.psdb.cloud',
    port: '3306',
    database: 'harbor_analytics',
    username: 'ps_analytics',
    ssl: true,
    status: 'idle',
    tables: tables([
      ['events', 8412000, '14 GB'],
      ['page_views', 21004553, '38 GB'],
      ['funnels', 4210, '9 MB'],
      ['cohorts', 890, '1.2 MB'],
    ]),
  },
  {
    id: 'localhost-dev',
    name: 'Local Dev',
    kind: 'local',
    engine: 'postgres',
    host: 'localhost',
    port: '5432',
    database: 'harbor_dev',
    username: 'postgres',
    ssl: false,
    status: 'connected',
    tables: tables([
      ['users', 120, '640 KB'],
      ['organizations', 12, '80 KB'],
      ['projects', 44, '160 KB'],
      ['feature_flags', 138, '92 KB'],
    ]),
  },
  {
    id: 'localhost-test',
    name: 'Local Test',
    kind: 'local',
    engine: 'postgres',
    host: '127.0.0.1',
    port: '5433',
    database: 'harbor_test',
    username: 'postgres',
    ssl: false,
    status: 'idle',
    tables: [],
  },
]
