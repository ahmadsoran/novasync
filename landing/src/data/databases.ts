export type EngineFamily = 'sql' | 'document' | 'kv' | 'search'

export interface EngineInfo {
  id: string
  label: string
  family: EngineFamily
  /** Short glyph shown in the card mark. */
  glyph: string
  /** Accent color (oklch) for the card border/glow. */
  color: string
  /** One-line capability blurb. */
  blurb: string
}

/** Human label for each engine family. */
export const FAMILY_LABEL: Record<EngineFamily, string> = {
  sql: 'SQL',
  document: 'Document',
  kv: 'Key-value',
  search: 'Search',
}

/**
 * The eight database engines NovaSync supports, in display order.
 * Mirrors the desktop app's adapter registry (src/main/adapters/registry.ts).
 */
export const ENGINES: EngineInfo[] = [
  {
    id: 'postgres',
    label: 'PostgreSQL',
    family: 'sql',
    glyph: 'PG',
    color: 'oklch(0.646 0.158 253)',
    blurb: 'COPY streaming with schema and type fidelity.',
  },
  {
    id: 'mysql',
    label: 'MySQL / MariaDB',
    family: 'sql',
    glyph: 'MY',
    color: 'oklch(0.72 0.15 75)',
    blurb: 'LOAD DATA bulk loads across shared and dedicated servers.',
  },
  {
    id: 'mssql',
    label: 'SQL Server',
    family: 'sql',
    glyph: 'MS',
    color: 'oklch(0.62 0.18 25)',
    blurb: 'Bulk insert into local SQL Server targets.',
  },
  {
    id: 'sqlite',
    label: 'SQLite',
    family: 'sql',
    glyph: 'SQ',
    color: 'oklch(0.78 0.13 200)',
    blurb: 'File-based local targets, perfect for scratch data.',
  },
  {
    id: 'duckdb',
    label: 'DuckDB',
    family: 'sql',
    glyph: 'DK',
    color: 'oklch(0.85 0.16 95)',
    blurb: 'Analytical local targets for fast columnar queries.',
  },
  {
    id: 'mongodb',
    label: 'MongoDB',
    family: 'document',
    glyph: 'MG',
    color: 'oklch(0.74 0.17 152)',
    blurb: 'Collection streaming with index and key group introspection.',
  },
  {
    id: 'redis',
    label: 'Redis / Valkey',
    family: 'kv',
    glyph: 'RD',
    color: 'oklch(0.62 0.21 22)',
    blurb: 'Key group sync and one-click clear of local data.',
  },
  {
    id: 'elasticsearch',
    label: 'Elasticsearch / OpenSearch',
    family: 'search',
    glyph: 'ES',
    color: 'oklch(0.72 0.15 165)',
    blurb: 'Index introspection and bulk document loads.',
  },
]
