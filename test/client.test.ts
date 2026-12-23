import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImpiClient } from '../src/impi/client.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');
const json = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'application/json' } });
const BARE_400 = JSON.stringify({ title: 'Bad Request', status: 400, traceId: 'x' });

/** Fake site: issues token-1, token-2, ... and passes POSTs to the handler. */
function site(handler: (call: { path: string; body: any; headers: Headers }, n: number) => Response | Promise<Response>) {
  const stats = { tokens: 0, posts: 0 };
  const fetchFn = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/ApiBusquedaMarcas', '');
    if (path === '/antiforgery/token') {
      stats.tokens++;
      const headers = new Headers();
      headers.append('set-cookie', 'session=abc; path=/; httponly');
      headers.append('set-cookie', `XSRF-TOKEN=token%2D${stats.tokens}; path=/`);
      return new Response(null, { status: 200, headers });
    }
    stats.posts++;
    return handler({ path, body: init.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init.headers) }, stats.posts);
  }) as typeof fetch;
  return { stats, fetchFn };
}
const query = { query: 'bimbo', fields: ['NOM_DENOMINACION'], classes: [30], useSynonyms: false, useNameSimilarity: false };
const search = (client: ImpiClient, page = 1) => client.searchSimple(query, page, 3);

describe('ImpiClient', () => {
  it('sends token, cookies and an anonymous user agent, and parses real rows', async () => {
    let seen: Headers | undefined;
    let body: any;
    const { fetchFn } = site((call) => {
      seen = call.headers;
      body = call.body;
      return json(fixture('search-simple'));
    });
    const page = await search(new ImpiClient(fetchFn));
    expect(page.Results[0]?.DatosGenerales).toMatchObject({ Expediente: 22700, Registro: 46460, FechaVigencia: '2033-09-22' });
    expect(seen?.get('x-xsrf-token')).toBe('token-1');
    expect(seen?.get('cookie')).toBe('session=abc; XSRF-TOKEN=token%2D1');
    expect(seen?.get('user-agent')).toMatch(/^marcanet-mcp\/[\d.]+$/);
    expect(body.SearchGroup.SubGroups[1].Conditions).toEqual([{ Type: 0, Field: 'COD_CLASE', Operator: 0, Value: '30' }]);
  });

  it('refreshes a rejected token once and shares the refresh', async () => {
    const { fetchFn, stats } = site(({ headers }) =>
      headers.get('x-xsrf-token') === 'token-1' ? json(BARE_400, 400) : json(fixture('search-simple')),
    );
    const client = new ImpiClient(fetchFn);
    await Promise.all([search(client, 1), search(client, 2)]);
    expect(stats).toEqual({ tokens: 2, posts: 4 });
  });

  it('gives up after one refresh', async () => {
    const { fetchFn, stats } = site(() => json(BARE_400, 400));
    await expect(search(new ImpiClient(fetchFn))).rejects.toMatchObject({ code: 'HTTP' });
    expect(stats).toEqual({ tokens: 2, posts: 2 });
  });

  it('does not retry validation errors', async () => {
    const { fetchFn, stats } = site(() => json(JSON.stringify({ status: 400, errors: { LargoPagina: ['bad'] } }), 400));
    await expect(search(new ImpiClient(fetchFn))).rejects.toMatchObject({ code: 'HTTP' });
    expect(stats.posts).toBe(1);
  });

  it.each([
    ['server error', () => json('{}', 503), 'HTTP'],
    ['rate limit', () => json('{}', 429), 'BLOCKED'],
    ['html block page', () => new Response('<h1>Request blocked</h1>', { status: 403, headers: { 'content-type': 'text/html' } }), 'BLOCKED'],
    ['captcha page', () => new Response('<div class="captcha">', { headers: { 'content-type': 'text/html' } }), 'BLOCKED'],
    ['html instead of json', () => new Response('<html>', { headers: { 'content-type': 'text/html' } }), 'UNEXPECTED_RESPONSE'],
    ['failed result', () => json('{"Result":{"Status":false,"Error":"no pudo"},"Data":null}'), 'API'],
    ['null data', () => json('{"Result":{"Status":true},"Data":null}'), 'UNEXPECTED_RESPONSE'],
    ['network failure', () => Promise.reject(new TypeError('fetch failed')), 'NETWORK'],
    ['timeout', () => Promise.reject(new DOMException('late', 'TimeoutError')), 'TIMEOUT'],
  ])('reports %s as an error', async (_name, respond, code) => {
    const { fetchFn } = site(respond);
    await expect(search(new ImpiClient(fetchFn))).rejects.toMatchObject({ name: 'ImpiError', code });
  });

  it('caches successes until they expire, but never failures', async () => {
    let now = 0;
    const { fetchFn, stats } = site((_call, n) => (n === 1 ? json('{}', 500) : json(fixture('search-simple'))));
    const client = new ImpiClient(fetchFn, () => now);
    await expect(search(client)).rejects.toThrow();
    await search(client);
    await search(client);
    expect(stats.posts).toBe(2);
    now = 5 * 60_000 + 1;
    await search(client);
    expect(stats.posts).toBe(3);
  });

  it('never runs more than three requests at once', async () => {
    let running = 0;
    let peak = 0;
    const { fetchFn } = site(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return json(fixture('search-simple'));
    });
    const client = new ImpiClient(fetchFn);
    await Promise.all(Array.from({ length: 10 }, (_, i) => search(client, i + 1)));
    expect(peak).toBe(3);
  });

  it('includes IMPI validation details in the error', async () => {
    const { fetchFn } = site(() => json(JSON.stringify({ errors: { LargoPagina: ['must be between 1 and 100.'] } }), 400));
    await expect(search(new ImpiClient(fetchFn))).rejects.toThrow(/must be between 1 and 100/);
  });

  it('reads specialized rows into the common row shape', async () => {
    const { fetchFn } = site(() => json(fixture('search-specialized')));
    const page = await new ImpiClient(fetchFn).searchSpecialized({ GroupOperator: 0, Conditions: [], SubGroups: [] }, 1, 2);
    expect(page.rows[0]).toMatchObject({
      phonetic: 100,
      figurative: null,
      row: { DatosGenerales: { Expediente: 3754008, IdTipoSolicitud: 1, TipoMarca: 'NOMINATIVA' }, Interesado: [{ NombreInteresado: 'NEXO INC.' }] },
    });
  });

  it('distinguishes a missing data file from a block', async () => {
    const fetchFn = (async () =>
      new Response('<Error/>', { status: 403, headers: { 'content-type': 'application/xml' } })) as typeof fetch;
    await expect(new ImpiClient(fetchFn).getAsset('/assets/data/x.json')).rejects.toMatchObject({ code: 'HTTP' });
  });

  describe('exports', () => {
    const request = { kind: 'simple', query, total: 7 } as const;
    const job = (Estado: string, extra = {}) => json(JSON.stringify({ Id: 'job-1', Estado, ...extra }));

    /** Serves the export endpoints; `states` are the successive answers of the job. */
    function exportSite(states: string[]) {
      const paths: string[] = [];
      const fetchFn = (async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname.replace('/ApiBusquedaMarcas', '');
        if (path === '/antiforgery/token') return new Response(null, { headers: { 'set-cookie': 'XSRF-TOKEN=t' } });
        paths.push(path);
        if (init.body) expect(JSON.parse(String(init.body)).LargoPagina).toBe(7);
        if (path.endsWith('/trabajo')) return job('pendiente');
        if (path.endsWith('/job-1')) return job(states.shift() ?? 'pendiente', { Mensaje: 'sin memoria' });
        return new Response('%PDF-', { headers: { 'content-disposition': "attachment; filename=R.pdf; filename*=UTF-8''R.pdf" } });
      }) as typeof fetch;
      return { paths, fetchFn };
    }

    it('polls the PDF job until it is ready', async () => {
      const { fetchFn, paths } = exportSite(['pendiente', 'lista']);
      const file = await new ImpiClient(fetchFn, Date.now, async () => {}).exportSearch(request, 'pdf');
      expect(file.suggestedName).toBe('R.pdf');
      expect(paths).toEqual([
        '/api/search/simple/export/pdf/trabajo',
        '/api/exportaciones/job-1',
        '/api/exportaciones/job-1',
        '/api/exportaciones/job-1/archivo',
      ]);
    });

    it('reports a failed or endless PDF job', async () => {
      const failed = new ImpiClient(exportSite(['fallida']).fetchFn, Date.now, async () => {});
      await expect(failed.exportSearch(request, 'pdf')).rejects.toThrow(/sin memoria/);
      let now = 0;
      const endless = new ImpiClient(exportSite([]).fetchFn, () => now, async (ms) => { now += ms; });
      await expect(endless.exportSearch(request, 'pdf')).rejects.toMatchObject({ code: 'TIMEOUT' });
    });

    it('downloads Excel files directly', async () => {
      const { fetchFn, paths } = exportSite([]);
      await new ImpiClient(fetchFn).exportSearch(request, 'xlsx');
      expect(paths).toEqual(['/api/search/simple/export']);
    });
  });

  it('drops contact data from case files', async () => {
    const { fetchFn } = site(() => json(fixture('case-file')));
    const file = await new ImpiClient(fetchFn).getCaseFile({ type: 1, year: 1900, expediente: 22700 });
    expect(file.Titulares).toEqual(['GRUPO BIMBO, S.A.B. DE C.V.']);
    expect(file.NumRegistroInternacional).toBeNull();
    expect(JSON.stringify(file)).not.toMatch(/example\.com|555-0100|EXAMPLE STREET|XAXX/);
  });
});

it('asks for logos and attached files by series, and refuses records without one', async () => {
  const urls: string[] = [];
  const client = new ImpiClient((async (url: string) => { urls.push(url.split('/api/')[1]!); return new Response('x'); }) as typeof fetch);
  const key = { type: 1, year: 1985, expediente: 2088119 };
  await client.getLogo(key);
  await client.getMarkFile(key);
  expect(urls).toEqual(['Logo?Type=1&Year=1985&Number=2088119', 'Logo/archivo?Type=1&Year=1985&Number=2088119']);
  await expect(client.getMarkFile({ ...key, year: null })).rejects.toThrow(/without a series/);
  expect(urls).toHaveLength(2);
});
