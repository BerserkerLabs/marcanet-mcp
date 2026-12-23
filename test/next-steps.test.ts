import { describe, expect, it } from 'vitest';
import { availabilitySteps, statusSteps } from '../src/domain/next-steps.js';
import type { TrademarkStatus } from '../src/domain/status.js';
import { TOPICS, usageGuide } from '../src/guidance.js';
import { active, call, fakeApi, pageOf, row, withClient } from './helpers.js';

const steps = (status: TrademarkStatus, needsManualCheck = false) => statusSteps([{ status, needsManualCheck }]).join('\n');

describe('next steps', () => {
  it('sends the user to the case documents when there are conflicts', () => {
    expect(availabilitySteps({ classesChosen: true, conflicts: 2 }).join('\n')).toMatch(/documentViewerUrl/);
    expect(availabilitySteps({ classesChosen: true, conflicts: 0 }).join('\n')).not.toMatch(/documentViewerUrl/);
  });

  it('asks for classes only when none was chosen', () => {
    expect(availabilitySteps({ classesChosen: false, conflicts: 0 })[0]).toMatch(/suggest_nice_classes/);
    expect(availabilitySteps({ classesChosen: true, conflicts: 0 }).join('\n')).not.toMatch(/suggest_nice_classes/);
  });

  it('depends on the status', () => {
    expect(steps('REGISTERED_ACTIVE')).toMatch(/DECLARACION DE USO/);
    expect(steps('REGISTERED_GRACE_PERIOD')).toMatch(/art\. 237/);
    expect(steps('APPLICATION_PENDING')).toMatch(/two months/);
    expect(steps('EXPIRED')).toMatch(/renewal/i);
    expect(statusSteps([])).toEqual(['Check the number, and whether it is an expediente or a registro.']);
  });
});

describe('server output', () => {
  it('links the documents of every mark, in data and text', async () => {
    const api = fakeApi({ searchSimple: async () => pageOf([row(1, 'NEXO', active)]) });
    const url = /^https:\/\/vidoc\.impi\.gob\.mx\/ViDoc\/visormarcas\.do\?.*0000001$/;
    const search = await call(api, 'search_simple', { query: 'nexo' });
    expect(search.data.results[0].documentViewerUrl).toMatch(url);
    const check = await call(api, 'check_trademark_availability', { name: 'nexo', classes: [30] });
    expect(check.data.conflicts[0].documentViewerUrl).toMatch(url);
    expect(check.text).toContain(check.data.conflicts[0].documentViewerUrl);
    expect(check.data.nextSteps.length).toBeGreaterThan(0);
    expect(check.text).toContain('Next steps');
  });

  it('explains itself through a tool, naming only real tools', async () => {
    const { data } = await call(fakeApi(), 'get_usage_guide', {});
    expect(data.topics.map((t: { topic: string }) => t.topic)).toEqual([...TOPICS]);
    expect((await call(fakeApi(), 'get_usage_guide', { topic: 'documents' })).data.topics).toHaveLength(1);
    await withClient(fakeApi(), async (client) => {
      const names = new Set((await client.listTools()).tools.map((tool) => tool.name));
      const text = `${client.getInstructions()}\n${usageGuide().map((t) => t.text).join('\n')}`;
      const mentioned = text.match(/\b(?:check|get|compare|search|list|suggest|export|download)_[a-z_]+/g) ?? [];
      expect(mentioned.filter((name) => !names.has(name))).toEqual([]);
    });
  });
});
