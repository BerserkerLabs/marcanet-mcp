import { describe, expect, it } from 'vitest';
import { htmlToText } from '../src/catalog.js';
import { call, fakeApi } from './helpers.js';

const indication = (clase: number, indicacion: string) => ({
  clase, indicacion, tipoClase: 'Productos', base: '250045', niza: 'Sí', listaComplementaria: 'No', alianzaDelPacifico: 'No', tmClass: 'Sí',
});
const ASSETS: Record<string, unknown> = {
  'Clasniza2026.json': [indication(25, 'camisetas de deporte'), indication(25, 'camisetas'), indication(10, 'camisetas de compresión'), indication(9, 'supercamisetas')],
  'Clasniza2026Descripciones.json': [{ clase: 25, tituloCompleto: 'Prendas de vestir', notaExplicativa: null, incluye: ['a'], noIncluye: null }],
  'doig/DO_NACIONAL.json': [{ id: '1', denominacion: 'Tequila', producto: 'Bebida espirituosa', fechaDeclaratoria: '13/10/1977', estatus: 'Otorgada' }],
  'doig/IG_INTERNACIONAL.json': [
    { id: '1', denominacion: 'GENIÈVRE', pais: 'UNION EUROPEA', estatus: 'RECONOCIDA' },
    { id: '2', denominacion: 'OTRA', pais: 'PERÚ', estatus: 'RECONOCIDA' },
  ],
  'clasniza/jsons/cn/lista-alfabetica/2025-2026.json': [
    { clase: 1, indAnterior: 'a', indActual: null, tipoModificacion: 'Eliminación', claseNueva: null },
    { clase: 1, indAnterior: 'b', indActual: 'b', tipoModificacion: 'Transferir', claseNueva: 5 },
  ],
  'clasniza/jsons/cn/titulos.json': [
    { titulo: 'NCL (12-2024) a NCL (12-2025)', clase: '3', notaExplicativa: 'x' },
    { titulo: 'Versión NCL (12-2025) a NCL (13-2026)', clase: '9', notaExplicativa: 'a <del>b</del> <ins class="x">c</ins>' },
  ],
};
const loads: string[] = [];
const api = fakeApi({
  getAsset: async (path) => {
    const file = path.replace('/assets/data/', '');
    loads.push(file);
    if (!(file in ASSETS)) throw new Error(`missing ${file}`);
    return ASSETS[file];
  },
});

it('get_related_classes lists each class once', async () => {
  const { data } = await call(api, 'get_related_classes', { classes: [30, 5, 30] });
  expect(data.classes).toEqual([{ class: 5, related: [29] }, { class: 30, related: [29] }]);
});

it('get_nice_class describes a class', async () => {
  expect((await call(api, 'get_nice_class', { class: 25 })).data).toMatchObject({ title: 'Prendas de vestir', includes: ['a'], excludes: [] });
  expect((await call(api, 'get_nice_class', { class: 26 })).isError).toBe(true);
});

it('search_nice_indications ignores plurals and lists the closest wording first', async () => {
  const { data } = await call(api, 'search_nice_indications', { term: 'Camiseta', pageSize: 2 });
  expect(data).toMatchObject({ total: 3, hasNextPage: true, matchesByClass: [{ class: 25, count: 2 }, { class: 10, count: 1 }] });
  expect(data.results[0]).toEqual({ class: 25, indication: 'camisetas', baseNumber: '250045', sources: ['nice', 'tmclass'] });
  expect((await call(api, 'search_nice_indications', { term: '--' })).isError).toBe(true);
});

describe('suggest_nice_classes', () => {
  const suggest = (args: Record<string, unknown>, from = api) => call(from, 'suggest_nice_classes', args);

  it('ranks classes with evidence and reports terms without a match', async () => {
    const { data, text } = await suggest({ terms: ['deporte para camiseta', 'camisetas', 'naves espaciales'] });
    expect(data).toMatchObject({ otherClasses: [], unmatchedTerms: ['naves espaciales'], warnings: [] });
    expect(data.suggestions).toEqual([
      {
        class: 25,
        title: 'Prendas de vestir',
        matches: [
          { term: 'deporte para camiseta', count: 1, exact: true, examples: ['camisetas de deporte'] },
          { term: 'camisetas', count: 2, exact: true, examples: ['camisetas', 'camisetas de deporte'] },
        ],
        relatedClasses: [29],
      },
      { class: 10, title: null, matches: [{ term: 'camisetas', count: 1, exact: false, examples: ['camisetas de compresión'] }], relatedClasses: [29] },
    ]);
    expect(text).toMatch(/No match for: naves espaciales/);
  });

  it('keeps the suggestions when related classes fail, and lists what the limit left out', async () => {
    const { data } = await suggest({ terms: ['camisetas'], limit: 1 }, { ...api, getRelatedClasses: async () => { throw new Error('down'); } });
    expect(data).toMatchObject({ suggestions: [{ class: 25, relatedClasses: null }], otherClasses: [10] });
    expect(data.warnings.join(' ')).toMatch(/down/);
  });

  it('says when nothing matches', async () => {
    const { data, text } = await suggest({ terms: ['naves'] });
    expect(data).toMatchObject({ suggestions: [], unmatchedTerms: ['naves'] });
    expect(text).toMatch(/No accepted indication matches/);
  });
});

it('search_geographical_indications filters without regard to accents', async () => {
  const national = await call(api, 'search_geographical_indications', { type: 'DO', scope: 'NACIONAL', query: 'tequila' });
  expect(national.data.results[0]).toMatchObject({ name: 'Tequila', country: 'MÉXICO', protectedOn: '13/10/1977' });
  const international = await call(api, 'search_geographical_indications', { type: 'IG', scope: 'INTERNACIONAL', country: 'peru' });
  expect(international.data.results.map((r: any) => r.name)).toEqual(['OTRA']);
});

describe('get_nice_modifications', () => {
  it('finds indications by old or new class', async () => {
    const { data } = await call(api, 'get_nice_modifications', { classes: [5] });
    expect(data.results).toEqual([{ class: 1, newClass: 5, change: 'Transferir', before: 'b', after: 'b' }]);
  });

  it('selects the period for titles and marks the changes', async () => {
    const { data } = await call(api, 'get_nice_modifications', { view: 'titles' });
    expect(data.results).toEqual([{ class: 9, newClass: null, change: null, before: null, after: 'a [-b-] {+c+}' }]);
  });

  it('explains periods the site does not publish', async () => {
    const { text } = await call(api, 'get_nice_modifications', { list: 'complementary', fromYear: 2021 });
    expect(text).toMatch(/no complementary list changes for 2021-2022/);
  });
});

it('htmlToText handles the markup in the notes', () => {
  expect(htmlToText('<i>a<br></i>• <span style="text-decoration-line: line-through">b</span>&nbsp;c &amp;lt;')).toBe('a\n• [-b-] c &lt;');
});

it('get_statistics sums places over the chosen years', async () => {
  const counts = (Total: number) => ({ Total, Marcas: Total, Avisos: 0, Nombres: 0 });
  const year = (Anio: number, Total: number) => ({ Anio, Solicitudes: counts(Total), Concesiones: counts(1) });
  const { data } = await call(
    fakeApi({
      getTotals: async () => [{ name: 'MARCA', total: 9 }],
      getStatistics: async () => ({
        Metadata: { Corte: '2026-12-23' },
        ResumenAnual: [year(2023, 1), year(2024, 2), year(2025, 3)],
        MedioPresentacion: [{ Anio: 2024, Total: 4, Presencial: 1, Linea: 3, Madrid: 0 }],
        VigentesAcumulados: counts(7),
        Estados: [{ ...year(2023, 50), Estado: 'A' }, { ...year(2024, 2), Estado: 'A' }, { ...year(2025, 3), Estado: 'A' }, { ...year(2024, 9), Estado: 'B' }],
        Paises: [],
      }),
    }),
    'get_statistics',
    { fromYear: 2024, geography: 'states' },
  );
  expect(data.years.map((y: any) => [y.year, y.applications.total, y.filedOnline])).toEqual([[2024, 2, 3], [2025, 3, null]]);
  expect(data.period).toMatchObject({ applications: { total: 5, trademarks: 5 }, grants: { total: 2 }, grantRatePercent: 40, onlineFilingPercent: 75 });
  expect(data.places.map((p: any) => [p.name, p.applications.total, p.grants.trademarks])).toEqual([['B', 9, 1], ['A', 5, 2]]);
});
