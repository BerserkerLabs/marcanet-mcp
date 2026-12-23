import { createHash } from 'node:crypto';
import { allowedComparisons, assertValidTree, InvalidQueryError, toApiGroup, type Group } from './domain/specialized.js';
import { mexicoCityToday } from './domain/status.js';
import { readImage, saveDownload, type SavedFile } from './files.js';
import { MAX_PHONETIC_RESULTS } from './impi/client.js';
import type { ExportFormat, ExportRequest, ImpiApi, ImpiRow, ImpiSearchPage } from './impi/client.js';
import { isPersonField, NAME_FIELD, type ApiGroup, type PhoneticQuery, type SimpleQuery } from './impi/requests.js';
import { enrichRows, keyOf, toTrademark, uniqueSorted, type Trademark } from './trademark.js';

/** The website sets no limit; this one keeps the load on IMPI reasonable. */
export const MAX_EXPORT_RESULTS = 1000;
const PROBE_PAGE_SIZE = 20;
const PHONETIC_CAP_WARNING = `IMPI returns at most ${MAX_PHONETIC_RESULTS} phonetic matches, so weaker ones are missing. Add classes or raise the threshold.`;
const MAX_IMAGE_SESSIONS = 50;

export interface Paging {
  page: number;
  pageSize: number;
}
export interface FigurativeQuery {
  imagePath: string;
  classes: number[];
}
export type SearchQuery =
  | ({ type: 'simple' } & SimpleQuery)
  | ({ type: 'phonetic' } & PhoneticQuery)
  | ({ type: 'figurative' } & FigurativeQuery)
  | { type: 'specialized'; group: Group };

export interface SearchHit extends Trademark {
  /** Both scores go from 0 to 100. */
  phoneticScore: number | null;
  figurativeScore: number | null;
  matchedBySynonym: boolean;
  similarPersonName: string | null;
}
export interface SearchResult extends Paging {
  asOf: string;
  total: number;
  hasNextPage: boolean;
  results: SearchHit[];
  synonyms: Array<{ word: string; alternatives: string[] }>;
  warnings: string[];
}

interface Scored {
  row: ImpiRow;
  phonetic: number | null;
  figurative: number | null;
}

export class SearchService {
  /** IMPI search ids by image and classes, so later pages do not upload the image again. */
  private readonly imageSessions = new Map<string, number>();

  constructor(
    private readonly api: ImpiApi,
    private readonly today: () => string = mexicoCityToday,
  ) {}

  async simple(query: SimpleQuery, paging: Paging): Promise<SearchResult> {
    await this.validateSimple(query);
    const found = await this.api.searchSimple(query, paging.page, paging.pageSize);
    return this.toResult(plain(found.Results), found.TotalRecords, paging, [], found.Synonyms);
  }

  async phonetic(query: PhoneticQuery, paging: Paging): Promise<SearchResult> {
    const found = await this.api.searchPhonetic(query);
    const start = (paging.page - 1) * paging.pageSize;
    const rows = found.Results.slice(start, start + paging.pageSize);
    const result = await this.enrichedResult(
      rows.map((row) => ({ row, phonetic: row.Coincidencia?.Score ?? null, figurative: null })),
      found.TotalRecords,
      paging,
    );
    if (found.TotalRecords >= MAX_PHONETIC_RESULTS) result.warnings.push(PHONETIC_CAP_WARNING);
    return result;
  }

  async figurative(query: FigurativeQuery, paging: Paging, minScore: number): Promise<SearchResult> {
    const found = await this.figurativePage(query, paging);
    const rows = found.Results.map((row) => ({ row, phonetic: null, figurative: percent(row.Coincidencia?.Score) }));
    // Results come best first, so the first one below the minimum ends the list.
    const kept = rows.filter((item) => (item.figurative ?? 0) >= minScore);
    const result = this.toResult(kept, found.TotalRecords, paging, []);
    if (kept.length < rows.length) {
      result.hasNextPage = false;
      result.warnings.push(`Results scoring below ${minScore} were left out; total still counts them.`);
    }
    return result;
  }

  async specialized(group: Group, paging: Paging): Promise<SearchResult> {
    const found = await this.api.searchSpecialized(await this.resolveGroup(group), paging.page, paging.pageSize);
    const rows = found.rows.map((item) => ({ ...item, figurative: percent(item.figurative) }));
    return this.enrichedResult(rows, found.total, paging);
  }

  async export(query: SearchQuery, format: ExportFormat, outputDir?: string): Promise<SavedFile & { results: number; warnings: string[] }> {
    const { request, total } = await this.prepareExport(query);
    if (total === 0) throw new Error('The search has no results, so there is nothing to export.');
    if (total > MAX_EXPORT_RESULTS) {
      throw new Error(`The search has ${total} results; exports are limited to ${MAX_EXPORT_RESULTS}. Narrow it, for example by class.`);
    }
    const file = await this.api.exportSearch(request, format);
    const saved = await saveDownload(file, format, `marcanet-${query.type}`, outputDir);
    const capped = query.type === 'phonetic' && total >= MAX_PHONETIC_RESULTS;
    return { ...saved, results: total, warnings: capped ? [PHONETIC_CAP_WARNING] : [] };
  }

  async listFields(fieldName?: string) {
    const advanced = await this.api.getAdvancedFields();
    if (fieldName !== undefined) {
      const field = advanced.find((f) => f.NameInApp === fieldName);
      if (!field) throw new InvalidQueryError(`Unknown field "${fieldName}".`);
      if (!field.DropdownList) throw new InvalidQueryError(`${fieldName} takes free text; it has no list of options.`);
      return { simple: [], specialized: [], options: await this.api.getFieldOptions(field.FieldId) };
    }
    const simple = await this.api.getSimpleFields();
    return {
      simple: simple.flatMap((section) =>
        section.Fields.map((field) => ({ name: field.Key, label: field.Value, section: section.Value })),
      ),
      specialized: advanced.map((field) => ({
        name: field.NameInApp,
        label: field.Description,
        section: field.SectionName,
        dataType: field.FieldDataType,
        comparisons: allowedComparisons(field),
        hasOptions: field.DropdownList,
      })),
      options: [],
    };
  }

  /** Every export needs the result count first, to refuse empty and oversized ones. */
  private async prepareExport(query: SearchQuery): Promise<{ request: ExportRequest; total: number }> {
    const firstPage = { page: 1, pageSize: PROBE_PAGE_SIZE };
    switch (query.type) {
      case 'simple': {
        await this.validateSimple(query);
        const total = (await this.api.searchSimple(query, 1, PROBE_PAGE_SIZE)).TotalRecords;
        return { request: { kind: 'simple', query, total }, total };
      }
      case 'phonetic':
        return { request: { kind: 'phonetic', query }, total: (await this.api.searchPhonetic(query)).TotalRecords };
      case 'figurative': {
        const found = await this.figurativePage(query, firstPage);
        if (!found.SearchId) throw new Error('IMPI returned no search id, so this image search cannot be exported.');
        const total = found.TotalRecords;
        return { request: { kind: 'figurative', searchId: found.SearchId, classes: uniqueSorted(query.classes), total }, total };
      }
      case 'specialized': {
        const group = await this.resolveGroup(query.group);
        const { total } = await this.api.searchSpecialized(group, 1, PROBE_PAGE_SIZE);
        return { request: { kind: 'specialized', group, total }, total };
      }
    }
  }

  private async figurativePage(query: FigurativeQuery, { page, pageSize }: Paging): Promise<ImpiSearchPage> {
    const image = await readImage(query.imagePath);
    const classes = uniqueSorted(query.classes);
    const key = createHash('sha256').update(`${classes.join()}\n${image}`).digest('hex');
    if (!this.imageSessions.has(key)) {
      const first = await this.api.searchFigurative({ image }, classes, 1, pageSize);
      if (first.SearchId) this.imageSessions.set(key, first.SearchId);
      if (this.imageSessions.size > MAX_IMAGE_SESSIONS) this.imageSessions.delete(this.imageSessions.keys().next().value!);
      if (page === 1) return first;
      if (!first.SearchId) throw new Error('IMPI returned no search id, so further pages are not available.');
    }
    try {
      const searchId = this.imageSessions.get(key)!;
      return { ...(await this.api.searchFigurative({ searchId }, classes, page, pageSize)), SearchId: searchId };
    } catch (error) {
      this.imageSessions.delete(key); // it may have expired; the next call uploads the image again
      throw error;
    }
  }

  private async validateSimple(query: SimpleQuery): Promise<void> {
    const known = new Set((await this.api.getSimpleFields()).flatMap((section) => section.Fields.map((f) => f.Key)));
    const unknown = query.fields.filter((field) => !known.has(field));
    if (unknown.length) {
      throw new InvalidQueryError(`Unknown field(s): ${unknown.join(', ')}. Valid fields: ${[...known].join(', ')}.`);
    }
    if (query.useSynonyms && !query.fields.includes(NAME_FIELD)) {
      throw new InvalidQueryError(`useSynonyms needs the ${NAME_FIELD} field.`);
    }
    if (query.useNameSimilarity && !query.fields.some(isPersonField)) {
      throw new InvalidQueryError('useNameSimilarity needs a person name field, such as NOMBRE_TITULAR.');
    }
  }

  private async resolveGroup(group: Group): Promise<ApiGroup> {
    assertValidTree(group);
    return toApiGroup(group, {
      fields: await this.api.getAdvancedFields(),
      options: (field) => this.api.getFieldOptions(field.FieldId),
      image: readImage,
    });
  }

  private async enrichedResult(rows: Scored[], total: number, paging: Paging): Promise<SearchResult> {
    const warnings: string[] = [];
    const missing = rows.filter(({ row }) => !row.DatosGenerales.Estatus).map(({ row }) => row);
    const details = await enrichRows(this.api, missing, warnings);
    const complete = rows.map((item) => ({ ...item, row: details.get(keyOf(item.row)) ?? item.row }));
    return this.toResult(complete, total, paging, warnings);
  }

  private toResult(
    rows: Scored[],
    total: number,
    { page, pageSize }: Paging,
    warnings: string[],
    synonyms: ImpiSearchPage['Synonyms'] = [],
  ): SearchResult {
    const today = this.today();
    return {
      asOf: today,
      total,
      page,
      pageSize,
      hasNextPage: page * pageSize < total,
      results: rows.map(({ row, phonetic, figurative }) => ({
        ...toTrademark(row, today),
        phoneticScore: phonetic,
        figurativeScore: figurative,
        matchedBySynonym: row.BySynonym ?? false,
        similarPersonName: row.SimilarName ?? null,
      })),
      synonyms: (synonyms ?? []).map((s) => ({ word: s.Word, alternatives: s.Alternatives })),
      warnings,
    };
  }
}

const plain = (rows: ImpiRow[]): Scored[] => rows.map((row) => ({ row, phonetic: null, figurative: null }));

/** IMPI reports image similarity from 0 to 1. */
function percent(score: number | null | undefined): number | null {
  return score == null ? null : Math.round(score * 10_000) / 100;
}
