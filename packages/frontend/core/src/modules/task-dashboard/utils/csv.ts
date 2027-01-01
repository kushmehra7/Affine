export type CsvCell = string | number | null | undefined;

// Spreadsheets run a cell as a formula when it starts with one of these.
// Leading spaces are skipped too, because some importers trim them.
const FORMULA_START = /^(?:[\t\r\n]|\s*[=+\-@])/;

export function toCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(rows: CsvCell[][]): string {
  return rows.map(row => row.map(toCsvCell).join(',')).join('\r\n');
}

export function downloadCsv(filename: string, rows: CsvCell[][]) {
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(['\uFEFF', toCsv(rows)], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
