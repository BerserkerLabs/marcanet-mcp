import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ImpiClient } from '../src/impi/client.js';
import { ImpiError } from '../src/impi/errors.js';
import type { ImpiApi } from '../src/impi/client.js';
import { active, call, caseFile, expired, fakeApi, pageOf, row, withClient } from './helpers.js';

const check = (api: ImpiApi, args = {}) => call(api, 'check_trademark_availability', { name: 'nexo', classes: [30], ...args });

describe('check_trademark_availability', () => {
  it('reports LOW without ever claiming the name is available', async () => {
    const { data, text } = await check(fakeApi());
    expect(data).toMatchObject({ risk: 'LOW', conflicts: [], relatedClasses: [29], searchedClasses: [30], complete: true });
    expect(text).toContain('It does not mean the name is available.');
    expect(text.match(/\bavailable\b/gi)).toHaveLength(1);
    expect(text).toMatch(/not legal advice/);
  });

  it('merges both searches and enriches only what lacks a status', async () => {
    const asked: number[] = [];
    const { data } = await check(fakeApi({
      searchPhonetic: async () => pageOf([row(1, 'NEXO', {}, 100), row(2, 'NEKSO', {}, 95)]),
      searchSimple: async () => pageOf([row(1, 'NEXO', active)]),
      getDetails: async (keys) => { asked.push(...keys.map((k) => k.expediente)); return [row(2, 'NEKSO', expired)]; },
    }));
    expect(asked).toEqual([2]);
    expect(data).toMatchObject({ risk: 'HIGH', counts: { candidates: 2, statusChecked: 2, potentiallyLive: 1 } });
    expect(data.conflicts[0]).toMatchObject({ expediente: 1, similarity: 'EXACT', phoneticScore: 100, owners: ['OWNER'] });
  });

  it('treats a mark as live when its status cannot be loaded', async () => {
    const { data } = await check(fakeApi({
      searchPhonetic: async () => pageOf([row(1, 'NEXO', {}, 100)]),
      getDetails: async () => { throw new ImpiError('TIMEOUT', 'too slow'); },
    }));
    expect(data).toMatchObject({ risk: 'HIGH', complete: false });
    expect(data.conflicts[0]).toMatchObject({ status: 'UNKNOWN', statusChecked: false });
    expect(data.warnings.join(' ')).toMatch(/too slow/);
  });

  it('keeps a record without a series as a conflict, without looking it up', async () => {
    const { data } = await check(fakeApi({
      searchPhonetic: async () => pageOf([row(567, 'NEXO', { AnoSolicitud: null }, 100)]),
      getDetails: async () => { throw new Error('IMPI rejects these'); },
    }));
    expect(data).toMatchObject({ risk: 'HIGH', conflicts: [{ expediente: 567, year: null, statusChecked: false }] });
  });

  it('caps enrichment at 40 in batches of 10 and says so', async () => {
    const sizes: number[] = [];
    const { data } = await check(fakeApi({
      searchPhonetic: async () => pageOf(Array.from({ length: 60 }, (_, i) => row(i + 1, `NEXA${i}`, {}, 80))),
      getDetails: async (keys) => { sizes.push(keys.length); return keys.map((k) => row(k.expediente, 'NEXA', expired)); },
    }));
    expect(sizes).toEqual([10, 10, 10, 10]);
    expect(data).toMatchObject({ risk: 'MEDIUM', complete: false, counts: { candidates: 60, statusChecked: 40 } });
    expect(data.warnings.join(' ')).toMatch(/20 of 60/);
  });

  it('is at least MEDIUM when the text search was truncated', async () => {
    const { data } = await check(fakeApi({ searchSimple: async (_q, page) => pageOf([row(page, 'NEXO', expired)], 900) }));
    expect(data).toMatchObject({ risk: 'MEDIUM', complete: false, conflicts: [] });
  });

  it('searches related classes on request and weighs them less', async () => {
    const { data } = await check(
      fakeApi({ searchSimple: async ({ classes }) => pageOf(classes.includes(29) ? [row(1, 'NEXO', { ...active, TxtClases: '29' })] : []) }),
      { includeRelatedClasses: true },
    );
    expect(data).toMatchObject({ risk: 'MEDIUM', searchedClasses: [29, 30] });
  });

  it('gives the risk of each requested class', async () => {
    const { data, text } = await check(
      fakeApi({ searchSimple: async () => pageOf([row(1, 'NEXO', { ...active, TxtClases: '30' })]) }),
      { classes: [30, 43] },
    );
    expect(data.risk).toBe('HIGH');
    expect(data.riskByClass).toEqual([
      { class: 30, risk: 'HIGH', identical: 1, verySimilar: 0, other: 0 },
      { class: 43, risk: 'LOW', identical: 0, verySimilar: 0, other: 0 },
    ]);
    expect(text).toMatch(/HIGH: class 30 \(1 identical\)/);
  });

  it('counts a mark without class data against every requested class', async () => {
    const { data } = await check(fakeApi({ searchSimple: async () => pageOf([row(1, 'NEXO', { ...active, TxtClases: null })]) }));
    expect(data).toMatchObject({ risk: 'HIGH', riskByClass: [{ class: 30, risk: 'HIGH' }] });
  });

  describe('without classes', () => {
    const none = (api: ImpiApi) => call(api, 'check_trademark_availability', { name: 'nexo' });

    it('searches everything and gives the risk per class, not one verdict', async () => {
      const asked: number[][] = [];
      const { data, text } = await none(fakeApi({
        searchPhonetic: async ({ classes }) => { asked.push(classes); return pageOf([]); },
        searchSimple: async ({ classes }) => {
          asked.push(classes);
          return pageOf([row(1, 'NEXO', { ...active, TxtClases: '9 42' }), row(2, 'INFONEXO', active), row(3, 'NEXO', { ...expired, TxtClases: '5' })]);
        },
        getRelatedClasses: async () => { throw new Error('nothing to relate to'); },
      }));
      expect(asked).toEqual([[], []]);
      expect(data).toMatchObject({ risk: null, requestedClasses: [], relatedClasses: null, warnings: [] });
      expect(data.riskByClass).toHaveLength(45);
      const level = (c: number) => data.riskByClass[c - 1].risk;
      expect([9, 42, 30, 5, 1].map(level)).toEqual(['HIGH', 'HIGH', 'MEDIUM', 'LOW', 'LOW']);
      expect(data.conflicts.map((c: any) => c.inRequestedClass)).toEqual([null, null]);
      expect(text).toMatch(/No class was chosen/);
      expect(data.limitations.join(' ')).toMatch(/No Nice class was chosen.*LOW means/);
    });

    it('never reports LOW for a class when the search was truncated', async () => {
      const { data } = await none(fakeApi({ searchSimple: async (_q, page) => pageOf([row(page, 'NEXO', expired)], 900) }));
      expect(new Set(data.riskByClass.map((c: any) => c.risk))).toEqual(new Set(['MEDIUM']));
    });

    it('treats a full phonetic answer as cut off by IMPI', async () => {
      const rows = Array.from({ length: 1000 }, (_, i) => row(i + 1, `NEXA${i}`, expired, 80));
      const { data } = await none(fakeApi({ searchPhonetic: async () => pageOf(rows), getDetails: async (keys) => keys.map((k) => row(k.expediente, 'NEXA', expired)) }));
      expect(data).toMatchObject({ complete: false });
      expect(data.riskByClass[0].risk).toBe('MEDIUM');
      expect(data.limitations.join(' ')).toMatch(/did not cover every match/);
    });

    it('says when a conflict has no Nice class to count it in', async () => {
      const { data } = await none(fakeApi({ searchSimple: async () => pageOf([row(1, 'NEXO', { ...active, TxtClases: '46' })]) }));
      expect(data.warnings.join(' ')).toMatch(/1 potential conflict\(s\) have no Nice class/);
    });
  });

  it('lists only the limitations that apply', async () => {
    const clean = (await check(fakeApi())).data.limitations.join(' ');
    expect(clean).toMatch(/LOW means/);
    expect(clean).not.toMatch(/Declarations of use|no status check|No Nice class/);
    const risky = await check(fakeApi({
      searchPhonetic: async () => pageOf([row(2, 'NEXO', {}, 100)]),
      searchSimple: async () => pageOf([row(1, 'NEXO', active)]),
    }));
    expect(risky.data.limitations.join(' ')).toMatch(/1 candidate\(s\) had no status check.*declarations of use/);
    expect(risky.data.limitations.join(' ')).not.toMatch(/LOW means/);
    for (const item of risky.data.limitations) expect(risky.text).toContain(item);
  });

  it('fails instead of reporting LOW when a search fails', async () => {
    const down = async () => { throw new ImpiError('HTTP', 'IMPI answered HTTP 503'); };
    for (const api of [fakeApi({ searchPhonetic: down }), fakeApi({ searchSimple: down })]) {
      const { isError, text, data } = await check(api);
      expect(isError).toBe(true);
      expect(text).toMatch(/503/);
      expect(data).toBeUndefined();
    }
  });

  it.each([{ classes: [46] }, { name: ' a ' }])('rejects invalid input %j', async (args) => {
    expect((await check(fakeApi(), args)).isError).toBe(true);
  });
});

describe('get_trademark_status', () => {
  it('takes the filing date from the case file, since search results only carry the reception date', async () => {
    const filedOn = async (FechaPresentacion: string | null) => {
      const mark = row(609618, 'HOTEL LUNA AZUL', { ...active, FechaRecepcion: '2003-07-11' });
      const api = fakeApi({ searchSimple: async () => pageOf([mark]), getCaseFile: async () => caseFile({ FechaPresentacion }) });
      const { data } = await call(api, 'get_trademark_status', { expediente: 609618 });
      return data.matches[0].filedOn;
    };
    expect(await filedOn('2003-07-08')).toBe('2003-07-08');
    expect(await filedOn(null)).toBe('2003-07-11');
  });

  const both = pageOf([row(1, 'A', active), row(2, 'B', { ...active, IdTipoSolicitud: 3 }), row(3, 'C', { ...active, Registro: 99 })]);

  it('returns every match for a number, and filters by type', async () => {
    const api = fakeApi({ searchSimple: async () => both });
    const all = await call(api, 'get_trademark_status', { registro: 9 });
    expect(all.data.matches.map((m: any) => m.expediente)).toEqual([1, 2]);
    expect(all.data.matches[0].caseFile).toBeNull();
    expect(all.data.warnings).toHaveLength(2);
    const one = await call(api, 'get_trademark_status', { registro: 9, type: 3 });
    expect(one.data.matches.map((m: any) => m.expediente)).toEqual([2]);
    expect(all.data.limitations.join(' ')).toMatch(/not unique/);
    expect(one.data.limitations.join(' ')).not.toMatch(/not unique/);
  });

  it('links the document viewer and warns about a misleading label', async () => {
    const mark = row(22700, 'A', { ...active, Estatus: 'En trámite' });
    const { data, text } = await call(
      fakeApi({ searchSimple: async () => pageOf([mark]), getCaseFile: async () => caseFile({ FileMarca: 1, Extension_Archivo: 'mp3' }) }),
      'get_trademark_status', { registro: 9 },
    );
    const url = 'https://vidoc.impi.gob.mx/ViDoc/visormarcas.do?usr=VIDOC&texp=MA&tdoc=E&id=MA/M/1985/0022700';
    expect(data.matches[0]).toMatchObject({ documentViewerUrl: url, status: 'REGISTERED_ACTIVE', caseFile: { attachedFile: 'mp3' } });
    expect(text).toContain(url);
    expect(data.limitations.join(' ')).toMatch(/rawStatus contradicts/);
  });

  it('has nothing to qualify when no record matches', async () => {
    expect((await call(fakeApi(), 'get_trademark_status', { registro: 9 })).data).toMatchObject({ total: 0, limitations: [] });
  });

  it('requires exactly one number', async () => {
    expect((await call(fakeApi(), 'get_trademark_status', {})).isError).toBe(true);
    expect((await call(fakeApi(), 'get_trademark_status', { expediente: 1, registro: 1 })).isError).toBe(true);
  });
});

describe('compare_trademarks', () => {
  const PNG = Buffer.from('89504e470d0a1a0a00', 'hex');
  const marks: Record<string, ReturnType<typeof row>> = {
    1: row(1, 'A', { ...active, TxtClases: '9 42' }),
    2: row(2, 'B', { ...active, TxtClases: '42' }),
  };
  const vienna = (Codigo: string) => ({ Codigo, Descripcion: null });
  const api = (over: Partial<ImpiApi> = {}) => fakeApi({
    searchSimple: async ({ query }) => pageOf(marks[query] ? [marks[query]!] : []),
    getCaseFile: async ({ expediente }) => caseFile({ CodigoViena: [vienna('1.1.1'), vienna(`2.2.${expediente}`)] }),
    getLogo: async ({ expediente }) => (expediente === 1 ? PNG : readFileSync(new URL('./fixtures/no-logo.png', import.meta.url))),
    ...over,
  });
  const compare = (from: ImpiApi, ...numbers: number[]) =>
    call(from, 'compare_trademarks', { marks: numbers.map((expediente) => ({ expediente })) });

  it('shows what the marks share, with their logos', async () => {
    const { data, content } = await compare(api(), 1, 2);
    expect(data).toMatchObject({ sharedClasses: [42], sharedViennaCodes: ['1.1.1'], sharedOwners: ['OWNER'], warnings: [] });
    expect(data.marks.map((m: any) => [m.name, m.hasLogo])).toEqual([['A', true], ['B', false]]);
    expect(content.map((c) => c.type)).toEqual(['text', 'text', 'image']);
    expect(content[2]).toMatchObject({ mimeType: 'image/png', data: PNG.toString('base64') });
  });

  it('keeps going without a logo or case file, and says so', async () => {
    const down = async () => { throw new ImpiError('HTTP', 'IMPI answered HTTP 503'); };
    const { data, isError } = await compare(api({ getLogo: down, getCaseFile: down }), 1, 2);
    expect(isError).toBe(false);
    expect(data.marks[0]).toMatchObject({ hasLogo: null, caseFile: null });
    expect(data.warnings).toHaveLength(4);
  });

  it('refuses unknown, repeated, too few and too many marks', async () => {
    expect((await compare(api(), 1, 3)).text).toMatch(/No record matches expediente 3/);
    expect((await compare(api(), 1, 1)).text).toMatch(/more than once/);
    expect((await compare(api(), 1)).isError).toBe(true);
    expect((await compare(api(), 1, 2, 3, 4, 5, 6)).isError).toBe(true);
  });
});

describe('download_mark_file', () => {
  const api = (file: Partial<Parameters<typeof caseFile>[0]>, bytes = 'fffb944c00') => fakeApi({
    searchSimple: async () => pageOf([row(1, 'SOUND', active)]),
    getCaseFile: async () => caseFile(file),
    getMarkFile: async () => Buffer.from(bytes, 'hex'),
  });
  let outputDir: string;
  beforeEach(async () => { outputDir = await mkdtemp(join(tmpdir(), 'marcanet-test-')); });
  afterEach(() => rm(outputDir, { recursive: true }));
  const download = (from: ImpiApi) => call(from, 'download_mark_file', { expediente: 1, outputDir });

  it('saves the sound under a name of its own', async () => {
    const { data } = await download(api({ FileMarca: 1, Extension_Archivo: 'mp3' }));
    expect(data).toEqual({ expediente: 1, name: 'SOUND', hasFile: true, path: join(outputDir, 'archivo-marca-1-1985-1.mp3'), bytes: 5, fileType: 'mp3' });
  });

  it('does not ask IMPI for a file that is not there', async () => {
    const { data } = await download({ ...api({ FileMarca: 0 }), getMarkFile: async () => { throw new Error('not expected'); } });
    expect(data).toMatchObject({ hasFile: false, path: null });
  });

  it('saves nothing when the content is not a known media type', async () => {
    expect((await download(api({ FileMarca: 1 }, '3c68746d6c3e'))).text).toMatch(/nothing was saved/);
    expect(await readdir(outputDir)).toEqual([]);
  });
});

describe('guidance', () => {
  it('sends instructions that name real tools', async () => {
    await withClient(fakeApi(), async (client) => {
      const instructions = client.getInstructions() ?? '';
      const tools = (await client.listTools()).tools.map((tool) => tool.name);
      for (const name of ['suggest_nice_classes', 'check_trademark_availability']) {
        expect(instructions).toContain(name);
        expect(tools).toContain(name);
      }
      expect(instructions.length).toBeLessThan(3000);
    });
  });

  it('offers a prompt with and without a product', async () => {
    await withClient(fakeApi(), async (client) => {
      const ask = async (args: Record<string, string>) =>
        ((await client.getPrompt({ name: 'full_trademark_check', arguments: args })).messages[0]!.content as { text: string }).text;
      expect(await ask({ name: 'Luna Azul', product: 'a restaurant' })).toMatch(/"Luna Azul"[^]*"a restaurant"/);
      expect(await ask({ name: 'Luna Azul' })).toMatch(/from our conversation or project/);
    });
  });
});

it('works end to end on recorded IMPI responses without leaking contact data', async () => {
  const files: Record<string, string> = {
    '/api/search/simple': 'search-simple',
    '/api/search/phonetic': 'search-phonetic',
    '/api/Expediente/result-details': 'result-details',
    '/api/Expediente': 'case-file',
  };
  const fetchFn = (async (url: string) => {
    const path = new URL(url).pathname.replace('/ApiBusquedaMarcas', '');
    if (path.includes('antiforgery')) return new Response(null, { headers: { 'set-cookie': 'XSRF-TOKEN=t' } });
    if (path.includes('niza')) return Response.json({ Result: { Status: true }, Data: { Clase: 30, ClasesRelacionadas: [29] } });
    return new Response(readFileSync(new URL(`./fixtures/${files[path]}.json`, import.meta.url)));
  }) as typeof fetch;

  const status = await call(new ImpiClient(fetchFn), 'get_trademark_status', { registro: 46460 });
  expect(status.data.matches[0]).toMatchObject({ name: 'BIMBO', status: 'REGISTERED_ACTIVE', rawStatus: 'En trámite' });
  expect(status.data.matches[0].caseFile.owners).toEqual(['GRUPO BIMBO, S.A.B. DE C.V.']);
  expect(JSON.stringify(status)).not.toMatch(/example\.com|555-0100|EXAMPLE STREET|XAXX/);

  const risk = await check(new ImpiClient(fetchFn), { name: 'bimbo' });
  expect(risk.data).toMatchObject({ risk: 'HIGH', complete: false });
});
