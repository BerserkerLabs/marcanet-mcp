/** Request bodies exactly as the Marcanet 2.0 website builds them. Exports reuse the search bodies. */

export const OPERATORS = {
  '=': 0,
  '>': 1,
  '<': 2,
  between: 3,
  '>=': 4,
  '<=': 5,
  similar_to: 6,
  synonym_of: 7,
} as const;
export type Comparison = keyof typeof OPERATORS;

export type ApiCondition =
  | { Type: 0; Field: string; Operator: number; Value: string }
  | { Type: 1; NomDenominacion: string; Umbral: number; ClaseNiza: string[] }
  | { Type: 2; ImageBase64: string; Umbral: number; ClaseNiza: string[] };
export interface ApiGroup {
  GroupOperator: 0 | 1;
  Conditions: ApiCondition[];
  SubGroups: ApiGroup[];
}

export const NAME_FIELD = 'NOM_DENOMINACION';
const PERSON_FIELDS = new Set([
  'NOMBRE_TITULAR',
  'NOMBRE_APODERADO',
  'NOMBRE_TITULAR_ANTERIOR',
  'NOMBRE_LICENCIATARIO',
  'NOMBRE_USUARIO_AUTORIZADO',
]);
export const isPersonField = (field: string): boolean => PERSON_FIELDS.has(field.toUpperCase());

export interface SimpleQuery {
  query: string;
  fields: string[];
  classes: number[];
  useSynonyms: boolean;
  useNameSimilarity: boolean;
}

export function simpleBody(q: SimpleQuery, page: number, pageSize: number) {
  const anyOf = (Conditions: ApiCondition[]): ApiGroup => ({ GroupOperator: 1, Conditions, SubGroups: [] });
  const groups = [
    anyOf(
      q.fields.map((Field) => ({
        Type: 0,
        Field,
        Operator: q.useNameSimilarity && isPersonField(Field) ? OPERATORS.similar_to : OPERATORS['='],
        Value: q.query,
      })),
    ),
  ];
  if (q.classes.length) {
    groups.push(anyOf(q.classes.map((c) => ({ Type: 0, Field: 'COD_CLASE', Operator: 0, Value: String(c) }))));
  }
  return {
    UseNameSimilarity: q.useNameSimilarity,
    UseSynonyms: q.useSynonyms,
    SearchGroup: { GroupOperator: 0, Conditions: [], SubGroups: groups },
    OrderBy: null,
    NumeroPagina: page,
    LargoPagina: pageSize,
  };
}

export interface PhoneticQuery {
  query: string;
  threshold: number;
  classes: number[];
}

export function phoneticBody(q: PhoneticQuery) {
  return {
    NomDenominacion: q.query,
    Umbral: q.threshold,
    Ids: null,
    CodigosViena: null,
    ClaseNiza: q.classes.map(String),
  };
}

/** The first request uploads the image; later pages and exports refer to it by search id. */
export function figurativeBody(source: { image: string } | { searchId: number }, classes: number[], page: number, pageSize: number) {
  return {
    file: 'image' in source ? source.image : null,
    ignore_quality: 1,
    datasets: 'MXS',
    classes: classes.length ? classes.join(',') : null,
    search_id: 'searchId' in source ? source.searchId : null,
    results_per_page: pageSize,
    page,
  };
}

export function specializedBody(group: ApiGroup, page: number, pageSize: number) {
  return { SearchGroup: group, OrderBy: null, NumeroPagina: page, LargoPagina: pageSize };
}
