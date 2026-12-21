/** Normaliza texto para búsquedas: minúsculas y sin tildes. */
export function normalizeSearch(text: string): string {
  return text
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
