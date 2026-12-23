import { describe, expect, it } from 'vitest';
import { addMonths, deriveStatus, mexicoCityToday, type StatusInput } from '../src/domain/status.js';

const TODAY = '2026-12-23';
const derive = (input: Partial<StatusInput>, today = TODAY) =>
  deriveStatus({ registration: null, registeredOn: null, expiresOn: null, filedOn: null, rawStatus: null, ...input }, today);

describe('deriveStatus', () => {
  it('treats a registered, unexpired mark as active even when IMPI says "En trámite"', () => {
    const result = derive({ registration: 46460, registeredOn: '1944-01-15', expiresOn: '2033-09-22', rawStatus: 'En trámite' });
    expect(result.status).toBe('REGISTERED_ACTIVE');
    expect(result.rawStatus).toBe('En trámite');
    expect(result.notes.join(' ')).toMatch(/En trámite/);
  });

  it('does not trust "Concedido" once the registration has expired', () => {
    const result = derive({ registration: 686053, expiresOn: '2020-09-29', rawStatus: 'Concedido' });
    expect(result.status).toBe('EXPIRED');
    expect(result.needsManualCheck).toBe(false);
  });

  it('flags an expired mark that still has an open procedure', () => {
    const result = derive({ registration: 379190, expiresOn: '2013-11-08', rawStatus: 'En trámite' });
    expect(result.status).toBe('EXPIRED');
    expect(result.needsManualCheck).toBe(true);
  });

  it.each([
    ['2026-12-23', 'REGISTERED_ACTIVE'],
    ['2026-12-22', 'REGISTERED_GRACE_PERIOD'],
    ['2026-06-23', 'REGISTERED_GRACE_PERIOD'],
    ['2026-06-22', 'EXPIRED'],
  ])('expiry %s gives %s', (expiresOn, status) => {
    expect(derive({ registration: 1, expiresOn, rawStatus: 'Concedido' }).status).toBe(status);
  });

  it('classifies files without a registration', () => {
    expect(derive({ rawStatus: 'En trámite', filedOn: '2026-01-10' }).status).toBe('APPLICATION_PENDING');
    expect(derive({ rawStatus: 'Terminado' }).status).toBe('CLOSED_WITHOUT_REGISTRATION');
    expect(derive({ registration: -1, rawStatus: 'Terminado' }).status).toBe('CLOSED_WITHOUT_REGISTRATION');
  });

  it('notes stale pending applications only', () => {
    expect(derive({ rawStatus: 'En trámite', filedOn: '2006-01-20' }).notes.join(' ')).toMatch(/2006-01-20/);
    expect(derive({ rawStatus: 'En trámite', filedOn: '2026-01-10' }).notes).toEqual([]);
  });

  it('returns UNKNOWN for missing or contradictory data', () => {
    expect(derive({}).status).toBe('UNKNOWN');
    expect(derive({ rawStatus: 'Concedido' }).status).toBe('UNKNOWN');
    expect(derive({ registration: 5, rawStatus: 'Concedido' }).status).toBe('UNKNOWN');
    expect(derive({ registration: 5, expiresOn: '2030-01-01', rawStatus: 'Terminado' }).status).toBe('UNKNOWN');
  });

  it.each([
    ['2023-09-22', true],
    ['2023-09-23', false],
    ['2018-08-10', true],
    ['2018-08-09', false],
  ])('registration granted %s mentions declaration of use: %s', (registeredOn, expected) => {
    const notes = derive({ registration: 1, registeredOn, expiresOn: '2030-01-01', rawStatus: 'Concedido' }).notes;
    expect(notes.some((note) => note.includes('art. 233'))).toBe(expected);
  });
});

describe('dates', () => {
  it('clamps to the end of shorter months', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29');
    expect(addMonths('2026-12-23', 6)).toBe('2027-06-23');
  });

  it('uses the Mexico City calendar day', () => {
    expect(mexicoCityToday(new Date('2026-12-24T03:00:00Z'))).toBe('2026-12-23');
  });
});
