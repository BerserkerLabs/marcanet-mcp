import { createHash } from 'node:crypto';
import { detectFileType } from './domain/file-types.js';
import { availabilityLimitations, statusLimitations } from './domain/limitations.js';
import { availabilitySteps, statusSteps } from './domain/next-steps.js';
import {
  assessRisk,
  compareNames,
  isPotentiallyLive,
  type Candidate,
  type RiskLevel,
  type Similarity,
} from './domain/risk.js';
import { mexicoCityToday } from './domain/status.js';
import { MAX_PAGE_SIZE, MAX_PHONETIC_RESULTS, type ImpiApi, type ImpiCaseFile, type ImpiRow } from './impi/client.js';
import { messageOf } from './impi/errors.js';
import { NAME_FIELD } from './impi/requests.js';
import { enrichRows, keyOf, toTrademark, uniqueSorted, type Trademark } from './trademark.js';

const MAX_CONTAINS_PAGES = 3;
const MAX_ENRICHED = 40;
const MAX_CONFLICTS_RETURNED = 25;
const MAX_CASE_FILES = 5;
/** The website sets no maximum. This one keeps the load on IMPI and the size of the answer reasonable. */
export const MAX_COMPARED = 5;
/** IMPI answers with this "no image" picture when a file has no logo. */
const LOGO_PLACEHOLDER_SHA256 = '7ec287afe30ebf6191d9ed34af438b9e7d2b9a19617f6c95ee8b2f9301610f5f';
const IMAGE_TYPES = ['png', 'jpeg', 'webp', 'avif', 'gif'] as const;
const ALL_CLASSES = Array.from({ length: 45 }, (_, i) => i + 1);

/** The website's own phonetic threshold. */
export const DEFAULT_PHONETIC_THRESHOLD = 75;

export interface Conflict extends Trademark {
  similarity: Similarity;
  phoneticScore: number | null;
  /** null when no class was requested */
  inRequestedClass: boolean | null;
  statusChecked: boolean;
}

export interface ClassRisk {
  class: number;
  risk: RiskLevel;
  /** Potentially live marks in this class. */
  identical: number;
  verySimilar: number;
  other: number;
}

export interface AvailabilityReport {
  name: string;
  asOf: string;
  requestedClasses: number[];
  /** null when IMPI's related-class lookup failed */
  relatedClasses: number[] | null;
  /** Empty means all classes were searched. */
  searchedClasses: number[];
  /** null when no class was requested: one verdict for all 45 classes would mislead. */
  risk: RiskLevel | null;
  reasons: string[];
  /** Requested classes, or all 45 when none was requested. */
  riskByClass: ClassRisk[];
  conflicts: Conflict[];
  counts: { candidates: number; statusChecked: number; potentiallyLive: number; conflictsReturned: number };
  complete: boolean;
  warnings: string[];
  limitations: string[];
  nextSteps: string[];
}

export interface StatusQuery {
  expediente?: number | undefined;
  registro?: number | undefined;
  type?: number | undefined;
  year?: number | undefined;
}
export interface CaseFile {
  internationalRegistration: string | null;
  origin: string | null;
  description: string | null;
  firstUsedOn: string | null;
  publishedOn: string | null;
  oppositionOn: string | null;
  translation: string | null;
  transliteration: string | null;
  disclaimers: string | null;
  owners: string[];
  previousOwners: string[];
  licensees: string[];
  representatives: string[];
  authorizedUsers: string[];
  priorities: Array<{ number: string | null; country: string | null; date: string | null }>;
  agreements: Array<{
    number: string | null;
    recordedOn: string | null;
    expiresOn: string | null;
    relatedMarks: Array<{ expediente: string | null; type: string | null; year: string | null; registration: string | null; name: string | null }>;
  }>;
  notices: Array<{ type: string | null; description: string | null }>;
  /** Format of the attached sound or other file, for download_mark_file. */
  attachedFile: string | null;
  viennaCodes: Array<{ code: string; description: string | null }>;
  goodsAndServices: Array<{ class: number; classSystem: string | null; description: string | null }>;
}
export type MarkRecord = Trademark & { caseFile: CaseFile | null };
export interface StatusResult {
  asOf: string;
  total: number;
  matches: MarkRecord[];
  warnings: string[];
  limitations: string[];
  nextSteps: string[];
}
export interface Logo {
  bytes: Uint8Array;
  mimeType: string;
}
export interface Comparison {
  asOf: string;
  marks: Array<MarkRecord & { hasLogo: boolean | null }>;
  sharedClasses: number[];
  sharedViennaCodes: string[];
  sharedOwners: string[];
  warnings: string[];
  limitations: string[];
  nextSteps: string[];
}

interface Entry {
  row: ImpiRow;
  similarity: Similarity;
  score: number | null;
  hasStatus: boolean;
}

export class TrademarkService {
  constructor(
    private readonly api: ImpiApi,
    private readonly today: () => string = mexicoCityToday,
  ) {}

  async checkAvailability(name: string, classes: number[], includeRelated: boolean): Promise<AvailabilityReport> {
    const warnings: string[] = [];
    const requested = uniqueSorted(classes);
    const classesChosen = requested.length > 0;
    const related = classesChosen ? await this.relatedClasses(requested, includeRelated, warnings) : null;
    const searched = includeRelated ? uniqueSorted([...requested, ...(related ?? [])]) : requested;

    // Any failure here propagates: a partial search must never look like a clean one.
    const [phonetic, contains] = await Promise.all([
      this.api.searchPhonetic({ query: name, threshold: DEFAULT_PHONETIC_THRESHOLD, classes: searched }),
      this.searchContaining(name, searched),
    ]);

    const entries = new Map<string, Entry>();
    for (const row of phonetic.Results) {
      const score = row.Coincidencia?.Score ?? null;
      const similarity = compareNames(name, row.DatosGenerales.Denominacion ?? '', score);
      entries.set(keyOf(row), { row, similarity, score, hasStatus: false });
    }
    for (const row of contains.rows) {
      const score = entries.get(keyOf(row))?.score ?? null;
      const similarity = compareNames(name, row.DatosGenerales.Denominacion ?? '', score);
      entries.set(keyOf(row), { row, similarity, score, hasStatus: true });
    }

    const ranked = [...entries.values()].sort(byRelevance);
    const pending = ranked.filter((entry) => !entry.hasStatus).slice(0, MAX_ENRICHED);
    const details = await enrichRows(this.api, pending.map((entry) => entry.row), warnings);
    for (const entry of pending) {
      const detail = details.get(keyOf(entry.row));
      if (detail) Object.assign(entry, { row: detail, hasStatus: true });
    }

    const today = this.today();
    const requestedSet = new Set(requested);
    const assessed: Conflict[] = ranked.map(({ row, similarity, score, hasStatus }) => {
      const mark = toTrademark(row, today);
      if (!hasStatus) mark.notes = ['Status was not checked; treated as potentially live.'];
      return {
        ...mark,
        similarity,
        phoneticScore: score,
        // No class data means it cannot be ruled out for the requested classes.
        inRequestedClass: classesChosen ? mark.classes.length === 0 || mark.classes.some((c) => requestedSet.has(c)) : null,
        statusChecked: hasStatus,
      };
    });

    const truncated = contains.truncated || phonetic.Results.length < phonetic.TotalRecords || phonetic.Results.length >= MAX_PHONETIC_RESULTS;
    if (truncated) warnings.push('There may be more matches than were loaded; the weakest ones were not considered.');
    const statusChecked = assessed.filter((mark) => mark.statusChecked).length;
    const unchecked = assessed.length - statusChecked;
    if (unchecked) warnings.push(`${unchecked} of ${assessed.length} candidates were not status-checked.`);

    const candidates = (marks: Conflict[], inRequestedClass?: boolean): Candidate[] =>
      marks.map((mark) => ({ ...mark, inRequestedClass: inRequestedClass ?? mark.inRequestedClass ?? true }));
    const riskByClass = (classesChosen ? requested : ALL_CLASSES).map((niceClass) => {
      const inClass = assessed.filter(
        ({ classes }) => classes.includes(niceClass) || (classesChosen && classes.length === 0),
      );
      const { reasons: _reasons, ...result } = assessRisk(candidates(inClass, true), truncated);
      return { class: niceClass, ...result };
    });
    const live = assessed
      .filter(isPotentiallyLive)
      .sort((a, b) => rank(a) - rank(b) || Number(b.statusChecked) - Number(a.statusChecked));
    const conflicts = live.slice(0, MAX_CONFLICTS_RETURNED);
    const unclassified = live.filter((mark) => !mark.classes.some((c) => c <= 45)).length;
    if (unclassified && !classesChosen) {
      warnings.push(`${unclassified} potential conflict(s) have no Nice class on record, so they are missing from the risk per class.`);
    }
    const overall = classesChosen ? assessRisk(candidates(assessed), truncated) : null;
    const levels = overall ? [overall.risk] : riskByClass.map((c) => c.risk);
    if (conflicts.length < live.length) {
      warnings.push(`Only the ${conflicts.length} most relevant of ${live.length} potential conflicts are listed.`);
    }
    return {
      name,
      asOf: today,
      requestedClasses: requested,
      relatedClasses: related,
      searchedClasses: searched,
      risk: overall?.risk ?? null,
      reasons: overall?.reasons ?? ['No Nice class was chosen. All classes were searched; see the risk per class.'],
      riskByClass,
      conflicts,
      counts: {
        candidates: assessed.length,
        statusChecked,
        potentiallyLive: live.length,
        conflictsReturned: conflicts.length,
      },
      complete: !truncated && unchecked === 0,
      warnings,
      nextSteps: availabilitySteps({ classesChosen: requested.length > 0, conflicts: live.length }),
      limitations: availabilityLimitations({
        classesChosen,
        hasLowRisk: levels.includes('LOW'),
        truncated,
        unchecked,
        conflicts,
      }),
    };
  }

  /** Finds one case file; numbers repeat across application types, so ambiguity is an error. */
  async resolveCase(query: StatusQuery): Promise<Trademark> {
    const label = query.registro === undefined ? `expediente ${query.expediente}` : `registro ${query.registro}`;
    const { rows } = await this.findByNumber(query);
    if (rows.length === 1) return toTrademark(rows[0]!, this.today());
    if (rows.length === 0) throw new Error(`No record matches ${label}.`);
    const options = rows.map(({ DatosGenerales: d }) => `type ${d.IdTipoSolicitud}, year ${d.AnoSolicitud}, expediente ${d.Expediente} (${d.Denominacion ?? 'no name'})`);
    throw new Error(`${label} matches several records; pass the expediente, type and year of one: ${options.join('; ')}.`);
  }

  private async findByNumber(query: StatusQuery): Promise<{ rows: ImpiRow[]; truncated: boolean }> {
    const byRegistration = query.registro !== undefined;
    const value = byRegistration ? query.registro : query.expediente;
    const found = await this.api.searchSimple(
      {
        query: String(value),
        fields: [byRegistration ? 'REGISTRO' : 'EXPEDIENTE'],
        classes: [],
        useSynonyms: false,
        useNameSimilarity: false,
      },
      1,
      MAX_PAGE_SIZE,
    );
    const rows = found.Results.filter(({ DatosGenerales: d }) => {
      return (
        (byRegistration ? d.Registro : d.Expediente) === value &&
        (query.type === undefined || d.IdTipoSolicitud === query.type) &&
        (query.year === undefined || d.AnoSolicitud === query.year)
      );
    });

    return { rows, truncated: found.Results.length < found.TotalRecords };
  }

  async getStatus(query: StatusQuery): Promise<StatusResult> {
    const { rows, truncated } = await this.findByNumber(query);
    const warnings: string[] = [];
    if (truncated) warnings.push('There were more matches than this tool downloads.');
    if (rows.length > MAX_CASE_FILES) {
      warnings.push(`Case files are included for the first ${MAX_CASE_FILES} of ${rows.length} matches; narrow by type or year.`);
    }
    const today = this.today();
    const matches = await Promise.all(
      rows.map(async (row, index) => {
        const mark = toTrademark(row, today);
        return this.withCaseFile(mark, index < MAX_CASE_FILES, warnings);
      }),
    );
    return { asOf: today, total: matches.length, matches, warnings, limitations: statusLimitations(matches, true), nextSteps: statusSteps(matches) };
  }

  async compare(queries: StatusQuery[]): Promise<{ comparison: Comparison; logos: Array<Logo | null> }> {
    // Every mark must be found and unambiguous before anything else is loaded.
    const found = await Promise.all(queries.map((query) => this.resolveCase(query)));
    if (new Set(found.map((m) => `${m.type}/${m.year}/${m.expediente}`)).size < found.length) {
      throw new Error('The same record was given more than once.');
    }
    const warnings: string[] = [];
    const loaded = await Promise.all(
      found.map(async (mark) => {
        const [record, logo] = await Promise.all([
          this.withCaseFile(mark, true, warnings),
          this.getLogo(mark).catch((error: unknown) => {
            warnings.push(`Logo of ${mark.expediente} could not be loaded: ${messageOf(error)}`);
            return undefined;
          }),
        ]);
        return { record: { ...record, hasLogo: logo === undefined ? null : logo !== null }, logo: logo ?? null };
      }),
    );
    const marks = loaded.map(({ record }) => record);
    const comparison = {
      asOf: this.today(),
      marks,
      sharedClasses: shared(marks.map((mark) => mark.classes)),
      sharedViennaCodes: shared(marks.map((mark) => mark.caseFile?.viennaCodes.map((v) => v.code) ?? [])),
      sharedOwners: shared(marks.map((mark) => mark.owners)),
      warnings,
      limitations: statusLimitations(marks, false),
      nextSteps: statusSteps(marks),
    };
    return { comparison, logos: loaded.map(({ logo }) => logo) };
  }

  /** null when the file has no logo. */
  async getLogo(mark: Trademark): Promise<Logo | null> {
    const bytes = await this.api.getLogo(mark);
    if (createHash('sha256').update(bytes).digest('hex') === LOGO_PLACEHOLDER_SHA256) return null;
    const type = IMAGE_TYPES.find((image) => image === detectFileType(bytes));
    if (!type) throw new Error('IMPI did not return a valid image.');
    return { bytes, mimeType: `image/${type}` };
  }

  /** null when nothing is attached to the mark. */
  async getMarkFile(mark: Trademark): Promise<Uint8Array | null> {
    const { FileMarca } = await this.api.getCaseFile(mark);
    return FileMarca === 1 ? this.api.getMarkFile(mark) : null;
  }

  private async withCaseFile(mark: Trademark, load: boolean, warnings: string[]): Promise<MarkRecord> {
    if (!load) return { ...mark, caseFile: null };
    try {
      const file = await this.api.getCaseFile(mark);
      return { ...mark, filedOn: file.FechaPresentacion ?? mark.filedOn, caseFile: toCaseFile(file) };
    } catch (error) {
      warnings.push(`Case file ${mark.expediente} could not be loaded: ${messageOf(error)}`);
      return { ...mark, caseFile: null };
    }
  }

  private async relatedClasses(classes: number[], required: boolean, warnings: string[]): Promise<number[] | null> {
    try {
      const lists = await Promise.all(classes.map((c) => this.api.getRelatedClasses(c)));
      return uniqueSorted(lists.flat()).filter((c) => !classes.includes(c));
    } catch (error) {
      if (required) throw error;
      warnings.push(`Related classes could not be loaded: ${messageOf(error)}`);
      return null;
    }
  }

  private async searchContaining(name: string, classes: number[]) {
    const query = { query: name, fields: [NAME_FIELD], classes, useSynonyms: false, useNameSimilarity: false };
    const load = (page: number) => this.api.searchSimple(query, page, MAX_PAGE_SIZE);
    const first = await load(1);
    const pages = Math.min(Math.ceil(first.TotalRecords / MAX_PAGE_SIZE), MAX_CONTAINS_PAGES);
    const rest = await Promise.all(Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => load(i + 2)));
    const rows = [first, ...rest].flatMap((page) => page.Results);
    return { rows, truncated: rows.length < first.TotalRecords };
  }
}

const SIMILARITY_ORDER: Record<Similarity, number> = { EXACT: 0, HIGH: 1, MODERATE: 2 };

function rank(item: Pick<Conflict, 'similarity' | 'inRequestedClass'>): number {
  return SIMILARITY_ORDER[item.similarity] + (item.inRequestedClass === false ? 3 : 0);
}

function byRelevance(a: Entry, b: Entry): number {
  return SIMILARITY_ORDER[a.similarity] - SIMILARITY_ORDER[b.similarity] || (b.score ?? 0) - (a.score ?? 0);
}

/** Values present in two or more of the lists. */
function shared<T>(lists: T[][]): T[] {
  const counts = new Map<T, number>();
  for (const value of lists.flatMap((list) => [...new Set(list)])) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].filter(([, count]) => count > 1).map(([value]) => value);
}

function toCaseFile(file: ImpiCaseFile): CaseFile {
  return {
    internationalRegistration: file.NumRegistroInternacional,
    origin: file.OrigenDescripcion,
    description: file.DescripcionMarca,
    firstUsedOn: file.FechaPrimerUso,
    owners: file.Titulares,
    previousOwners: file.TitularesAnteriores,
    licensees: file.Licenciatarios,
    representatives: file.Apoderados,
    authorizedUsers: file.UsuariosAutorizados,
    publishedOn: file.FechaPublicacionGaceta,
    oppositionOn: file.FechaOposicion,
    translation: file.Traduccion,
    transliteration: file.Transliteracion,
    disclaimers: file.LeyendasFiguras,
    priorities: file.Prioridades.map((p) => ({ number: p.NumeroPrioridad, country: p.Pais, date: p.FechaPrioridad })),
    agreements: file.Convenios.map((agreement) => ({
      number: agreement.NumeroConvenio,
      recordedOn: agreement.FechaInscripcion,
      expiresOn: agreement.FechaVigencia,
      relatedMarks: agreement.Registros.map((mark) => ({
        expediente: mark.ExpedienteRegistro,
        type: mark.TipoSolicitudRegistro,
        year: mark.AnoSolicitudRegistro,
        registration: mark.Registro,
        name: mark.Denominacion,
      })),
    })),
    notices: file.Avisos.map((notice) => ({ type: notice.TipoMensaje, description: notice.DescripcionMensaje })),
    attachedFile: file.FileMarca === 1 ? (file.Extension_Archivo ?? 'unknown') : null,
    viennaCodes: file.CodigoViena.map((v) => ({ code: v.Codigo, description: v.Descripcion })),
    goodsAndServices: file.ProductosServicios.map((item) => ({
      class: item.Clase,
      classSystem: item.TipoClase === null ? null : item.TipoClase === 'N' ? 'national' : 'nice',
      description: item.Producto,
    })),
  };
}
