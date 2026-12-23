export const TRADEMARK_STATUSES = [
  'REGISTERED_ACTIVE',
  'REGISTERED_GRACE_PERIOD',
  'EXPIRED',
  'APPLICATION_PENDING',
  'CLOSED_WITHOUT_REGISTRATION',
  'UNKNOWN',
] as const;
export type TrademarkStatus = (typeof TRADEMARK_STATUSES)[number];

/** Dates are ISO calendar days (YYYY-MM-DD), which compare correctly as strings. */
export interface StatusInput {
  registration: number | null;
  registeredOn: string | null;
  expiresOn: string | null;
  filedOn: string | null;
  rawStatus: string | null;
}

export interface DerivedStatus {
  status: TrademarkStatus;
  rawStatus: string | null;
  needsManualCheck: boolean;
  notes: string[];
}

const GRACE_MONTHS = 6; // LFPPI art. 237
const USE_DECLARATION_START = '2018-08-10';
const USE_DECLARATION_MONTHS = 3 * 12 + 3; // LFPPI art. 233
const STALE_APPLICATION_MONTHS = 36;

export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0));
  lastDay.setUTCDate(Math.min(date, lastDay.getUTCDate()));
  return lastDay.toISOString().slice(0, 10);
}

export function mexicoCityToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function deriveStatus(input: StatusInput, today: string): DerivedStatus {
  const { rawStatus, registeredOn, expiresOn, filedOn } = input;
  const raw = rawStatus?.trim().toLowerCase() ?? '';
  const open = raw === 'en trámite';
  const closed = raw === 'terminado';
  const result = (status: TrademarkStatus, notes: string[] = [], needsManualCheck = false): DerivedStatus => ({
    status,
    rawStatus,
    needsManualCheck,
    notes,
  });

  if (input.registration === null || input.registration <= 0) {
    if (closed) return result('CLOSED_WITHOUT_REGISTRATION');
    if (!open) return result('UNKNOWN', ['IMPI data is insufficient to determine the status.'], true);
    if (filedOn && addMonths(filedOn, STALE_APPLICATION_MONTHS) < today) {
      return result(
        'APPLICATION_PENDING',
        [`Filed on ${filedOn} and still listed as pending; the record may be outdated. Check the case file.`],
        true,
      );
    }
    return result('APPLICATION_PENDING');
  }

  if (!expiresOn) return result('UNKNOWN', ['Registered, but IMPI returned no expiry date.'], true);

  if (today > expiresOn) {
    const graceEnd = addMonths(expiresOn, GRACE_MONTHS);
    if (today <= graceEnd) {
      return result('REGISTERED_GRACE_PERIOD', [
        `Expired on ${expiresOn}; renewal can still be requested until ${graceEnd} (LFPPI art. 237).`,
      ]);
    }
    return open
      ? result(
          'EXPIRED',
          [`Expired on ${expiresOn}, but IMPI lists it as "En trámite"; a renewal may be unresolved. Check the case file.`],
          true,
        )
      : result('EXPIRED', [`Expired on ${expiresOn}.`]);
  }

  if (closed) {
    return result('UNKNOWN', ['IMPI lists the file as "Terminado" although the registration has not expired.'], true);
  }

  const notes: string[] = [];
  if (open) {
    notes.push('IMPI lists it as "En trámite", but it has a registration number and has not expired.');
  }
  if (
    registeredOn &&
    registeredOn >= USE_DECLARATION_START &&
    addMonths(registeredOn, USE_DECLARATION_MONTHS) < today
  ) {
    notes.push(
      'A third-year declaration of use was due (LFPPI art. 233). This data does not show whether it was filed; without it the registration lapses.',
    );
  }
  return result('REGISTERED_ACTIVE', notes);
}
