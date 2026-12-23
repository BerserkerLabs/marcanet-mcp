import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { VERSION } from '../src/version.js';

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

it('keeps every copy of the version in sync', () => {
  const { version } = json('../package.json');
  expect(VERSION).toBe(version);
  expect(json('../package-lock.json').version).toBe(version);
  expect(json('../.release-please-manifest.json')['.']).toBe(version);
});
