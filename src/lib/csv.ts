/**
 * CSV output for sheets handed to people. Cells that start with = + - @ (or a
 * tab/CR) would be run as formulas by Excel, so they are prefixed with a quote.
 */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export function toCsv(rows: Array<Array<string | number>>): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
