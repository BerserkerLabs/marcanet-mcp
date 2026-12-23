// Live check of every tool against IMPI: spawns the built server over stdio. Run `npm run build` first.
// `npm run smoke -- images` or `-- no-class` runs only that check.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const dir = await mkdtemp(join(tmpdir(), 'marcanet-smoke-'));
const client = new Client({ name: 'smoke', version: '0' });
const used = new Set();
const previewLines = Number(process.env.SMOKE_LINES ?? 5);
const call = async (name, args) => {
  used.add(name);
  const started = Date.now();
  const result = await client.callTool({ name, arguments: args }, { timeout: 180_000 });
  const text = result.content.map((part) => part.text ?? `<${part.type}>`).join('\n');
  const preview = text.split('\n').slice(0, previewLines).map((line) => line.slice(0, 170)).join('\n');
  console.log(`\n# ${name} ${JSON.stringify(args).slice(0, 200)} (${Date.now() - started} ms)\n${preview}`);
  assert.ok(!result.isError, text);
  return { ...result.structuredContent, content: result.content };
};
const field = (name, value, more = {}) => ({ kind: 'field', field: name, value, ...more });

async function images() {
  const logo = await call('get_trademark_logo', { expediente: 22700, type: 1 });
  assert.equal(logo.hasLogo, true);
  assert.equal((await call('get_trademark_logo', { expediente: 71482, type: 1 })).hasLogo, false);
  const imagePath = join(dir, 'logo.png');
  await writeFile(imagePath, Buffer.from(logo.content[1].data, 'base64'));
  const search = { imagePath, classes: [30], pageSize: 5 };
  const first = await call('search_figurative', search);
  assert.equal(first.results[0].name, 'BIMBO');
  const second = await call('search_figurative', { ...search, page: 2 });
  assert.notEqual(second.results[0].expediente, first.results[0].expediente);
}

async function noClass() {
  const report = await call('check_trademark_availability', { name: 'luna azul' });
  assert.equal(report.risk, null);
  assert.equal(report.riskByClass.length, 45);
  assert.equal(report.riskByClass.find((c) => c.class === 43).risk, 'HIGH');
}

async function exported(search, format, signature) {
  const saved = await call('export_search_results', { format, search, outputDir: dir });
  assert.ok(saved.path.startsWith(dir));
  assert.equal((await readFile(saved.path)).subarray(0, signature.length).toString('latin1'), signature);
}

const checks = [
  async () => assert.equal((await call('check_trademark_availability', { name: 'zxqwvkplm', classes: [30] })).risk, 'LOW'),
  noClass,
  async () => {
    const terms = ['servicios de restaurante', 'cafetería', 'qwxzkj'];
    const { suggestions, unmatchedTerms } = await call('suggest_nice_classes', { terms, limit: 3 });
    assert.equal(suggestions[0].class, 43);
    assert.deepEqual(unmatchedTerms, ['qwxzkj']);
    const report = await call('check_trademark_availability', { name: 'luna azul', classes: [suggestions[0].class] });
    assert.equal(report.risk, 'HIGH');
  },
  async () => {
    const compared = await call('compare_trademarks', { marks: [{ registro: 46460, type: 1 }, { expediente: 2088119, type: 1 }] });
    assert.deepEqual(compared.marks.map((mark) => mark.hasLogo), [true, false]);
    assert.ok(compared.content.some((part) => part.type === 'image'));
  },
  async () => {
    const saved = await call('download_mark_file', { expediente: 2088119, type: 1, outputDir: dir });
    assert.equal(saved.fileType, 'wav');
    assert.equal((await readFile(saved.path)).subarray(0, 4).toString(), 'RIFF');
  },
  async () => {
    const status = await call('get_trademark_status', { registro: 46460 });
    assert.equal(status.matches.find((mark) => mark.name === 'BIMBO')?.status, 'REGISTERED_ACTIVE');
    assert.doesNotMatch(JSON.stringify(status), /@|telefono/i);
  },
  async () => assert.ok((await call('search_simple', { query: 'casa', classes: [36], useSynonyms: true, pageSize: 3 })).synonyms.length),
  async () => {
    const owner = { query: 'grupo bimbo', fields: ['NOMBRE_TITULAR'], useNameSimilarity: true, pageSize: 3 };
    assert.ok((await call('search_simple', owner)).total > 0);
  },
  async () => assert.equal((await call('search_phonetic', { query: 'nexo', classes: [9], pageSize: 3 })).results.length, 3),
  images,
  async () => {
    const conditions = [field('NOM_DENOMINACION', 'luna'), field('COD_CLASE', 43)];
    const fields = await call('list_search_fields', {});
    const date = fields.specialized.find((f) => f.dataType === 'DATE' && f.comparisons.includes('between') && /REGISTRO/.test(f.name));
    assert.ok(date, 'a registration date field exists');
    const range = field(date.name, '2020-01-01', { comparison: 'between', valueTo: '2022-12-31' });
    const found = await call('search_specialized', { group: { conditions, groups: [{ conditions: [range] }] }, pageSize: 5 });
    assert.ok(found.results.length > 0);
    assert.ok(found.results.every((mark) => mark.registeredOn >= '2020-01-01' && mark.registeredOn <= '2022-12-31'));
  },
  async () => assert.ok((await call('get_usage_guide', {})).topics.length > 5),
  async () => assert.ok((await call('list_search_fields', { field: 'COD_DELEGACION_FEDERAL' })).options.length > 10),
  async () => assert.ok((await call('get_related_classes', { classes: [25] })).classes[0].related.includes(18)),
  async () => assert.match((await call('get_nice_class', { class: 25 })).title, /vestir/i),
  async () => assert.equal((await call('search_nice_indications', { term: 'camisetas', pageSize: 3 })).matchesByClass[0].class, 25),
  () => exported({ type: 'simple', query: '2138905', fields: ['EXPEDIENTE'] }, 'xlsx', 'PK'),
  () => exported({ type: 'phonetic', query: 'luna azul', threshold: 95, classes: [43] }, 'xlsx', 'PK'),
  () => exported({ type: 'specialized', group: { conditions: [field('EXPEDIENTE', 2138905)] } }, 'pdf', '%PDF-'),
  async () => assert.ok((await call('export_trademark_file', { expediente: 2138905, outputDir: dir })).bytes > 1000),
  async () => assert.ok((await call('get_statistics', { fromYear: 2024, geography: 'states', limit: 3 })).places.length === 3),
  async () => assert.ok((await call('search_geographical_indications', { type: 'DO', scope: 'NACIONAL', query: 'tequila' })).total > 0),
  async () => assert.ok((await call('search_geographical_indications', { type: 'IG', scope: 'INTERNACIONAL', pageSize: 2 })).total > 0),
  async () => assert.ok((await call('get_nice_modifications', { classes: [1], pageSize: 2 })).total > 0),
  async () => assert.ok((await call('get_nice_modifications', { view: 'titles', pageSize: 2 })).total > 0),
];

const only = { images, 'no-class': noClass }[process.argv[2]];
const selected = only ? [only] : checks;

try {
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))] }),
  );
  const { tools } = await client.listTools();
  const outcomes = await Promise.allSettled(selected.map((check) => check()));
  const failures = outcomes.filter((outcome) => outcome.status === 'rejected');
  for (const { reason } of failures) console.error('\nFAILED:', reason.message);
  const missed = tools.map((tool) => tool.name).filter((name) => !used.has(name));
  if (!only) assert.deepEqual(missed, [], 'every tool is exercised');
  const { messages } = await client.getPrompt({ name: 'full_trademark_check', arguments: { name: 'Luna Azul' } });
  assert.match(messages[0].content.text, /suggest_nice_classes/);
  assert.match(client.getInstructions(), /suggest_nice_classes/);
  assert.equal(failures.length, 0, `${failures.length} check(s) failed`);
  console.log(`\nSmoke test passed: ${selected.length} check(s), ${used.size} of ${tools.length} tools.`);
} finally {
  await client.close();
  await rm(dir, { recursive: true });
}
