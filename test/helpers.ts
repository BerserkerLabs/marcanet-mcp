import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { ImpiApi, ImpiCaseFile, ImpiRow, ImpiSearchPage } from '../src/impi/client.js';
import { createServer } from '../src/server.js';

export const TODAY = '2026-12-23';
export const empty: ImpiSearchPage = { TotalRecords: 0, Results: [] };
export const active = { Registro: 9, FechaVigencia: '2030-01-01', Estatus: 'Concedido' };
export const expired = { Registro: 9, FechaVigencia: '2020-01-01', Estatus: 'Concedido' };

export function row(expediente: number, name: string, over: Partial<ImpiRow['DatosGenerales']> = {}, score?: number): ImpiRow {
  return {
    DatosGenerales: {
      IdTipoSolicitud: 1, AnoSolicitud: 1985, Expediente: expediente, TipoSolicitud: 'REGISTRO DE MARCA', TipoMarca: null,
      Registro: null, TxtClases: '30', Denominacion: name, Estatus: null, FechaRecepcion: null, FechaRegistro: null,
      FechaVigencia: null, ...over,
    },
    Interesado: [
      { NombreInteresado: 'OWNER', RelacionDescripcion: 'TITULAR' },
      { NombreInteresado: 'OLD OWNER', RelacionDescripcion: 'TITULAR ANTERIOR' },
    ],
    Coincidencia: score === undefined ? null : { Score: score },
    SimilarName: null,
  };
}

export const pageOf = (rows: ImpiRow[], total = rows.length, extra: Partial<ImpiSearchPage> = {}): ImpiSearchPage => ({
  TotalRecords: total,
  Results: rows,
  ...extra,
});

const field = (FieldId: number, NameInApp: string, FieldDataType: string, over = {}) => ({
  FieldId, NameInApp, FieldDataType, Description: NameInApp, SectionName: 'S', DropdownList: false, SupportsOrderedComparison: false, ...over,
});
export const FIELDS = [
  field(17, 'NOM_DENOMINACION', 'VARCHAR'),
  field(26, 'COD_CLASE', 'NUMBER'),
  field(60, 'NOMBRE_TITULAR', 'VARCHAR'),
  field(5, 'FECHA_REGISTRO', 'DATE', { SupportsOrderedComparison: true }),
  field(25, 'COD_DELEGACION_FEDERAL', 'NUMBER', { DropdownList: true }),
];

/** Every method not overridden fails loudly, except the lookups most tools need. */
export function fakeApi(over: Partial<ImpiApi> = {}): ImpiApi {
  const unexpected = async (): Promise<never> => { throw new Error('unexpected IMPI call'); };
  return {
    searchSimple: async () => empty,
    searchPhonetic: async () => empty,
    searchFigurative: unexpected,
    searchSpecialized: unexpected,
    getDetails: async () => [],
    getCaseFile: unexpected,
    getRelatedClasses: async () => [29],
    getSimpleFields: async () => [
      { Value: 'Solicitud', Fields: [{ Key: 'NOM_DENOMINACION', Value: 'Denominación' }, { Key: 'NOMBRE_TITULAR', Value: 'Titular' }] },
    ],
    getAdvancedFields: async () => FIELDS,
    getFieldOptions: async () => [{ label: 'SONORA', value: '34' }],
    getTotals: unexpected,
    getStatistics: unexpected,
    getLogo: unexpected,
    getMarkFile: unexpected,
    exportSearch: unexpected,
    exportCaseFile: unexpected,
    getAsset: unexpected,
    ...over,
  };
}

export async function withClient<T>(api: ImpiApi, use: (client: Client) => Promise<T>): Promise<T> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await createServer(api, () => TODAY).connect(serverSide);
  await client.connect(clientSide);
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}

export function call(api: ImpiApi, name: string, args: Record<string, unknown>) {
  return withClient(api, async (client) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
    return {
      isError: result.isError === true,
      text: content.map((part) => part.text ?? '').join('\n'),
      content,
      data: result.structuredContent as any,
    };
  });
}

/** A case file with nothing in it but what a test sets. */
export const caseFile = (over: Partial<ImpiCaseFile> = {}): ImpiCaseFile => ({
  NumRegistroInternacional: null, OrigenDescripcion: null, DescripcionMarca: null, FechaPresentacion: null, FechaPrimerUso: null,
  FechaPublicacionGaceta: null, FechaOposicion: null, Traduccion: null, Transliteracion: null, LeyendasFiguras: null,
  FileMarca: 0, Extension_Archivo: null, Titulares: [], TitularesAnteriores: [], Licenciatarios: [], Apoderados: [],
  UsuariosAutorizados: [], Prioridades: [], Convenios: [], Avisos: [], CodigoViena: [], ProductosServicios: [], ...over,
});
