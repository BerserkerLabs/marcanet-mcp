import { describe, expect, it } from 'vitest';
import { documentViewerUrl } from '../src/domain/document-viewer.js';
import { detectFileType } from '../src/domain/file-types.js';
import { termWords } from '../src/domain/terms.js';

describe('termWords', () => {
  it.each([
    ['Restaurantes', 'restaurante'],
    ['bares', 'bar'],
    ['luces', 'luz'],
    ['aplicaciones móviles', 'MOVIL, aplicación'],
    ['servicios de restaurante', 'restaurantes (servicio)'],
    ['cafés', 'café'],
  ])('%s equals %s', (a, b) => {
    expect(termWords(a).sort()).toEqual(termWords(b).sort());
  });

  it('keeps different words apart', () => {
    expect(termWords('pan')).not.toEqual(termWords('paño'));
    expect(termWords('de la')).toEqual([]);
  });
});

it.each([
  [1, 1900, 22700, 'MA/M/1900/0022700'],
  [3, 1985, 123, 'MA/A/1985/0000123'],
  [99, 1985, 12345678, 'MA/99/1985/12345678'],
])('documentViewerUrl of type %i', (type, year, expediente, id) => {
  expect(documentViewerUrl({ type, year, expediente })).toBe(
    `https://vidoc.impi.gob.mx/ViDoc/visormarcas.do?usr=VIDOC&texp=MA&tdoc=E&id=${id}`,
  );
});

it('has no viewer link without a series', () => {
  expect(documentViewerUrl({ type: 1, year: null, expediente: 1 })).toBeNull();
});

it.each([
  ['fffb944c', 'mp3'], // first bytes of a real IMPI sound mark
  ['49443304', 'mp3'],
  ['fff15080', 'aac'],
  ['52494646aae8070057415645', 'wav'], // real IMPI sound mark
  ['4f676753', 'ogg'],
  ['664c6143', 'flac'],
  ['1a45dfa3', 'webm'],
  ['00000020667479704d344120', 'm4a'],
  ['000000206674797069736f6d', 'mp4'],
  ['0000002066747970617669660', 'avif'],
  ['ffd8ffe0', 'jpeg'],
  ['fffe4100', null], // UTF-16 text
  ['3c68746d6c3e', null],
])('detectFileType %s is %s', (hex, type) => {
  expect(detectFileType(Buffer.from(hex, 'hex'))).toBe(type);
});
