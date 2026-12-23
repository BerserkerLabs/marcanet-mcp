import type { TrademarkStatus } from './status.js';

/** Things only the user can do, or should do next. Deadlines come from the LFPPI. */
export function availabilitySteps({ classesChosen, conflicts }: { classesChosen: boolean; conflicts: number }): string[] {
  return [
    ...(classesChosen ? [] : ['Say what will be sold, choose classes with suggest_nice_classes and check again.']),
    ...(conflicts
      ? [
          'Open the documentViewerUrl of the strongest conflicts to see what they protect, whether they are still in force and whether use was declared.',
          'If a strong conflict is confirmed, consider another name or get professional advice before spending on the brand.',
        ]
      : []),
    'If there is a logo, search it too with search_figurative (it is uploaded to IMPI).',
    'Before filing, check the wording of the goods and services with search_nice_indications and have a trademark professional review the case.',
  ];
}

const BY_STATUS: Record<TrademarkStatus, string> = {
  REGISTERED_ACTIVE:
    'Open documentViewerUrl and look for "DECLARACION DE USO" and for cancellation or nullity documents. The owner must declare use within three months after the third anniversary of the grant (LFPPI art. 233).',
  REGISTERED_GRACE_PERIOD:
    'If the user owns this mark, request renewal before the grace period ends (LFPPI art. 237). Otherwise look for a renewal request in documentViewerUrl.',
  EXPIRED: 'Open documentViewerUrl to confirm that no renewal was filed before treating the name as free of this mark.',
  APPLICATION_PENDING:
    'Open documentViewerUrl to see the latest official letter. If the user owns it, IMPI requirements must be answered within two months (LFPPI art. 225).',
  CLOSED_WITHOUT_REGISTRATION: 'Open documentViewerUrl if the reason for the closure matters.',
  UNKNOWN: 'Open documentViewerUrl to find out the real status.',
};

export function statusSteps(marks: Array<{ status: TrademarkStatus; needsManualCheck: boolean }>): string[] {
  if (!marks.length) return ['Check the number, and whether it is an expediente or a registro.'];
  return [
    ...new Set(marks.map((mark) => BY_STATUS[mark.status])),
    ...(marks.some((mark) => mark.needsManualCheck) ? ['Confirm the marks flagged needsManualCheck in their documents.'] : []),
  ];
}
