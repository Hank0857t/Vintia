/** Límite de filas de una exportación CSV. */
export const CSV_MAX_ROWS = 5000;

/** Prefijos que Excel/Calc/Sheets interpretan como fórmula. */
const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Neutraliza inyección de fórmulas en notas/nombres que empiezan con = + - @.
  if (CSV_FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Documento CSV UTF-8 con BOM para abrir directamente en Excel. */
export function csvDocument(lines: readonly string[]): string {
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
