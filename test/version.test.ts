import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { VERSION } from '../src/version.js';

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

it('keeps every copy of the version in sync', () => {
  const { version } = json('../package.json');
  expect(VERSION).toBe(version);
  expect(json('../package-lock.json').version).toBe(version);
  expect(json('../.release-please-manifest.json')['.']).toBe(version);

  const server = json('../server.json');
  expect(server.version).toBe(version);
  expect(server.packages.map((entry: { version: string }) => entry.version)).toEqual([version]);
});

// The MCP Registry only accepts the server if the npm package declares the same name.
it('identifies the npm package in the MCP Registry entry', () => {
  const pkg = json('../package.json');
  const server = json('../server.json');
  expect(server.name).toBe(pkg.mcpName);
  expect(server.packages[0].identifier).toBe(pkg.name);
  expect(server.description.length).toBeLessThanOrEqual(100);
});
