/**
 * Formats an exact row count with locale grouping.
 *
 * @param n - Row count.
 * @returns Grouped decimal string.
 */
export function formatRows(n: number): string {
  return new Intl.NumberFormat('en-US').format(n)
}

/**
 * Compacts a row count into K/M/B units for tight table cells.
 *
 * @param n - Row count.
 * @returns Short label.
 */
export function compactRows(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`
  if (n >= 1_000_000) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1_000) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`
  return String(n)
}

/**
 * Builds a schema-qualified resource key.
 *
 * @param schema - Schema or namespace.
 * @param name - Table or collection name.
 * @returns Combined key.
 */
export function tableKey(schema: string, name: string): string {
  return `${schema}.${name}`
}
