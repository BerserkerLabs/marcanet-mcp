import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ExportRequest, ImpiApi } from '../src/impi/client.js';
import { active, call, fakeApi, pageOf, row } from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'marcanet-search-'));
afterAll(() => rmSync(dir, { recursive: true }));
const NO_LOGO = readFileSync(new URL('./fixtures/no-logo.png', import.meta.url));
const LOGO = Buffer.from('89504e470d0a1a0a00', 'hex');
const logo = join(dir, 'logo.png');
writeFileSync(logo, LOGO);

describe('search_simple', () => {
  it('passes the options through and returns the synonyms used', async () => {
    let sent: unknown;
    const { data } = await call(
      fakeApi({
        searchSimple: async (...args) => {
          sent = args;
          return pageOf([{ ...row(1, 'HOGAR', active), BySynonym: true }], 5, { Synonyms: [{ Word: 'CASA', Alternatives: ['HOGAR'] }] });
        },
      }),
      'search_simple',
      { query: ' casa ', classes: [36], useSynonyms: true, page: 2, pageSize: 1 },
    );
    expect(sent).toEqual([
      { query: 'casa', fields: ['NOM_DENOMINACION'], classes: [36], useSynonyms: true, useNameSimilarity: false }, 2, 1,
    ]);
    expect(data).toMatchObject({ total: 5, hasNextPage: true, synonyms: [{ word: 'CASA', alternatives: ['HOGAR'] }] });
    expect(data.results[0]).toMatchObject({ status: 'REGISTERED_ACTIVE', matchedBySynonym: true });
  });

  it.each([
    [{ fields: ['NOPE'] }, /Unknown field/],
    [{ fields: ['NOMBRE_TITULAR'], useSynonyms: true }, /needs the NOM_DENOMINACION/],
    [{ useNameSimilarity: true }, /person name field/],
  ])('rejects %j', async (args, message) => {
    const { isError, text } = await call(fakeApi(), 'search_simple', { query: 'casa', ...args });
    expect(isError).toBe(true);
    expect(text).toMatch(message);
  });
});

it('search_phonetic pages locally and enriches only the page shown', async () => {
  const asked: number[] = [];
  const { data } = await call(
    fakeApi({
      searchPhonetic: async () => pageOf([1, 2, 3].map((n) => row(n, `N${n}`, {}, 90))),
      getDetails: async (keys) => keys.map((k) => { asked.push(k.expediente); return row(k.expediente, 'N', active); }),
    }),
    'search_phonetic',
    { query: 'nexo', page: 2, pageSize: 2 },
  );
  expect(asked).toEqual([3]);
  expect(data).toMatchObject({ total: 3, hasNextPage: false });
  expect(data.results[0]).toMatchObject({ expediente: 3, status: 'REGISTERED_ACTIVE', phoneticScore: 90 });
});

it('search_phonetic says when IMPI cut the matches off', async () => {
  const api = fakeApi({ searchPhonetic: async () => pageOf([row(1, 'N', {}, 90)], 1000), getDetails: async () => [row(1, 'N', active)] });
  expect((await call(api, 'search_phonetic', { query: 'nexo' })).data.warnings.join(' ')).toMatch(/at most 1000/);
});

describe('search_figurative', () => {
  it('uploads once, pages by search id, and applies the minimum score', async () => {
    const sources: unknown[] = [];
    const api = fakeApi({
      searchFigurative: async (source, _classes, page) => {
        sources.push(source);
        return pageOf([row(page, 'A', active, 0.9998), row(page + 10, 'B', active, 0.05)], 40, { SearchId: 'image' in source ? 7 : null });
      },
    });
    const { data } = await call(api, 'search_figurative', { imagePath: logo, classes: [30], page: 2, minScore: 50 });
    expect(sources).toEqual([{ image: LOGO.toString('base64') }, { searchId: 7 }]);
    expect(data).toMatchObject({ total: 40, hasNextPage: false });
    expect(data.results.map((r: any) => [r.expediente, r.figurativeScore])).toEqual([[2, 99.98]]);
  });

  it('does not send a file that is not an image', async () => {
    const fake = join(dir, 'fake.png');
    writeFileSync(fake, 'secret');
    const { isError, text } = await call(fakeApi(), 'search_figurative', { imagePath: fake });
    expect(isError).toBe(true);
    expect(text).toMatch(/not a valid png/);
  });
});

describe('search_specialized', () => {
  it('fills in missing statuses and keeps both scores', async () => {
    const { data } = await call(
      fakeApi({
        searchSpecialized: async () => ({ total: 1, rows: [{ row: row(1, 'NEXO'), phonetic: 100, figurative: 0.5 }] }),
        getDetails: async () => [row(1, 'NEXO', active)],
      }),
      'search_specialized',
      { group: { conditions: [{ kind: 'field', field: 'COD_CLASE', value: 9 }] } },
    );
    expect(data.results[0]).toMatchObject({ status: 'REGISTERED_ACTIVE', phoneticScore: 100, figurativeScore: 50 });
  });

  it('rejects groups nested deeper than three levels instead of dropping them', async () => {
    const conditions = [{ kind: 'field', field: 'COD_CLASE', value: 9 }];
    const group = [1, 2, 3].reduce<object>((inner) => ({ conditions, groups: [inner] }), { conditions });
    expect((await call(fakeApi(), 'search_specialized', { group })).isError).toBe(true);
  });
});

it('list_search_fields shows comparisons and dropdown options', async () => {
  const all = await call(fakeApi(), 'list_search_fields', {});
  expect(all.data.specialized.find((f: any) => f.name === 'FECHA_REGISTRO').comparisons).toContain('between');
  expect(all.data.simple).toHaveLength(2);
  const one = await call(fakeApi(), 'list_search_fields', { field: 'COD_DELEGACION_FEDERAL' });
  expect(one.data.options).toEqual([{ label: 'SONORA', value: '34' }]);
  expect((await call(fakeApi(), 'list_search_fields', { field: 'COD_CLASE' })).isError).toBe(true);
});

describe('export_search_results', () => {
  const run = async (search: object, total: number, format = 'xlsx') => {
    const requests: ExportRequest[] = [];
    const api: ImpiApi = fakeApi({
      searchSimple: async () => pageOf([], total),
      searchPhonetic: async () => pageOf([], total),
      searchFigurative: async () => pageOf([], total, { SearchId: 7 }),
      searchSpecialized: async () => ({ total, rows: [] }),
      exportSearch: async (request) => {
        requests.push(request);
        return { bytes: Buffer.from('PK\x03\x04'), suggestedName: 'r.xlsx' };
      },
    });
    return { requests, ...(await call(api, 'export_search_results', { format, search, outputDir: dir })) };
  };

  it.each([
    [{ type: 'simple', query: 'nexo' }, { kind: 'simple', total: 12 }],
    [{ type: 'phonetic', query: 'nexo' }, { kind: 'phonetic', query: { threshold: 75 } }],
    [{ type: 'figurative', imagePath: logo, classes: [9, 3] }, { kind: 'figurative', searchId: 7, classes: [3, 9], total: 12 }],
    [{ type: 'specialized', group: { conditions: [{ kind: 'field', field: 'COD_CLASE', value: 9 }] } }, { kind: 'specialized', total: 12 }],
  ])('exports %j', async (search, request) => {
    const { requests, data } = await run(search, 12);
    expect(requests).toMatchObject([request]);
    expect(data).toMatchObject({ bytes: 4, results: 12 });
    expect(data.path.startsWith(dir)).toBe(true);
  });

  it.each([[0, /nothing to export/], [1001, /limited to 1000/]])('refuses %i results', async (total, message) => {
    const { requests, isError, text } = await run({ type: 'simple', query: 'nexo' }, total);
    expect(isError).toBe(true);
    expect(text).toMatch(message);
    expect(requests).toEqual([]);
  });
});

describe('single case file tools', () => {
  const one = async () => pageOf([row(1, 'NEXO', active)]);
  const two = async () => pageOf([row(1, 'NEXO', active), row(1, 'SLOGAN', { ...active, IdTipoSolicitud: 3 })]);

  it('export_trademark_file saves the PDF', async () => {
    const api = fakeApi({ searchSimple: one, exportCaseFile: async () => ({ bytes: Buffer.from('%PDF-1'), suggestedName: null }) });
    const { data } = await call(api, 'export_trademark_file', { expediente: 1, outputDir: dir });
    expect(data).toMatchObject({ name: 'NEXO', path: join(dir, 'expediente-1-1985-1.pdf') });
  });

  it('asks for the type when the number is ambiguous', async () => {
    const { isError, text } = await call(fakeApi({ searchSimple: two }), 'export_trademark_file', { expediente: 1 });
    expect(isError).toBe(true);
    expect(text).toMatch(/type 1, year 1985, expediente 1 \(NEXO\); type 3/);
  });

  it('get_trademark_logo returns the image, or says there is none', async () => {
    const found = await call(fakeApi({ searchSimple: one, getLogo: async () => LOGO }), 'get_trademark_logo', { expediente: 1 });
    expect(found.content[1]).toEqual({ type: 'image', data: LOGO.toString('base64'), mimeType: 'image/png' });
    const none = await call(fakeApi({ searchSimple: one, getLogo: async () => NO_LOGO }), 'get_trademark_logo', { expediente: 1 });
    expect(none.data.hasLogo).toBe(false);
    expect(none.content).toHaveLength(1);
    const junk = fakeApi({ searchSimple: one, getLogo: async () => Buffer.from('<html>') });
    expect((await call(junk, 'get_trademark_logo', { expediente: 1 })).isError).toBe(true);
  });
});
