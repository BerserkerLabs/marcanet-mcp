import * as z from 'zod/v4';
import { messageOf } from './impi/errors.js';
import type { ImpiApi } from './impi/client.js';
import { unexpected } from './impi/http.js';
import { fold, termWords } from './domain/terms.js';
import { uniqueSorted } from './trademark.js';

const DATA = '/assets/data';
const text = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => (value == null ? null : String(value).trim() || null));
const classNumber = z.coerce.number().int();
const yes = z
  .string()
  .nullish()
  .transform((value) => /^s[ií]$/i.test(value?.trim() ?? ''));
const lines = z
  .array(z.string())
  .nullish()
  .transform((value) => value ?? []);

const classesSchema = z.array(
  z.object({ clase: classNumber, tituloCompleto: text, notaExplicativa: text, incluye: lines, noIncluye: lines }),
);
const indicationsSchema = z.array(
  z
    .object({
      clase: classNumber,
      indicacion: z.string(),
      base: text,
      niza: yes,
      listaComplementaria: yes,
      alianzaDelPacifico: yes,
      tmClass: yes,
    })
    .transform((i) => ({
      class: i.clase,
      indication: i.indicacion.trim(),
      baseNumber: i.base,
      sources: [
        i.niza && 'nice',
        i.listaComplementaria && 'complementary_list',
        i.alianzaDelPacifico && 'pacific_alliance',
        i.tmClass && 'tmclass',
      ].filter((source): source is string => Boolean(source)),
      words: termWords(i.indicacion),
    })),
);
const geographicalSchema = z.array(
  z.object({
    denominacion: text.optional(),
    indGeo: text.optional(),
    correccionDenominacion: text.optional(),
    producto: text.optional(),
    pais: text.optional(),
    estatus: text.optional(),
    folio: text.optional(),
    fechaPro: text.optional(),
    fechaSolicitud: text.optional(),
    fechaDeclaratoria: text.optional(),
    baseJuridica: text.optional(),
    url: text.optional(),
    urlPro: text.optional(),
  }),
);
const listChangesSchema = z.array(
  z.object({
    clase: classNumber,
    indAnterior: text,
    indActual: text,
    tipoModificacion: text,
    claseNueva: z.coerce.number().int().nullish(),
  }),
);
const textChangesSchema = z.array(z.object({ titulo: z.string(), clase: classNumber, notaExplicativa: text }));

export const NICE_PERIOD_START = 2014;
export const NICE_PERIOD_END = 2025;
/** Related classes cost one request each, so only the best suggestions get them. */
const MAX_RELATED_LOOKUPS = 3;

export interface TermMatch {
  term: string;
  /** Accepted indications in this class that contain every word of the term. */
  count: number;
  /** An indication consists of exactly the words of the term. */
  exact: boolean;
  examples: string[];
}
export type GeographicalQuery = {
  type: 'DO' | 'IG';
  scope: 'NACIONAL' | 'INTERNACIONAL';
  query?: string | undefined;
  country?: string | undefined;
  status?: string | undefined;
  page: number;
  pageSize: number;
};
export type ModificationsQuery = {
  fromYear: number;
  view: 'indications' | 'explanatory_notes' | 'titles';
  list: 'nice' | 'complementary';
  classes: number[];
  page: number;
  pageSize: number;
};

export class CatalogService {
  /** These files only change when the website is redeployed, so they are kept for the process lifetime. */
  private readonly assets = new Map<string, Promise<unknown>>();

  constructor(private readonly api: ImpiApi) {}

  async relatedClasses(classes: number[]) {
    return Promise.all(
      uniqueSorted(classes).map(async (niceClass) => ({ class: niceClass, related: await this.api.getRelatedClasses(niceClass) })),
    );
  }

  async niceClass(niceClass: number) {
    const found = (await this.load('Clasniza2026Descripciones.json', classesSchema)).find((c) => c.clase === niceClass);
    if (!found) throw new Error(`IMPI has no description for class ${niceClass}.`);
    return {
      class: found.clase,
      title: found.tituloCompleto,
      explanatoryNote: found.notaExplicativa,
      includes: found.incluye,
      excludes: found.noIncluye,
    };
  }

  /** Every word of the term must appear, in any order or number; closest matches first. */
  private async matchIndications(term: string) {
    const wanted = termWords(term);
    if (!wanted.length) throw new Error(`The term ${JSON.stringify(term)} needs at least one meaningful word.`);
    return (await this.load('Clasniza2026.json', indicationsSchema))
      .filter((i) => wanted.every((word) => i.words.includes(word)))
      .map((i) => ({ ...i, exact: i.words.length === wanted.length }))
      .sort((a, b) => a.words.length - b.words.length || a.indication.length - b.indication.length);
  }

  /**
   * Ranks classes by how many terms they accept word for word, then by the share of each term's matches they hold.
   * Both are counts over IMPI's own list, so the order can be explained and never changes between calls.
   */
  async suggestClasses(terms: string[], limit: number) {
    const unmatchedTerms: string[] = [];
    const classes = new Map<number, { exactTerms: number; share: number; matches: TermMatch[] }>();
    for (const term of new Set(terms)) {
      const found = await this.matchIndications(term);
      if (!found.length) unmatchedTerms.push(term);
      for (const niceClass of new Set(found.map((i) => i.class))) {
        const inClass = found.filter((i) => i.class === niceClass);
        const entry = classes.get(niceClass) ?? { exactTerms: 0, share: 0, matches: [] };
        const exact = inClass[0]!.exact;
        entry.exactTerms += Number(exact);
        entry.share += inClass.length / found.length;
        entry.matches.push({ term, count: inClass.length, exact, examples: inClass.slice(0, 3).map((i) => i.indication) });
        classes.set(niceClass, entry);
      }
    }
    const ranked = [...classes].sort(
      ([a, x], [b, y]) => y.exactTerms - x.exactTerms || y.share - x.share || a - b,
    );
    const titles = ranked.length ? await this.load('Clasniza2026Descripciones.json', classesSchema) : [];
    const warnings: string[] = [];
    const suggestions = await Promise.all(
      ranked.slice(0, limit).map(async ([niceClass, { matches }], index) => ({
        class: niceClass,
        title: titles.find((c) => c.clase === niceClass)?.tituloCompleto ?? null,
        matches,
        relatedClasses:
          index < MAX_RELATED_LOOKUPS
            ? await this.api.getRelatedClasses(niceClass).catch((error: unknown) => {
                warnings.push(`Classes related to ${niceClass} could not be loaded: ${messageOf(error)}`);
                return null;
              })
            : null,
      })),
    );
    return { suggestions, otherClasses: ranked.slice(limit).map(([c]) => c), unmatchedTerms, warnings };
  }

  async searchIndications(term: string, classes: number[], page: number, pageSize: number) {
    const matches = (await this.matchIndications(term)).filter((i) => !classes.length || classes.includes(i.class));
    const byClass = new Map<number, number>();
    for (const match of matches) byClass.set(match.class, (byClass.get(match.class) ?? 0) + 1);
    return {
      ...paginate(matches, page, pageSize, ({ words: _words, exact: _exact, ...indication }) => indication),
      matchesByClass: [...byClass].map(([c, count]) => ({ class: c, count })).sort((a, b) => b.count - a.count),
    };
  }

  async geographicalIndications(query: GeographicalQuery) {
    const rows = await this.load(`doig/${query.type}_${query.scope}.json`, geographicalSchema);
    const wanted = fold(query.query ?? '').split(' ').filter(Boolean);
    const same = (value: string | null | undefined, filter?: string) => !filter || fold(value ?? '') === fold(filter);
    const matches = rows.filter((r) => {
      const search = fold([r.denominacion, r.indGeo, r.correccionDenominacion, r.producto, r.pais, r.estatus, r.folio].join(' '));
      return same(r.pais, query.country) && same(r.estatus, query.status) && wanted.every((word) => search.includes(word));
    });
    return paginate(matches, query.page, query.pageSize, (r) => ({
      name: r.denominacion ?? r.indGeo ?? r.correccionDenominacion ?? null,
      product: r.producto ?? null,
      country: r.pais ?? (query.scope === 'NACIONAL' ? 'MÉXICO' : null),
      status: r.estatus ?? null,
      filedOn: r.fechaSolicitud ?? null,
      protectedOn: r.fechaPro ?? r.fechaDeclaratoria ?? null,
      legalBasis: r.baseJuridica ?? null,
      url: r.url ?? r.urlPro ?? null,
    }));
  }

  async modifications(query: ModificationsQuery) {
    const { fromYear, classes, page, pageSize } = query;
    const inClasses = (...values: Array<number | null | undefined>) =>
      !classes.length || values.some((value) => value != null && classes.includes(value));
    if (query.view === 'indications') {
      const folder = query.list === 'nice' ? 'cn' : 'lc';
      // The website publishes no such file for the complementary list.
      if (folder === 'lc' && (fromYear === 2014 || fromYear === 2021)) {
        throw new Error(`IMPI publishes no complementary list changes for ${fromYear}-${fromYear + 1}.`);
      }
      const changes = await this.load(`clasniza/jsons/${folder}/lista-alfabetica/${fromYear}-${fromYear + 1}.json`, listChangesSchema);
      const matches = changes.filter((change) => inClasses(change.clase, change.claseNueva));
      return paginate(matches, page, pageSize, (change) => ({
        class: change.clase,
        newClass: change.claseNueva || null,
        change: change.tipoModificacion,
        before: change.indAnterior,
        after: change.indActual,
      }));
    }
    const file = query.view === 'titles' ? 'titulos' : 'notas-explicativas';
    const changes = await this.load(`clasniza/jsons/cn/${file}.json`, textChangesSchema);
    const period = new RegExp(`-${fromYear}\\).*-${fromYear + 1}\\)`);
    const matches = changes.filter((change) => period.test(change.titulo) && inClasses(change.clase));
    return paginate(matches, page, pageSize, (change) => ({
      class: change.clase,
      newClass: null,
      change: null,
      before: null,
      after: change.notaExplicativa && htmlToText(change.notaExplicativa),
    }));
  }

  async statistics(fromYear: number, toYear: number, geography: 'none' | 'states' | 'countries', rankBy: 'applications' | 'grants', limit: number) {
    const [collection, data] = await Promise.all([this.api.getTotals(), this.api.getStatistics()]);
    const inRange = (item: { Anio: number }) => item.Anio >= fromYear && item.Anio <= toYear;
    const places = new Map<string, { applications: Counts; grants: Counts }>();
    const source =
      geography === 'none' ? [] : geography === 'states' ? data.Estados.map((s) => ({ ...s, name: s.Estado })) : data.Paises.map((c) => ({ ...c, name: c.Pais }));
    for (const item of source.filter(inRange)) {
      const sum = places.get(item.name) ?? { applications: noCounts(), grants: noCounts() };
      addCounts(sum.applications, toCounts(item.Solicitudes));
      addCounts(sum.grants, toCounts(item.Concesiones));
      places.set(item.name, sum);
    }
    const channels = new Map(data.MedioPresentacion.map((m) => [m.Anio, m]));
    const years = data.ResumenAnual.filter(inRange);
    const totals = { applications: noCounts(), grants: noCounts() };
    for (const year of years) {
      addCounts(totals.applications, toCounts(year.Solicitudes));
      addCounts(totals.grants, toCounts(year.Concesiones));
    }
    const filings = data.MedioPresentacion.filter(inRange);
    const online = filings.reduce((sum, m) => sum + m.Linea, 0);
    const filed = filings.reduce((sum, m) => sum + m.Total, 0);
    return {
      cutoff: data.Metadata.Corte,
      collection,
      activeRegistrations: toCounts(data.VigentesAcumulados),
      period: {
        ...totals,
        grantRatePercent: percent(totals.grants.total, totals.applications.total),
        onlineFilingPercent: percent(online, filed),
      },
      years: years.map((year) => {
        const channel = channels.get(year.Anio);
        return {
          year: year.Anio,
          applications: toCounts(year.Solicitudes),
          grants: toCounts(year.Concesiones),
          filedInPerson: channel?.Presencial ?? null,
          filedOnline: channel?.Linea ?? null,
          filedThroughMadrid: channel?.Madrid ?? null,
        };
      }),
      places: [...places]
        .map(([name, sum]) => ({ name, ...sum }))
        .sort((a, b) => b[rankBy].total - a[rankBy].total)
        .slice(0, limit),
    };
  }

  private load<T>(file: string, schema: z.ZodType<T>): Promise<T> {
    const path = `${DATA}/${file}`;
    let pending = this.assets.get(path) as Promise<T> | undefined;
    if (!pending) {
      pending = this.api.getAsset(path).then((data) => {
        const parsed = schema.safeParse(data);
        if (!parsed.success) throw unexpected(path, parsed.error);
        return parsed.data;
      });
      this.assets.set(path, pending);
      pending.catch(() => this.assets.delete(path));
    }
    return pending;
  }
}

function paginate<T, R>(items: T[], page: number, pageSize: number, map: (item: T) => R) {
  const start = (page - 1) * pageSize;
  return {
    total: items.length,
    page,
    pageSize,
    hasNextPage: start + pageSize < items.length,
    results: items.slice(start, start + pageSize).map(map),
  };
}

interface Counts {
  total: number;
  trademarks: number;
  slogans: number;
  tradeNames: number;
}
const noCounts = (): Counts => ({ total: 0, trademarks: 0, slogans: 0, tradeNames: 0 });
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

function addCounts(sum: Counts, more: Counts): void {
  for (const key of Object.keys(sum) as Array<keyof Counts>) sum[key] += more[key];
}

function toCounts(c: { Total: number; Marcas: number; Avisos: number; Nombres: number }) {
  return { total: c.Total, trademarks: c.Marcas, slogans: c.Avisos, tradeNames: c.Nombres };
}

/** Keeps deletions as [-text-] and insertions as {+text+} where the markup identifies them. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(del|s|strike)\b[^>]*>(.*?)<\/\1>/gis, '[-$2-]')
    .replace(/<span[^>]*line-through[^>]*>(.*?)<\/span>/gis, '[-$1-]')
    .replace(/<ins\b[^>]*>(.*?)<\/ins>/gis, '{+$1+}')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\u200b/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}
