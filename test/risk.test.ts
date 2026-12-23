import { describe, expect, it } from 'vitest';
import { assessRisk, compareNames, type Candidate } from '../src/domain/risk.js';

const candidate = (over: Partial<Candidate> = {}): Candidate => ({
  similarity: 'EXACT',
  status: 'REGISTERED_ACTIVE',
  needsManualCheck: false,
  inRequestedClass: true,
  ...over,
});
const level = (items: Candidate[], incomplete = false) => assessRisk(items, incomplete).risk;

describe('compareNames', () => {
  it.each([
    ['nexo', 'NEXO', null, 'EXACT'],
    ['loreal', "L'ORÉAL", 80, 'EXACT'],
    ['peña', 'PENA', null, 'HIGH'],
    ['luna azul', 'HOTEL LUNA AZUL', null, 'HIGH'],
    ['bimbo', 'VIMBO', 95, 'HIGH'],
    ['nexo', 'INFONEXO', null, 'MODERATE'],
    ['luna', 'LUMA', 76, 'MODERATE'],
  ])('%s vs %s (%s) is %s', (query, name, score, expected) => {
    expect(compareNames(query, name, score)).toBe(expected);
  });
});

describe('assessRisk', () => {
  it('is LOW only when nothing live was found and coverage was complete', () => {
    expect(level([])).toBe('LOW');
    expect(level([candidate({ status: 'EXPIRED' }), candidate({ status: 'CLOSED_WITHOUT_REGISTRATION' })])).toBe('LOW');
    expect(level([], true)).toBe('MEDIUM');
  });

  it('is HIGH for a live identical or very similar mark', () => {
    for (const status of ['REGISTERED_ACTIVE', 'REGISTERED_GRACE_PERIOD', 'APPLICATION_PENDING', 'UNKNOWN'] as const) {
      expect(level([candidate({ status })])).toBe('HIGH');
    }
    expect(level([candidate({ similarity: 'HIGH' })])).toBe('HIGH');
  });

  it('is MEDIUM for weaker signals', () => {
    expect(level([candidate({ similarity: 'MODERATE' })])).toBe('MEDIUM');
    expect(level([candidate({ inRequestedClass: false })])).toBe('MEDIUM');
    expect(level([candidate({ status: 'EXPIRED', needsManualCheck: true })])).toBe('MEDIUM');
  });
});
