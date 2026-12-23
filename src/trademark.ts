import { documentViewerUrl } from './domain/document-viewer.js';
import { deriveStatus, type DerivedStatus } from './domain/status.js';
import { DETAILS_BATCH_SIZE, type CaseKey, type ImpiApi, type ImpiRow } from './impi/client.js';
import { messageOf } from './impi/errors.js';

export interface Trademark extends CaseKey, DerivedStatus {
  name: string | null;
  registration: number | null;
  applicationType: string | null;
  markType: string | null;
  classes: number[];
  filedOn: string | null;
  registeredOn: string | null;
  expiresOn: string | null;
  owners: string[];
  documentViewerUrl: string | null;
}

export function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

export function toKey({ DatosGenerales: d }: ImpiRow): CaseKey {
  return { type: d.IdTipoSolicitud, year: d.AnoSolicitud, expediente: d.Expediente };
}

export function keyOf(row: ImpiRow): string {
  const { type, year, expediente } = toKey(row);
  return `${type}/${year}/${expediente}`;
}

export function toTrademark(row: ImpiRow, today: string): Trademark {
  const d = row.DatosGenerales;
  const facts = {
    registration: d.Registro,
    registeredOn: d.FechaRegistro,
    expiresOn: d.FechaVigencia,
    filedOn: d.FechaRecepcion,
  };
  const owners = (row.Interesado ?? [])
    .filter((party) => party.RelacionDescripcion === 'TITULAR')
    .flatMap((party) => party.NombreInteresado ?? []);
  return {
    ...toKey(row),
    ...facts,
    name: d.Denominacion,
    applicationType: d.TipoSolicitud,
    markType: d.TipoMarca,
    classes: uniqueSorted((d.TxtClases?.match(/\d+/g) ?? []).map(Number)),
    owners: [...new Set(owners)],
    documentViewerUrl: documentViewerUrl(toKey(row)),
    ...deriveStatus({ ...facts, rawStatus: d.Estatus }, today),
  };
}

/** Loads status and dates, except for records without a series, which IMPI cannot look up. Failed batches become warnings; the HTTP layer limits concurrency. */
export async function enrichRows(api: ImpiApi, rows: ImpiRow[], warnings: string[]): Promise<Map<string, ImpiRow>> {
  const known = rows.filter((row) => row.DatosGenerales.AnoSolicitud !== null);
  const batches: ImpiRow[][] = [];
  for (let i = 0; i < known.length; i += DETAILS_BATCH_SIZE) batches.push(known.slice(i, i + DETAILS_BATCH_SIZE));
  const loaded = await Promise.allSettled(batches.map((batch) => api.getDetails(batch.map(toKey))));
  const details = new Map<string, ImpiRow>();
  const failures = new Set<string>();
  for (const outcome of loaded) {
    if (outcome.status === 'rejected') failures.add(messageOf(outcome.reason));
    else for (const row of outcome.value) details.set(keyOf(row), row);
  }
  for (const failure of failures) warnings.push(`Some statuses could not be loaded: ${failure}`);
  return details;
}
