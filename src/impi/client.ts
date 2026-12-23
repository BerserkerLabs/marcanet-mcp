import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import * as z from 'zod/v4';
import { ImpiError } from './errors.js';
import { DEFAULT_TIMEOUT_MS, ImpiHttp, parseJson, SLOW_TIMEOUT_MS, unexpected, type RawResponse } from './http.js';
import {
  figurativeBody,
  phoneticBody,
  simpleBody,
  specializedBody,
  type ApiGroup,
  type PhoneticQuery,
  type SimpleQuery,
} from './requests.js';

const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 50;
const EXPORT_POLL_MS = 3_000; // same interval as the website
const EXPORT_TIMEOUT_MS = 5 * 60_000;
export const MAX_PAGE_SIZE = 100;
export const DETAILS_BATCH_SIZE = 10;
/** IMPI returns at most this many phonetic matches, the best ones. */
export const MAX_PHONETIC_RESULTS = 1000;

/** IMPI uses -1 and 0 as "no value" for numbers. */
const positiveInt = z
  .number()
  .nullish()
  .transform((value) => (value && value > 0 ? value : null));
const text = z
  .string()
  .nullish()
  .transform((value) => value?.trim() || null);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}/)
  .nullish()
  .transform((value) => value?.slice(0, 10) ?? null);
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((value) => value ?? []);

/** Missing on a few records, such as some well-known marks. */
const seriesYear = z
  .number()
  .int()
  .nullish()
  .transform((value) => value ?? null);

const rowSchema = z.object({
  DatosGenerales: z.object({
    IdTipoSolicitud: z.number().int(),
    AnoSolicitud: seriesYear,
    Expediente: z.number().int(),
    TipoSolicitud: text,
    TipoMarca: text,
    Registro: positiveInt,
    TxtClases: text,
    Denominacion: text,
    Estatus: text,
    FechaRecepcion: day,
    FechaRegistro: day,
    FechaVigencia: day,
  }),
  Interesado: z.array(z.object({ NombreInteresado: text, RelacionDescripcion: text })).nullish(),
  Coincidencia: z.object({ Score: z.number().nullish() }).nullish(),
  BySynonym: z.boolean().nullish(),
  SimilarName: text,
});
export type ImpiRow = z.output<typeof rowSchema>;

const searchSchema = z.object({
  SearchId: z.number().nullish(),
  TotalRecords: z.number().int().nonnegative(),
  Results: z.array(rowSchema),
  Synonyms: z.array(z.object({ Word: z.string(), Alternatives: list(z.string()) })).nullish(),
});
export type ImpiSearchPage = z.output<typeof searchSchema>;

const unifiedSchema = z.object({
  TotalRecords: z.number().int().nonnegative(),
  Results: z.array(
    z.object({
      TipoSolicitudId: z.number().int(),
      AnoSolicitud: seriesYear,
      Expediente: z.number().int(),
      TipoSolicitud: text,
      TipoComposicion: text,
      TipoMarca: text,
      TxtClases: text,
      Registro: positiveInt,
      Estatus: text,
      Denominacion: text,
      Titulares: text,
      FechaRecepcion: day,
      FechaRegistro: day,
      FechaVigencia: day,
      PhoneticScore: z.number().nullish(),
      FigurativeScore: z.number().nullish(),
      BySynonym: z.boolean().nullish(),
      SimilarName: text,
    }),
  ),
});
export interface SpecializedPage {
  total: number;
  rows: Array<{ row: ImpiRow; phonetic: number | null; figurative: number | null }>;
}

// Unknown keys are dropped here, which is what keeps addresses, phones, emails and RFCs out.
const looseText = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((value) => (value == null || value === -1 ? null : String(value).trim() || null));
/** For fields known only from the website's code: an odd value must not hide the rest of the case file. */
const looseDay = day.catch(null);
const people = list(z.object({ Nombre: text })).transform((items) => items.flatMap((person) => person.Nombre ?? []));
const caseFileSchema = z.object({
  NumRegistroInternacional: text.transform((value) => (value === '-1' || value === '0' ? null : value)),
  OrigenDescripcion: text,
  DescripcionMarca: text,
  FechaPresentacion: day,
  FechaPrimerUso: day,
  FechaPublicacionGaceta: looseDay,
  FechaOposicion: looseDay,
  Traduccion: looseText,
  Transliteracion: looseText,
  LeyendasFiguras: looseText,
  FileMarca: z.number().nullish(),
  Extension_Archivo: text,
  Titulares: people,
  TitularesAnteriores: people,
  Licenciatarios: people,
  Apoderados: people,
  UsuariosAutorizados: people,
  Prioridades: list(z.object({ NumeroPrioridad: looseText, Pais: looseText, FechaPrioridad: looseDay })),
  Convenios: list(
    z.object({
      NumeroConvenio: looseText,
      FechaInscripcion: looseDay,
      FechaVigencia: looseDay,
      Registros: list(
        z.object({
          ExpedienteRegistro: looseText,
          TipoSolicitudRegistro: looseText,
          AnoSolicitudRegistro: looseText,
          Registro: looseText,
          Denominacion: looseText,
        }),
      ),
    }),
  ),
  Avisos: list(z.object({ TipoMensaje: looseText, DescripcionMensaje: looseText })),
  CodigoViena: list(z.object({ Codigo: z.string(), Descripcion: text })),
  ProductosServicios: list(z.object({ Clase: z.number().int(), TipoClase: text, Producto: text })),
});
export type ImpiCaseFile = z.output<typeof caseFileSchema>;

const relatedSchema = z.object({ ClasesRelacionadas: z.array(z.number().int().min(1).max(45)) });
const simpleFieldsSchema = z.array(
  z.object({ Value: z.string(), Fields: z.array(z.object({ Key: z.string(), Value: z.string() })) }),
);
const advancedFieldsSchema = z.array(
  z.object({
    FieldId: z.number().int(),
    NameInApp: z.string(),
    Description: z.string(),
    SectionName: z.string(),
    DropdownList: z.boolean(),
    SupportsOrderedComparison: z.boolean(),
    FieldDataType: z.string().nullable(),
  }),
);
export type AdvancedField = z.output<typeof advancedFieldsSchema>[number];
const optionsSchema = z.array(z.object({ Description: z.string().transform((v) => v.trim()), Value: text }));
const totalsSchema = z.array(z.object({ Indicador: z.string(), Total: z.number() }));
const counts = z.object({ Total: z.number(), Marcas: z.number(), Avisos: z.number(), Nombres: z.number() });
const place = z.object({ Anio: z.number(), Solicitudes: counts, Concesiones: counts });
const statisticsSchema = z.object({
  Metadata: z.object({ Corte: z.string() }),
  ResumenAnual: z.array(z.object({ Anio: z.number(), Solicitudes: counts, Concesiones: counts })),
  MedioPresentacion: z.array(
    z.object({ Anio: z.number(), Total: z.number(), Presencial: z.number(), Linea: z.number(), Madrid: z.number() }),
  ),
  VigentesAcumulados: counts,
  Estados: z.array(place.extend({ Estado: z.string() })),
  Paises: z.array(place.extend({ Pais: z.string() })),
});
export type ImpiStatistics = z.output<typeof statisticsSchema>;

const jobSchema = z.object({
  Id: z.string().regex(/^[\w-]+$/),
  Estado: z.string(),
  Mensaje: z.string().nullish(),
});

export interface CaseKey {
  type: number;
  /** Without it IMPI cannot open the record. */
  year: number | null;
  expediente: number;
}
export interface DownloadedFile {
  bytes: Uint8Array;
  suggestedName: string | null;
}
export type ExportFormat = 'xlsx' | 'pdf';
export type ExportRequest =
  | { kind: 'simple'; query: SimpleQuery; total: number }
  | { kind: 'phonetic'; query: PhoneticQuery }
  | { kind: 'figurative'; searchId: number; classes: number[]; total: number }
  | { kind: 'specialized'; group: ApiGroup; total: number };

export interface ImpiApi {
  searchSimple(query: SimpleQuery, page: number, pageSize: number): Promise<ImpiSearchPage>;
  /** Returns every match at once, best score first, without status or dates. */
  searchPhonetic(query: PhoneticQuery): Promise<ImpiSearchPage>;
  searchFigurative(source: { image: string } | { searchId: number }, classes: number[], page: number, pageSize: number): Promise<ImpiSearchPage>;
  searchSpecialized(group: ApiGroup, page: number, pageSize: number): Promise<SpecializedPage>;
  getDetails(keys: CaseKey[]): Promise<ImpiRow[]>;
  getCaseFile(key: CaseKey): Promise<ImpiCaseFile>;
  getRelatedClasses(niceClass: number): Promise<number[]>;
  getSimpleFields(): Promise<z.output<typeof simpleFieldsSchema>>;
  getAdvancedFields(): Promise<AdvancedField[]>;
  getFieldOptions(fieldId: number): Promise<Array<{ label: string; value: string }>>;
  getTotals(): Promise<Array<{ name: string; total: number }>>;
  getStatistics(): Promise<ImpiStatistics>;
  getLogo(key: CaseKey): Promise<Uint8Array>;
  /** Sound, video or other file attached to a non-traditional mark. */
  getMarkFile(key: CaseKey): Promise<Uint8Array>;
  exportSearch(request: ExportRequest, format: ExportFormat): Promise<DownloadedFile>;
  exportCaseFile(key: CaseKey): Promise<DownloadedFile>;
  getAsset(path: string): Promise<unknown>;
}

export class ImpiClient implements ImpiApi {
  private readonly http: ImpiHttp;
  private readonly cache = new Map<string, { expires: number; value: unknown }>();

  constructor(
    fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
    private readonly wait: (ms: number) => Promise<unknown> = sleep,
  ) {
    this.http = new ImpiHttp(fetchFn);
  }

  searchSimple(query: SimpleQuery, page: number, pageSize: number) {
    return this.request(searchSchema, '/api/search/simple', simpleBody(query, page, pageSize));
  }

  searchPhonetic(query: PhoneticQuery) {
    return this.request(searchSchema, '/api/search/phonetic', phoneticBody(query), SLOW_TIMEOUT_MS);
  }

  searchFigurative(source: { image: string } | { searchId: number }, classes: number[], page: number, pageSize: number) {
    return this.request(searchSchema, '/api/search/figurative', figurativeBody(source, classes, page, pageSize), SLOW_TIMEOUT_MS);
  }

  async searchSpecialized(group: ApiGroup, page: number, pageSize: number): Promise<SpecializedPage> {
    const body = specializedBody(group, page, pageSize);
    const data = await this.request(unifiedSchema, '/api/search/advanced-unified', body, SLOW_TIMEOUT_MS);
    return {
      total: data.TotalRecords,
      rows: data.Results.map((r) => ({
        phonetic: r.PhoneticScore || null,
        figurative: r.FigurativeScore || null,
        row: {
          DatosGenerales: { ...r, IdTipoSolicitud: r.TipoSolicitudId, TipoMarca: r.TipoComposicion ?? r.TipoMarca },
          Interesado: r.Titulares ? [{ NombreInteresado: r.Titulares, RelacionDescripcion: 'TITULAR' }] : [],
          BySynonym: r.BySynonym,
          SimilarName: r.SimilarName,
        },
      })),
    };
  }

  getDetails(keys: CaseKey[]) {
    return this.request(z.array(rowSchema), '/api/Expediente/result-details', {
      Keys: keys.map((k) => ({ TipoSolicitud: k.type, AnoSolicitud: k.year, Expediente: k.expediente })),
    });
  }

  getCaseFile(key: CaseKey) {
    return this.request(caseFileSchema, '/api/Expediente', caseBody(key));
  }

  async getRelatedClasses(niceClass: number) {
    return (await this.request(relatedSchema, `/api/niza/clases/${niceClass}/relacionadas`)).ClasesRelacionadas;
  }

  getSimpleFields() {
    return this.request(simpleFieldsSchema, '/api/search-config/simple-fields');
  }

  async getAdvancedFields() {
    const fields = await this.request(advancedFieldsSchema, '/api/search-config/advanced-fields');
    return fields.filter((field) => field.FieldId > 0); // 0 is the "- Seleccione -" placeholder
  }

  async getFieldOptions(fieldId: number) {
    const options = await this.request(optionsSchema, `/api/search-config/dropdown-options?id=${fieldId}`);
    return options.flatMap((o) => (o.Value === null ? [] : [{ label: o.Description, value: o.Value }]));
  }

  async getTotals() {
    const totals = await this.request(totalsSchema, '/api/Stadistics/Init');
    return totals.map((t) => ({ name: t.Indicador, total: t.Total }));
  }

  getStatistics() {
    return this.request(statisticsSchema, '/api/Stadistics/signos');
  }

  async getLogo(key: CaseKey) {
    return (await this.http.get(`/api/Logo?${fileQuery(key)}`)).bytes;
  }

  async getMarkFile(key: CaseKey) {
    return (await this.http.get(`/api/Logo/archivo?${fileQuery(key)}`, SLOW_TIMEOUT_MS)).bytes;
  }

  async exportSearch(request: ExportRequest, format: ExportFormat): Promise<DownloadedFile> {
    const [path, body] = exportTarget(request);
    if (format === 'xlsx') return toFile(await this.http.post(`${path}/export`, JSON.stringify(body), SLOW_TIMEOUT_MS));

    // PDFs are built by a background job on IMPI's side.
    const created = await this.http.post(`${path}/export/pdf/trabajo`, JSON.stringify(body), SLOW_TIMEOUT_MS);
    const { Id } = parseJob(path, created);
    const deadline = this.now() + EXPORT_TIMEOUT_MS;
    for (;;) {
      await this.wait(EXPORT_POLL_MS);
      const job = parseJob(path, await this.http.get(`/api/exportaciones/${Id}`));
      if (job.Estado === 'lista') return toFile(await this.http.get(`/api/exportaciones/${Id}/archivo`));
      if (job.Estado === 'fallida') throw new ImpiError('API', `IMPI could not build the PDF: ${job.Mensaje ?? 'no reason given'}`);
      if (this.now() >= deadline) {
        throw new ImpiError('TIMEOUT', `IMPI did not finish the PDF within ${EXPORT_TIMEOUT_MS / 60_000} minutes.`);
      }
    }
  }

  async exportCaseFile(key: CaseKey) {
    return toFile(await this.http.post('/api/expediente/export/pdf', JSON.stringify(caseBody(key)), SLOW_TIMEOUT_MS));
  }

  async getAsset(path: string) {
    return parseJson(path, await this.http.asset(path));
  }

  /** GET without a body, POST with one. Only valid, successful answers are cached. */
  private async request<T>(schema: z.ZodType<T>, path: string, body?: unknown, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    // Hashed because the body may hold a whole image.
    const key = createHash('sha256').update(`${path}\n${payload ?? ''}`).digest('hex');
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) return hit.value as T;

    const response = payload === undefined ? await this.http.get(path) : await this.http.post(path, payload, timeoutMs);
    const envelope = z
      .object({ Result: z.object({ Status: z.boolean(), Error: z.string().nullish() }), Data: z.unknown() })
      .safeParse(parseJson(path, response));
    if (!envelope.success) throw unexpected(path, envelope.error);
    const { Result, Data } = envelope.data;
    if (!Result.Status) {
      throw new ImpiError('API', `IMPI could not complete the request: ${Result.Error ?? 'no reason given'}`);
    }
    const data = schema.safeParse(Data);
    if (!data.success) throw unexpected(path, data.error);

    this.cache.delete(key);
    this.cache.set(key, { expires: this.now() + CACHE_TTL_MS, value: data.data });
    if (this.cache.size > CACHE_MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
    return data.data;
  }
}

const caseBody = (key: CaseKey) => ({ Type: key.type, Year: yearOf(key), Expediente: key.expediente });
const fileQuery = (key: CaseKey) => `Type=${key.type}&Year=${yearOf(key)}&Number=${key.expediente}`;

function yearOf(key: CaseKey): number {
  if (key.year === null) throw new Error(`IMPI lists expediente ${key.expediente} without a series, so its file cannot be opened.`);
  return key.year;
}

/** Like the website, exports ask for one page that holds every result. */
function exportTarget(request: ExportRequest): [path: string, body: unknown] {
  switch (request.kind) {
    case 'simple':
      return ['/api/search/simple', simpleBody(request.query, 1, request.total)];
    case 'phonetic':
      return ['/api/search/phonetic', phoneticBody(request.query)];
    case 'figurative':
      return ['/api/search/figurative', figurativeBody({ searchId: request.searchId }, request.classes, 1, request.total)];
    case 'specialized':
      return ['/api/search/advanced-unified', specializedBody(request.group, 1, request.total)];
  }
}

function parseJob(path: string, response: RawResponse) {
  const job = jobSchema.safeParse(parseJson(path, response));
  if (!job.success) throw unexpected(path, job.error);
  return job.data;
}

function toFile({ bytes, disposition }: RawResponse): DownloadedFile {
  const name = /filename="?([^";]+)"?/i.exec(disposition ?? '')?.[1]?.trim();
  return { bytes, suggestedName: name || null };
}
