import type { TrademarkStatus } from './status.js';

/** What a model must know about one result to describe it honestly. */
export const LIMITATIONS = {
  notLegalAdvice: 'This is a preliminary search of public data, not legal advice. Only IMPI decides whether a mark is registrable.',
  lowRisk: 'LOW means no obvious obstacle was found. It does not mean the name is available.',
  nameOnly: 'Only names were compared. Logos, famous marks in other classes and descriptiveness were not assessed.',
  notVisible:
    'This server cannot read declarations of use, cancellation or nullity proceedings, so a mark shown as registered may no longer be enforceable. Its documentViewerUrl lists the documents in the file.',
  noClass:
    'No Nice class was chosen, so there is no overall verdict. The risk depends on the classes of the actual goods or services.',
  incomplete: 'The search did not cover every match, so more conflicts may exist.',
  repeatedNumber: 'Numbers are not unique across application types. Confirm which of these records is meant.',
  rawStatus: 'The label in rawStatus contradicts the registration data and is often outdated. Use the derived status.',
  statusDerived: 'The status is derived from registration data and dates. Confirm it in the case file before relying on it.',
} as const;

export const uncheckedLimitation = (count: number) =>
  `${count} candidate(s) had no status check and count as live, so the risk may be overstated.`;

interface MarkFacts {
  status: TrademarkStatus;
  rawStatus: string | null;
}

const isRegistered = ({ status }: MarkFacts) => status === 'REGISTERED_ACTIVE' || status === 'REGISTERED_GRACE_PERIOD';

function rawStatusMisleads(mark: MarkFacts): boolean {
  const raw = mark.rawStatus ?? '';
  return (isRegistered(mark) && /tr[aá]mite/i.test(raw)) || (mark.status === 'EXPIRED' && /concedido/i.test(raw));
}

export function availabilityLimitations(report: {
  classesChosen: boolean;
  hasLowRisk: boolean;
  truncated: boolean;
  unchecked: number;
  conflicts: MarkFacts[];
}): string[] {
  return [
    LIMITATIONS.notLegalAdvice,
    ...(report.classesChosen ? [] : [LIMITATIONS.noClass]),
    ...(report.hasLowRisk ? [LIMITATIONS.lowRisk] : []),
    LIMITATIONS.nameOnly,
    ...(report.truncated ? [LIMITATIONS.incomplete] : []),
    ...(report.unchecked ? [uncheckedLimitation(report.unchecked)] : []),
    ...(report.conflicts.some(isRegistered) ? [LIMITATIONS.notVisible] : []),
  ];
}

export function statusLimitations(marks: MarkFacts[], sameNumber: boolean): string[] {
  if (!marks.length) return [];
  return [
    LIMITATIONS.statusDerived,
    ...(marks.some(isRegistered) ? [LIMITATIONS.notVisible] : []),
    ...(marks.some(rawStatusMisleads) ? [LIMITATIONS.rawStatus] : []),
    ...(sameNumber && marks.length > 1 ? [LIMITATIONS.repeatedNumber] : []),
  ];
}
