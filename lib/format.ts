export function formatRows(n: number): string {
  return new Intl.NumberFormat('en-US').format(n)
}

export function compactRows(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`
  if (n >= 1_000_000) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1_000) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`
  return String(n)
}

export function tableKey(schema: string, name: string): string {
  return `${schema}.${name}`
}
