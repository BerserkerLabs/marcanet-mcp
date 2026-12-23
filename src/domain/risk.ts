import type { TrademarkStatus } from './status.js';

export const RISK_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const SIMILARITIES = ['EXACT', 'HIGH', 'MODERATE'] as const;
export type Similarity = (typeof SIMILARITIES)[number];

export interface Candidate {
  similarity: Similarity;
  status: TrademarkStatus;
  needsManualCheck: boolean;
  inRequestedClass: boolean;
}

const HIGH_PHONETIC_SCORE = 90;
const NOT_LIVE: ReadonlySet<TrademarkStatus> = new Set(['EXPIRED', 'CLOSED_WITHOUT_REGISTRATION']);

/** Uppercase words without accents or punctuation. Ñ is kept: it is a distinct letter in Spanish. */
function words(name: string): string {
  return name
    .toUpperCase()
    .normalize('NFD')
    .replace(/N\u0303/g, 'Ñ')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function compareNames(query: string, name: string, phoneticScore: number | null): Similarity {
  const a = words(query);
  const b = words(name);
  const compactA = a.replaceAll(' ', '');
  if (compactA !== '' && compactA === b.replaceAll(' ', '')) return 'EXACT';
  if ((phoneticScore ?? 0) >= HIGH_PHONETIC_SCORE) return 'HIGH';
  if (a !== '' && ` ${b} `.includes(` ${a} `)) return 'HIGH';
  if (compactA !== '' && compactA.replaceAll('Ñ', 'N') === b.replaceAll(' ', '').replaceAll('Ñ', 'N')) return 'HIGH';
  return 'MODERATE';
}

/** Anything not positively known to be dead counts as live. */
export function isPotentiallyLive(candidate: Pick<Candidate, 'status' | 'needsManualCheck'>): boolean {
  return !NOT_LIVE.has(candidate.status) || candidate.needsManualCheck;
}

export interface RiskAssessment {
  risk: RiskLevel;
  reasons: string[];
  /** Potentially live marks by how much they matter. */
  identical: number;
  verySimilar: number;
  other: number;
}

export function assessRisk(candidates: Candidate[], incomplete: boolean): RiskAssessment {
  const live = candidates.filter(isPotentiallyLive);
  const reasons: string[] = [];
  const blocking = live.filter((c) => c.inRequestedClass && c.similarity !== 'MODERATE' && !NOT_LIVE.has(c.status));
  const exact = blocking.filter((c) => c.similarity === 'EXACT').length;
  const similar = blocking.length - exact;
  const weaker = live.length - blocking.length;

  if (exact) reasons.push(`${exact} identical mark(s) in the requested classes are live or could not be ruled out.`);
  if (similar) reasons.push(`${similar} very similar mark(s) in the requested classes are live or could not be ruled out.`);
  if (weaker) {
    reasons.push(`${weaker} other mark(s) are only partly similar, in related classes, or need a manual status check.`);
  }
  const unknown = live.filter((c) => c.status === 'UNKNOWN').length;
  if (unknown) reasons.push(`${unknown} of these have an unknown status and were treated as live.`);
  if (incomplete) reasons.push('The search was incomplete, so more conflicts may exist.');

  const risk = blocking.length ? 'HIGH' : live.length || incomplete ? 'MEDIUM' : 'LOW';
  if (risk === 'LOW') reasons.push('No obvious obstacle was found in the classes searched.');
  return { risk, reasons, identical: exact, verySimilar: similar, other: weaker };
}
