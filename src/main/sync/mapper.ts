import type { ColumnOrField, DbEngine, MappingWarning } from '@shared/types';
import { getEngineMeta } from '@shared/engines';
import { inferSqlType } from '../adapters/types';

const SQL_ENGINES = new Set<DbEngine>(['postgres', 'mysql', 'sqlite', 'mssql', 'duckdb']);

/**
 * Describes whether a source→target pair will lose type fidelity.
 *
 * @param sourceEngine - Cloud source engine.
 * @param targetEngine - Local target engine.
 * @returns Warning shown in the sync modal.
 */
export function mappingWarning(sourceEngine: DbEngine, targetEngine: DbEngine): MappingWarning {
  if (sourceEngine === targetEngine) {
    return { lossy: false, summary: 'Same engine — native types are preserved.' };
  }
  const src = getEngineMeta(sourceEngine);
  const tgt = getEngineMeta(targetEngine);
  if (src.family === 'sql' && tgt.family === 'sql') {
    return {
      lossy: true,
      summary: `SQL → SQL via JSON rows. ${src.label} types are coerced into ${tgt.label} types.`,
    };
  }
  if (src.family === 'sql' && tgt.family === 'document') {
    return {
      lossy: true,
      summary: `Each ${src.label} row becomes a ${tgt.label} document. Constraints and indexes are not copied.`,
    };
  }
  if (src.family === 'document' && tgt.family === 'sql') {
    return {
      lossy: true,
      summary: `Nested ${src.label} fields flatten into ${tgt.label} columns (JSON/TEXT for objects).`,
    };
  }
  return {
    lossy: true,
    summary: `${src.label} → ${tgt.label} uses a JSON record mapper. Nested values become JSON/TEXT.`,
  };
}

/**
 * Builds target SQL columns from sampled JSON rows when source schema is missing.
 *
 * @param rows - Sample records.
 * @param targetEngine - Destination engine.
 * @returns Inferred column list.
 */
export function columnsFromRows(rows: Record<string, unknown>[], targetEngine: DbEngine): ColumnOrField[] {
  const names = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) names.add(key);
  }
  const dialect = SQL_ENGINES.has(targetEngine) ? (targetEngine as 'postgres' | 'mysql' | 'sqlite' | 'mssql' | 'duckdb') : 'sqlite';
  return [...names].map((name) => {
    const sample = rows.find((r) => r[name] !== undefined && r[name] !== null)?.[name];
    return { name, type: inferSqlType(sample, dialect), nullable: true };
  });
}

/**
 * Flattens nested objects so they can land in SQL columns.
 *
 * @param row - Mapper record.
 * @param sqlTarget - Whether the destination is SQL.
 * @returns Possibly flattened record.
 */
export function mapRow(row: Record<string, unknown>, sqlTarget: boolean): Record<string, unknown> {
  if (!sqlTarget) return row;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      out[key] = JSON.stringify(value);
    } else if (Array.isArray(value)) {
      out[key] = JSON.stringify(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Returns true when the target engine is SQL.
 *
 * @param engine - Engine id.
 * @returns Whether the engine uses tables/columns.
 */
export function isSqlEngine(engine: DbEngine): boolean {
  return SQL_ENGINES.has(engine);
}
