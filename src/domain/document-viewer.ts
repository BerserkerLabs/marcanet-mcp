/** Type codes used by IMPI's document viewer; other types use their number. */
const VIEWER_TYPES: Record<number, string> = {
  1: 'M', 2: 'N', 3: 'A', 4: 'MC', 11: 'DOI', 12: 'DO', 13: 'DCI', 14: 'DI', 15: '6TER',
  16: 'MF', 17: 'MN', 20: 'DON', 21: 'IGN', 22: 'DOI', 23: 'IGI', 24: 'DN',
};

/** Same link the website offers to the scanned documents (ViDoc). It is only built here, never fetched. */
export function documentViewerUrl({ type, year, expediente }: { type: number; year: number | null; expediente: number }): string | null {
  if (year === null) return null;
  const id = `MA/${VIEWER_TYPES[type] ?? type}/${year}/${String(expediente).padStart(7, '0')}`;
  return `https://vidoc.impi.gob.mx/ViDoc/visormarcas.do?usr=VIDOC&texp=MA&tdoc=E&id=${id}`;
}
