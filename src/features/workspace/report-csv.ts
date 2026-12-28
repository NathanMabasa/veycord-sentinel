// Host, event and title values come from untrusted logs. A spreadsheet treats a cell that starts with
// =, +, -, @, tab or a line break as a formula, so those cells are prefixed with an apostrophe.
// The wide forms count as well in some language versions. See OWASP "CSV Injection".
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/

export function csvCell(value: string | number | null | undefined): string {
  let text = value === null || value === undefined ? '' : String(value)
  text = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  if (FORMULA_START.test(text)) text = `'${text}`
  // Some languages split columns at a semicolon and ignore quotes in the middle of a line, so each part is treated as a cell.
  text = text.replace(/([;\r\n])(?=[\s"']*[=+\-@\t＝＋－＠])/g, "$1'")
  return /[",;\r\n']/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  return [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
