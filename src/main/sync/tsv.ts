/**
 * COPY / LOAD DATA text encoding. Postgres COPY and MySQL LOAD DATA both use
 * tab-separated rows with `\N` for NULL so we can share one encoder.
 */

/**
 * Encodes one cell for Postgres `COPY ... FROM STDIN` text format.
 *
 * @param value - Mapped cell value.
 * @returns Escaped field text, or `\N` for null.
 */
export function copyCell(value: unknown): string {
  if (value === null || value === undefined) return '\\N';
  if (typeof value === 'boolean') return value ? 't' : 'f';
  return escapeCopyText(stringifyCell(value));
}

/**
 * Encodes one cell for MySQL `LOAD DATA LOCAL INFILE` (tab-separated, `\\` escape).
 *
 * @param value - Mapped or driver cell value.
 * @returns Escaped field text, or `\N` for null.
 */
export function loadDataCell(value: unknown): string {
  if (value === null || value === undefined) return '\\N';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value instanceof Date) return escapeCopyText(mysqlDateTime(value));
  return escapeCopyText(stringifyCell(value));
}

/**
 * Builds one TSV record (including the trailing newline) for Postgres COPY.
 *
 * @param values - Cells in column order.
 * @returns One COPY text row.
 */
export function copyRow(values: unknown[]): string {
  return `${values.map(copyCell).join('\t')}\n`;
}

/**
 * Builds one TSV record (including the trailing newline) for MySQL LOAD DATA.
 *
 * @param values - Cells in column order.
 * @returns One LOAD DATA text row.
 */
export function loadDataRow(values: unknown[]): string {
  return `${values.map(loadDataCell).join('\t')}\n`;
}

/**
 * Turns a JS value into unescaped text before COPY escaping.
 *
 * @param value - Non-null cell.
 * @returns String form the destination SQL type can parse.
 */
function stringifyCell(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex')}`;
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'bigint') return value.toString();
  return String(value);
}

/**
 * Formats a Date as `YYYY-MM-DD HH:mm:ss` UTC for MySQL DATETIME columns.
 *
 * @param value - Date cell.
 * @returns UTC datetime string without timezone suffix.
 */
function mysqlDateTime(value: Date): string {
  return value.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Escapes `\`, tab, newline, and carriage return for COPY / LOAD DATA text.
 *
 * @param text - Raw cell text.
 * @returns COPY-safe field.
 */
function escapeCopyText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
}
