/** Lowercase words without accents or punctuation. */
export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const STOP_WORDS = new Set('a al con de del e el en la las los o para por su sus un una y'.split(' '));

/** Drops Spanish plural endings, and the endings that would keep a singular apart from its plural. */
function stem(word: string): string {
  const base = word.length < 4 || /\d/.test(word) ? word : word.replace(/s$/, '').replace(/e$/, '');
  return base.replace(/z$/, 'c');
}

/** Distinct meaningful words, comparable across plurals, accents and word order. */
export function termWords(value: string): string[] {
  return [...new Set(fold(value).split(' ').filter((word) => word && !STOP_WORDS.has(word)).map(stem))];
}
