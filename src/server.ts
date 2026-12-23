import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { CatalogService, NICE_PERIOD_END, NICE_PERIOD_START } from './catalog.js';
import { RISK_LEVELS, SIMILARITIES } from './domain/risk.js';
import { MAX_CONDITIONS } from './domain/specialized.js';
import { TRADEMARK_STATUSES } from './domain/status.js';
import { saveDownload, saveMarkFile } from './files.js';
import { fullCheckPrompt, INSTRUCTIONS, TOPICS, usageGuide } from './guidance.js';
import { ImpiClient, MAX_PAGE_SIZE, type ImpiApi } from './impi/client.js';
import { NAME_FIELD, OPERATORS, type Comparison } from './impi/requests.js';
import { MAX_EXPORT_RESULTS, SearchService, type SearchResult } from './search.js';
import { DEFAULT_PHONETIC_THRESHOLD, MAX_COMPARED, TrademarkService, type ClassRisk, type Logo } from './service.js';
import type { Trademark } from './trademark.js';
import { VERSION } from './version.js';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
/** Sends a local image to IMPI, so clients should not treat it as a plain read. */
const UPLOAD = { ...READ, readOnlyHint: false };
const DOWNLOAD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const UPLOAD_NOTICE = 'The image is uploaded to IMPI (marcanet2.impi.gob.mx).';
const EXPORT_NOTICE =
  'Saves a file produced by IMPI, unchanged; it may contain contact data of owners and representatives. ' +
  'Existing files are never overwritten.';

// Inputs
const niceClass = z.number().int().min(1).max(45);
const classes = z.array(niceClass).max(45).default([]).describe('Nice classes; empty searches all');
const page = z.number().int().min(1).default(1);
const pageSize = z.number().int().min(1).max(MAX_PAGE_SIZE).default(20);
const queryText = z.string().trim().min(2).max(200);
const imagePath = z.string().min(1).describe('Absolute path of a local PNG, JPEG, WebP or AVIF image, up to 3 MB');
const outputDir = z
  .string()
  .min(1)
  .optional()
  .describe('Absolute folder path. Default: MARCANET_DOWNLOAD_DIR, else ~/Downloads/marcanet');
const caseInput = {
  expediente: z.number().int().positive().describe('Case file number (expediente)'),
  type: z.number().int().positive().optional().describe('IMPI application type id, when the number is ambiguous'),
  year: z.number().int().positive().optional().describe('IMPI series identifier, when the number is ambiguous'),
};

const markNumber = z
  .object({
    expediente: z.number().int().positive().optional().describe('Case file number'),
    registro: z.number().int().positive().optional().describe('Registration number'),
    type: caseInput.type,
    year: caseInput.year,
  })
  .refine((input) => (input.expediente === undefined) !== (input.registro === undefined), {
    message: 'Provide exactly one of expediente or registro.',
  });

const simpleInput = {
  query: queryText,
  fields: z
    .array(z.string())
    .min(1)
    .max(20)
    .default([NAME_FIELD])
    .describe('Field names from list_search_fields; any may match. NOMBRE_TITULAR searches by owner'),
  classes,
  useSynonyms: z.boolean().default(false).describe(`Also match synonyms of the name; needs ${NAME_FIELD}`),
  useNameSimilarity: z.boolean().default(false).describe('Also match similar person names; needs a NOMBRE_* field'),
};
const phoneticInput = {
  query: queryText,
  threshold: z.number().int().min(50).max(100).default(DEFAULT_PHONETIC_THRESHOLD).describe('Minimum similarity score'),
  classes,
};
const figurativeInput = { imagePath, classes };

const condition = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('field'),
    field: z.string().describe('Specialized field name from list_search_fields'),
    comparison: z.enum(Object.keys(OPERATORS) as [Comparison, ...Comparison[]]).default('='),
    value: z.union([z.string(), z.number()]).describe('Dates as YYYY-MM-DD; dropdown fields take the option value'),
    valueTo: z.union([z.string(), z.number()]).optional().describe('Upper bound, only for "between"'),
  }),
  z.strictObject({
    kind: z.literal('phonetic'),
    name: queryText,
    threshold: z.number().int().min(0).max(100).default(DEFAULT_PHONETIC_THRESHOLD),
    classes,
  }),
  z.strictObject({ kind: z.literal('figurative'), imagePath, classes }),
]);
const groupBase = {
  operator: z.enum(['AND', 'OR']).default('AND'),
  conditions: z.array(condition).max(MAX_CONDITIONS).default([]),
};
// Three explicit levels bound the depth and keep the advertised schema free of recursive references.
const innerGroup = z.strictObject(groupBase);
const middleGroup = z.strictObject({ ...groupBase, groups: z.array(innerGroup).max(10).default([]) });
const group = z.strictObject({ ...groupBase, groups: z.array(middleGroup).max(10).default([]) });

// Outputs
const day = z.string().nullable().describe('YYYY-MM-DD');
const warnings = z.array(z.string());
const nullableText = z.string().nullable();
const paged = { total: z.number(), page: z.number(), pageSize: z.number(), hasNextPage: z.boolean() };
const trademark = z.object({
  type: z.number().describe('IMPI application type id'),
  year: z.number().nullable().describe('IMPI series identifier (e.g. 1985); this is not the filing year'),
  expediente: z.number().describe('Case file number'),
  registration: z.number().nullable(),
  name: nullableText,
  applicationType: nullableText,
  markType: nullableText,
  classes: z.array(z.number()).describe('Above 45 are pre-Nice national classes'),
  filedOn: day.describe('Filing date when caseFile is loaded; otherwise the date IMPI received the application, which can be days later'),
  registeredOn: day,
  expiresOn: day,
  owners: z.array(z.string()),
  status: z.enum(TRADEMARK_STATUSES).describe('Derived from registration number, expiry date and raw status'),
  rawStatus: nullableText.describe("IMPI's own label; misleading on its own"),
  needsManualCheck: z.boolean(),
  notes: z.array(z.string()),
  documentViewerUrl: nullableText.describe(
    "IMPI page listing every document in the file (application, official letters, declarations of use) with PDF downloads. Give it to the user to open in a browser",
  ),
});
const limitations = z.array(z.string()).describe("Relay the relevant ones briefly, in the user's language");
const nextSteps = z.array(z.string()).describe('What the user should do next; offer the ones that fit');
const markRecord = trademark.extend({
  caseFile: z
    .object({
      internationalRegistration: nullableText,
      origin: nullableText,
      description: nullableText,
      firstUsedOn: day,
      publishedOn: day,
      oppositionOn: day,
      translation: nullableText,
      transliteration: nullableText,
      disclaimers: nullableText.describe('Elements without protection'),
      owners: z.array(z.string()),
      previousOwners: z.array(z.string()),
      licensees: z.array(z.string()),
      representatives: z.array(z.string()),
      authorizedUsers: z.array(z.string()),
      priorities: z.array(z.object({ number: nullableText, country: nullableText, date: day })),
      agreements: z.array(
        z.object({
          number: nullableText,
          recordedOn: day,
          expiresOn: day,
          relatedMarks: z.array(
            z.object({ expediente: nullableText, type: nullableText, year: nullableText, registration: nullableText, name: nullableText }),
          ),
        }),
      ),
      notices: z.array(z.object({ type: nullableText, description: nullableText })),
      attachedFile: nullableText.describe('Format of an attached sound or other file; get it with download_mark_file'),
      viennaCodes: z.array(z.object({ code: z.string(), description: nullableText })),
      goodsAndServices: z.array(z.object({ class: z.number(), classSystem: nullableText, description: nullableText })),
    })
    .nullable(),
});
const searchOutput = z.object({
  asOf: z.string(),
  ...paged,
  results: z.array(
    trademark.extend({
      phoneticScore: z.number().nullable().describe('0 to 100'),
      figurativeScore: z.number().nullable().describe('0 to 100'),
      matchedBySynonym: z.boolean(),
      similarPersonName: nullableText,
    }),
  ),
  synonyms: z.array(z.object({ word: z.string(), alternatives: z.array(z.string()) })),
  warnings,
});
const countsOutput = z.object({
  total: z.number(),
  trademarks: z.number(),
  slogans: z.number(),
  tradeNames: z.number(),
});
const savedOutput = { path: z.string(), bytes: z.number() };

export function createServer(api: ImpiApi = new ImpiClient(), today?: () => string): McpServer {
  const trademarks = new TrademarkService(api, today);
  const searches = new SearchService(api, today);
  const catalog = new CatalogService(api);
  const server = new McpServer({ name: 'marcanet', version: VERSION }, { instructions: INSTRUCTIONS });

  server.registerPrompt(
    'full_trademark_check',
    {
      title: 'Full trademark check (Mexico)',
      description: 'Choose the classes, check conflicts and review the strongest ones for a proposed name.',
      argsSchema: z.object({
        name: z.string().trim().min(2).max(200).describe('Proposed trademark'),
        product: z.string().trim().max(2000).optional().describe('What it will be used for'),
      }),
    },
    ({ name, product }) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: fullCheckPrompt(name, product) } }],
    }),
  );

  server.registerTool(
    'get_usage_guide',
    {
      title: 'How to use this server',
      description:
        'Explain how this server works: the steps for each task, where to get case documents, what the user must do personally, and the limits. ' +
        'Read it first if you have not seen the server instructions.',
      inputSchema: z.object({ topic: z.enum(TOPICS).optional().describe('Omit for everything') }),
      outputSchema: z.object({ topics: z.array(z.object({ topic: z.enum(TOPICS), text: z.string() })) }),
      annotations: { ...READ, openWorldHint: false },
    },
    async ({ topic }) => {
      const topics = usageGuide(topic);
      return reply({ topics }, topics.map((entry) => `## ${entry.topic}\n${entry.text}`));
    },
  );

  server.registerTool(
    'check_trademark_availability',
    {
      title: 'Check trademark availability (Mexico)',
      description:
        'Screen a proposed name against Mexican trademarks (IMPI) by sound and text, and return the conflict risk per Nice class. ' +
        'If the user gave no class, get candidates from suggest_nice_classes first and say which ones you assumed. ' +
        'Without classes all 45 are searched and there is no overall risk. LOW never means the name is available.',
      inputSchema: z.object({
        name: queryText.describe('Proposed trademark'),
        classes: z
          .array(niceClass)
          .max(45)
          .default([])
          .describe('Nice classes for the goods or services; leave out only when the product is unknown'),
        includeRelatedClasses: z.boolean().default(false).describe('Also search the classes IMPI considers related; needs classes'),
      }),
      outputSchema: z.object({
        name: z.string(),
        asOf: z.string(),
        requestedClasses: z.array(z.number()),
        relatedClasses: z.array(z.number()).nullable(),
        searchedClasses: z.array(z.number()).describe('Empty means all'),
        risk: z.enum(RISK_LEVELS).nullable().describe('null when no class was chosen'),
        reasons: z.array(z.string()),
        riskByClass: z
          .array(
            z.object({
              class: z.number(),
              risk: z.enum(RISK_LEVELS),
              identical: z.number(),
              verySimilar: z.number(),
              other: z.number(),
            }),
          )
          .describe('Counts are potentially live marks'),
        conflicts: z.array(
          trademark.extend({
            similarity: z.enum(SIMILARITIES),
            phoneticScore: z.number().nullable(),
            inRequestedClass: z.boolean().nullable(),
            statusChecked: z.boolean(),
          }),
        ),
        counts: z.object({
          candidates: z.number(),
          statusChecked: z.number(),
          potentiallyLive: z.number(),
          conflictsReturned: z.number(),
        }),
        complete: z.boolean(),
        warnings,
        limitations,
        nextSteps,
      }),
      annotations: READ,
    },
    async ({ name, classes, includeRelatedClasses }) => {
      const report = await trademarks.checkAvailability(name, classes, includeRelatedClasses);
      const { counts } = report;
      return reply(report, [
        report.risk
          ? `Conflict risk for "${report.name}" in class(es) ${report.searchedClasses.join(', ')}: ${report.risk} (as of ${report.asOf})`
          : `Conflict risk for "${report.name}" per class (as of ${report.asOf}). No class was chosen, so there is no overall risk.`,
        ...(report.risk ? report.reasons.map((reason) => `- ${reason}`) : []),
        ...(report.riskByClass.length > 1 ? classRiskLines(report.riskByClass) : []),
        `Candidates: ${counts.candidates}; status checked: ${counts.statusChecked}; potentially live: ${counts.potentiallyLive}.`,
        ...report.conflicts.slice(0, 10).flatMap((mark) => [`* [${mark.similarity}] ${describe(mark)}`, ...documentLines(mark)]),
        ...(report.relatedClasses?.length && !includeRelatedClasses
          ? [`Related classes not searched: ${report.relatedClasses.join(', ')}.`]
          : []),
        ...warningLines(report.warnings),
        ...limitationLines(report.limitations),
        ...stepLines(report.nextSteps),
      ]);
    },
  );

  server.registerTool(
    'get_trademark_status',
    {
      title: 'Get trademark status (Mexico)',
      description:
        'Look up a Mexican trademark by case file number (expediente) or registration number (registro). ' +
        'Provide exactly one. Includes the link to its documents. Numbers are not unique across application types, so several matches may be returned.',
      inputSchema: markNumber,
      outputSchema: z.object({
        asOf: z.string(),
        total: z.number(),
        matches: z.array(markRecord),
        warnings,
        limitations,
        nextSteps,
      }),
      annotations: READ,
    },
    async (query) => {
      const found = await trademarks.getStatus(query);
      return reply(found, [
        found.total ? `${found.total} match(es) as of ${found.asOf}:` : 'No record matches that number.',
        ...found.matches.flatMap((mark) => [
          `* ${describe(mark)}`,
          ...mark.notes.map((note) => `  - ${note}`),
          ...documentLines(mark),
        ]),
        ...warningLines(found.warnings),
        ...limitationLines(found.limitations),
        ...stepLines(found.nextSteps),
      ]);
    },
  );

  server.registerTool(
    'compare_trademarks',
    {
      title: 'Compare trademarks side by side (Mexico)',
      description:
        `Load 2 to ${MAX_COMPARED} IMPI records with status, case file and logos, and list the classes, Vienna codes and owners that at least two of them share.`,
      inputSchema: z.object({ marks: z.array(markNumber).min(2).max(MAX_COMPARED) }),
      outputSchema: z.object({
        asOf: z.string(),
        marks: z.array(markRecord.extend({ hasLogo: z.boolean().nullable().describe('null when it could not be loaded') })),
        sharedClasses: z.array(z.number()),
        sharedViennaCodes: z.array(z.string()),
        sharedOwners: z.array(z.string()),
        warnings,
        limitations,
        nextSteps,
      }),
      annotations: READ,
    },
    async ({ marks }) => {
      const { comparison, logos } = await trademarks.compare(marks);
      const list = (values: Array<string | number>) => values.join(', ') || 'none';
      const { content, structuredContent } = reply(comparison, [
        ...comparison.marks.flatMap((mark, i) => [`${i + 1}. ${describe(mark)}`, ...documentLines(mark)]),
        `Shared classes: ${list(comparison.sharedClasses)}`,
        `Shared Vienna codes: ${list(comparison.sharedViennaCodes)}`,
        `Shared owners: ${list(comparison.sharedOwners)}`,
        ...warningLines(comparison.warnings),
        ...limitationLines(comparison.limitations),
        ...stepLines(comparison.nextSteps),
      ]);
      const images = logos.flatMap((logo, i) =>
        logo ? [{ type: 'text' as const, text: `Logo of mark ${i + 1}:` }, imageContent(logo)] : [],
      );
      return { content: [...content, ...images], structuredContent };
    },
  );

  server.registerTool(
    'search_simple',
    {
      title: 'Simple trademark search (Mexico)',
      description:
        'Search IMPI records for text in the chosen fields: trademark name by default, or owner, representative, goods, Vienna code and others.',
      inputSchema: z.object({ ...simpleInput, page, pageSize }),
      outputSchema: searchOutput,
      annotations: READ,
    },
    async ({ page, pageSize, ...query }) => searchReply(await searches.simple(query, { page, pageSize })),
  );

  server.registerTool(
    'search_phonetic',
    {
      title: 'Phonetic trademark search (Mexico)',
      description: 'Find IMPI trademarks whose names sound similar, best match first.',
      inputSchema: z.object({ ...phoneticInput, page, pageSize }),
      outputSchema: searchOutput,
      annotations: READ,
    },
    async ({ page, pageSize, ...query }) => searchReply(await searches.phonetic(query, { page, pageSize })),
  );

  server.registerTool(
    'search_figurative',
    {
      title: 'Logo similarity search (Mexico)',
      description:
        `Find IMPI trademarks with logos similar to a local image, best match first. ${UPLOAD_NOTICE} ` +
        'IMPI returns weak matches too, so check figurativeScore. To combine an image with Vienna codes or other fields, use search_specialized.',
      inputSchema: z.object({
        ...figurativeInput,
        minScore: z.number().min(0).max(100).default(0).describe('Leave out results below this score'),
        page,
        pageSize,
      }),
      outputSchema: searchOutput,
      annotations: UPLOAD,
    },
    async ({ page, pageSize, minScore, ...query }) =>
      searchReply(await searches.figurative(query, { page, pageSize }, minScore)),
  );

  server.registerTool(
    'search_specialized',
    {
      title: 'Specialized trademark search (Mexico)',
      description:
        'Combine conditions in nested AND/OR groups (three levels). Field conditions use the names and comparisons from list_search_fields. ' +
        `At most one phonetic and one figurative condition. ${UPLOAD_NOTICE} IMPI may take up to 30 seconds.`,
      inputSchema: z.object({ group, page, pageSize }),
      outputSchema: searchOutput,
      annotations: UPLOAD,
    },
    async ({ group, page, pageSize }) => searchReply(await searches.specialized(group, { page, pageSize })),
  );

  server.registerTool(
    'list_search_fields',
    {
      title: 'List search fields',
      description:
        'List the fields for search_simple and search_specialized. Pass a specialized field that has options to get its accepted values.',
      inputSchema: z.object({ field: z.string().optional() }),
      outputSchema: z.object({
        simple: z.array(z.object({ name: z.string(), label: z.string(), section: z.string() })),
        specialized: z.array(
          z.object({
            name: z.string(),
            label: z.string(),
            section: z.string(),
            dataType: nullableText,
            comparisons: z.array(z.string()),
            hasOptions: z.boolean(),
          }),
        ),
        options: z.array(z.object({ label: z.string(), value: z.string() })),
      }),
      annotations: READ,
    },
    async ({ field }) => {
      const fields = await searches.listFields(field);
      return reply(
        fields,
        field
          ? [`Options of ${field}:`, ...fields.options.map((o) => `${o.value}: ${o.label}`)]
          : [
              'search_simple fields:',
              ...fields.simple.map((f) => `${f.name}: ${f.label}`),
              'search_specialized fields:',
              ...fields.specialized.map(
                (f) => `${f.name}: ${f.label} (${f.section}) [${f.comparisons.join(' ')}]${f.hasOptions ? ' has options' : ''}`,
              ),
            ],
      );
    },
  );

  server.registerTool(
    'get_related_classes',
    {
      title: 'Get related Nice classes',
      description: 'List the Nice classes IMPI considers related to each given class.',
      inputSchema: z.object({ classes: z.array(niceClass).min(1).max(45) }),
      outputSchema: z.object({ classes: z.array(z.object({ class: z.number(), related: z.array(z.number()) })) }),
      annotations: READ,
    },
    async ({ classes }) => {
      const related = await catalog.relatedClasses(classes);
      return reply({ classes: related }, related.map((c) => `Class ${c.class}: ${c.related.join(', ') || 'none'}`));
    },
  );

  server.registerTool(
    'get_nice_class',
    {
      title: 'Describe a Nice class',
      description: 'Get the title, explanatory note, inclusions and exclusions of a Nice class, in Spanish.',
      inputSchema: z.object({ class: niceClass }),
      outputSchema: z.object({
        class: z.number(),
        title: nullableText,
        explanatoryNote: nullableText,
        includes: z.array(z.string()),
        excludes: z.array(z.string()),
      }),
      annotations: READ,
    },
    async (input) => {
      const found = await catalog.niceClass(input.class);
      return reply(found, [
        `Class ${found.class}: ${found.title ?? ''}`,
        found.explanatoryNote ?? '',
        `Includes: ${found.includes.join('; ') || 'not specified'}`,
        `Excludes: ${found.excludes.join('; ') || 'not specified'}`,
      ]);
    },
  );

  server.registerTool(
    'suggest_nice_classes',
    {
      title: 'Suggest Nice classes for a product',
      description:
        "Rank the Nice classes for a product from IMPI's 2026 list of accepted goods and services. " +
        'Derive the terms from the conversation, project or product description and translate them to short Spanish phrases: ' +
        '"software descargable", "software como servicio", "servicios de restaurante". One idea per term; plurals and word order do not matter. ' +
        'This is a text lookup, so judge from the examples whether a class fits and retry unmatched terms with a synonym.',
      inputSchema: z.object({
        terms: z.array(queryText).min(1).max(15).describe('Goods or services in Spanish'),
        limit: z.number().int().min(1).max(45).default(6).describe('Classes to return'),
      }),
      outputSchema: z.object({
        suggestions: z.array(
          z.object({
            class: z.number(),
            title: nullableText,
            matches: z.array(
              z.object({
                term: z.string(),
                count: z.number().describe('Accepted indications in this class containing every word of the term'),
                exact: z.boolean().describe('One indication has exactly these words'),
                examples: z.array(z.string()),
              }),
            ),
            relatedClasses: z.array(z.number()).nullable().describe('Only looked up for the first three'),
          }),
        ),
        otherClasses: z.array(z.number()).describe('Lower-ranked classes that also matched'),
        unmatchedTerms: z.array(z.string()),
        warnings,
      }),
      annotations: READ,
    },
    async ({ terms, limit }) => {
      const found = await catalog.suggestClasses(terms, limit);
      return reply(found, [
        found.suggestions.length ? 'Candidate classes, best match first:' : 'No accepted indication matches these terms.',
        ...found.suggestions.flatMap((s) => [
          `* Class ${s.class}: ${s.title ?? ''}`,
          ...s.matches.map((m) => `  - "${m.term}": ${m.count} indication(s)${m.exact ? ', exact' : ''}, e.g. ${m.examples.join('; ')}`),
          ...(s.relatedClasses?.length ? [`  - related classes: ${s.relatedClasses.join(', ')}`] : []),
        ]),
        ...(found.otherClasses.length ? [`Also matched: ${found.otherClasses.join(', ')}`] : []),
        ...(found.unmatchedTerms.length ? [`No match for: ${found.unmatchedTerms.join('; ')}. Try a synonym or fewer words.`] : []),
        ...warningLines(found.warnings),
      ]);
    },
  );

  server.registerTool(
    'search_nice_indications',
    {
      title: 'Search accepted goods and services',
      description:
        "Page through IMPI's 2026 list of accepted goods and services by a Spanish term, for example to word an application. " +
        'To choose classes for a product, use suggest_nice_classes.',
      inputSchema: z.object({ term: queryText.describe('In Spanish, e.g. "camisetas"'), classes, page, pageSize }),
      outputSchema: z.object({
        ...paged,
        results: z.array(
          z.object({
            class: z.number(),
            indication: z.string(),
            baseNumber: nullableText,
            sources: z.array(z.string()),
          }),
        ),
        matchesByClass: z.array(z.object({ class: z.number(), count: z.number() })),
      }),
      annotations: READ,
    },
    async ({ term, classes, page, pageSize }) => {
      const found = await catalog.searchIndications(term, classes, page, pageSize);
      return reply(found, [
        `${found.total} accepted indication(s). By class: ${found.matchesByClass.map((c) => `${c.class} (${c.count})`).join(', ') || 'none'}`,
        ...found.results.map((r) => `* Class ${r.class}: ${r.indication}`),
      ]);
    },
  );

  server.registerTool(
    'export_search_results',
    {
      title: 'Export search results',
      description:
        `Run a search and save all its results as an Excel or PDF file, up to ${MAX_EXPORT_RESULTS} results. ${EXPORT_NOTICE} ` +
        'Figurative searches upload the image to IMPI. PDFs may take a few minutes.',
      inputSchema: z.object({
        format: z.enum(['xlsx', 'pdf']),
        search: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('simple'), ...simpleInput }),
          z.strictObject({ type: z.literal('phonetic'), ...phoneticInput }),
          z.strictObject({ type: z.literal('figurative'), ...figurativeInput }),
          z.strictObject({ type: z.literal('specialized'), group }),
        ]),
        outputDir,
      }),
      outputSchema: z.object({ ...savedOutput, results: z.number(), warnings }),
      annotations: DOWNLOAD,
    },
    async ({ format, search, outputDir }) => {
      const saved = await searches.export(search, format, outputDir);
      return reply(saved, [
        `Saved ${saved.results} result(s) to ${saved.path} (${saved.bytes} bytes).`,
        ...warningLines(saved.warnings),
      ]);
    },
  );

  server.registerTool(
    'export_trademark_file',
    {
      title: 'Export a trademark case file',
      description: `Save the PDF of one case file. ${EXPORT_NOTICE}`,
      inputSchema: z.object({ ...caseInput, outputDir }),
      outputSchema: z.object({ ...savedOutput, name: nullableText }),
      annotations: DOWNLOAD,
    },
    async ({ outputDir, ...query }) => {
      const mark = await trademarks.resolveCase(query);
      const file = await api.exportCaseFile(mark);
      const saved = await saveDownload(file, 'pdf', `expediente-${mark.type}-${mark.year}-${mark.expediente}`, outputDir);
      return reply({ ...saved, name: mark.name }, [
        `Saved the case file of ${mark.name ?? mark.expediente} to ${saved.path} (${saved.bytes} bytes).`,
      ]);
    },
  );

  server.registerTool(
    'get_trademark_logo',
    {
      title: 'Get a trademark logo',
      description: 'Show the logo in an IMPI case file.',
      inputSchema: z.object(caseInput),
      outputSchema: z.object({ expediente: z.number(), name: nullableText, hasLogo: z.boolean() }),
      annotations: READ,
    },
    async (query) => {
      const mark = await trademarks.resolveCase(query);
      const logo = await trademarks.getLogo(mark);
      const label = mark.name ?? mark.expediente;
      const { content, structuredContent } = reply(
        { expediente: mark.expediente, name: mark.name, hasLogo: logo !== null },
        [logo ? `Logo of ${label}.` : `${label} has no logo on file.`],
      );
      return { content: [...content, ...(logo ? [imageContent(logo)] : [])], structuredContent };
    },
  );

  server.registerTool(
    'download_mark_file',
    {
      title: 'Download the file attached to a mark',
      description:
        'Save the sound or other file attached to a non-traditional mark (sound marks are TIPO_MARCA 32 in search_specialized). ' +
        'Most marks have none; use get_trademark_logo for logos. Existing files are never overwritten.',
      inputSchema: z.object({ ...caseInput, outputDir }),
      outputSchema: z.object({
        expediente: z.number(),
        name: nullableText,
        hasFile: z.boolean(),
        path: nullableText,
        bytes: z.number().nullable(),
        fileType: nullableText.describe('Detected from the content'),
      }),
      annotations: DOWNLOAD,
    },
    async ({ outputDir, ...query }) => {
      const mark = await trademarks.resolveCase(query);
      const { expediente, name } = mark;
      const label = name ?? expediente;
      const file = await trademarks.getMarkFile(mark);
      if (!file) {
        return reply({ expediente, name, hasFile: false, path: null, bytes: null, fileType: null }, [`${label} has no attached file.`]);
      }
      const saved = await saveMarkFile(file, `archivo-marca-${mark.type}-${mark.year}-${expediente}`, outputDir);
      return reply({ expediente, name, hasFile: true, ...saved }, [
        `Saved the ${saved.fileType} file of ${label} to ${saved.path} (${saved.bytes} bytes).`,
      ]);
    },
  );

  server.registerTool(
    'get_statistics',
    {
      title: 'Get IMPI trademark statistics',
      description:
        'Get collection totals, active registrations, and yearly applications and grants since 1993. Optionally rank states or countries over the chosen years.',
      inputSchema: z.object({
        fromYear: z.number().int().min(1993).max(2100).default(2020),
        toYear: z.number().int().min(1993).max(2100).default(2100),
        geography: z.enum(['none', 'states', 'countries']).default('none'),
        rankBy: z.enum(['applications', 'grants']).default('applications'),
        limit: z.number().int().min(1).max(200).default(10).describe('States or countries to return'),
      }),
      outputSchema: z.object({
        cutoff: z.string(),
        collection: z.array(z.object({ name: z.string(), total: z.number() })),
        activeRegistrations: countsOutput,
        period: z
          .object({
            applications: countsOutput,
            grants: countsOutput,
            grantRatePercent: z.number().nullable().describe('Grants divided by applications of the same years'),
            onlineFilingPercent: z.number().nullable(),
          })
          .describe('Totals of the chosen years'),
        years: z.array(
          z.object({
            year: z.number(),
            applications: countsOutput,
            grants: countsOutput,
            filedInPerson: z.number().nullable(),
            filedOnline: z.number().nullable(),
            filedThroughMadrid: z.number().nullable(),
          }),
        ),
        places: z.array(z.object({ name: z.string(), applications: countsOutput, grants: countsOutput })),
      }),
      annotations: READ,
    },
    async ({ fromYear, toYear, geography, rankBy, limit }) => {
      const stats = await catalog.statistics(fromYear, toYear, geography, rankBy, limit);
      return reply(stats, [
        `Data as of ${stats.cutoff}. Active registrations: ${stats.activeRegistrations.total}.`,
        ...stats.collection.map((c) => `${c.name}: ${c.total}`),
        `Chosen years: ${stats.period.applications.total} applications, ${stats.period.grants.total} grants (${stats.period.grantRatePercent ?? '-'}%), ${stats.period.onlineFilingPercent ?? '-'}% filed online`,
        ...stats.years.map((y) => `${y.year}: ${y.applications.total} applications, ${y.grants.total} grants`),
        ...stats.places.map((p) => `${p.name}: ${p.applications.total} applications, ${p.grants.total} grants`),
      ]);
    },
  );

  server.registerTool(
    'search_geographical_indications',
    {
      title: 'Search appellations of origin and geographical indications',
      description: "Search IMPI's lists of protected appellations of origin (DO) and geographical indications (IG).",
      inputSchema: z.object({
        type: z.enum(['DO', 'IG']),
        scope: z.enum(['NACIONAL', 'INTERNACIONAL']),
        query: z.string().trim().max(200).optional(),
        country: z.string().trim().optional().describe('In Spanish, international lists only'),
        status: z.string().trim().optional().describe('Exact IMPI label, e.g. Otorgada or CANCELADO'),
        page,
        pageSize,
      }),
      outputSchema: z.object({
        ...paged,
        results: z.array(
          z.object({
            name: nullableText,
            product: nullableText,
            country: nullableText,
            status: nullableText,
            filedOn: nullableText,
            protectedOn: nullableText,
            legalBasis: nullableText,
            url: nullableText,
          }),
        ),
      }),
      annotations: READ,
    },
    async (query) => {
      const found = await catalog.geographicalIndications(query);
      return reply(found, [
        `${found.total} match(es); page ${found.page} shows ${found.results.length}.`,
        ...found.results.map((r) => `* ${[r.name ?? '(no name)', r.product, r.country, r.status].filter(Boolean).join(' | ')}`),
      ]);
    },
  );

  server.registerTool(
    'get_nice_modifications',
    {
      title: 'Get changes between Nice classification versions',
      description:
        'List what changed from one yearly Nice version to the next: accepted indications, class titles or explanatory notes. ' +
        'In titles and notes, [-text-] was removed and {+text+} was added.',
      inputSchema: z.object({
        fromYear: z
          .number()
          .int()
          .min(NICE_PERIOD_START)
          .max(NICE_PERIOD_END)
          .default(NICE_PERIOD_END)
          .describe('Compares this year with the next one'),
        view: z.enum(['indications', 'titles', 'explanatory_notes']).default('indications'),
        list: z.enum(['nice', 'complementary']).default('nice').describe('Only used for indications'),
        classes,
        page,
        pageSize,
      }),
      outputSchema: z.object({
        ...paged,
        results: z.array(
          z.object({
            class: z.number(),
            newClass: z.number().nullable(),
            change: nullableText,
            before: nullableText,
            after: nullableText,
          }),
        ),
      }),
      annotations: READ,
    },
    async (query) => {
      const found = await catalog.modifications(query);
      return reply(found, [
        `${found.total} change(s) from ${query.fromYear} to ${query.fromYear + 1}; page ${found.page} shows ${found.results.length}.`,
        ...found.results.map((r) => `* Class ${r.class}${r.change ? ` ${r.change}` : ''}: ${[r.before, r.after].filter(Boolean).join(' -> ')}`),
      ]);
    },
  );

  return server;
}

const documentLines = (mark: Trademark) => (mark.documentViewerUrl ? [`  Documents: ${mark.documentViewerUrl}`] : []);
const stepLines = (steps: string[]) => (steps.length ? ['Next steps for the user:', ...steps.map((step) => `- ${step}`)] : []);

function describe(mark: Trademark): string {
  return [
    mark.name ?? '(no name)',
    mark.status + (mark.needsManualCheck ? ' (check manually)' : ''),
    `expediente ${mark.expediente}`,
    mark.registration ? `registro ${mark.registration}` : null,
    mark.classes.length ? `class ${mark.classes.join(', ')}` : null,
    mark.expiresOn ? `expires ${mark.expiresOn}` : null,
    mark.owners.join('; ') || null,
  ]
    .filter(Boolean)
    .join(' | ');
}

/** Classes grouped by level; LOW ones without details because there is nothing to report. */
function classRiskLines(classes: ClassRisk[]): string[] {
  const detail = (c: ClassRisk) =>
    [c.identical && `${c.identical} identical`, c.verySimilar && `${c.verySimilar} very similar`, c.other && `${c.other} other`]
      .filter(Boolean)
      .join(', ');
  return RISK_LEVELS.flatMap((level) => {
    const group = classes.filter((c) => c.risk === level);
    if (!group.length) return [];
    const items = group.map((c) => (detail(c) ? `${c.class} (${detail(c)})` : String(c.class)));
    return [`${level}${level === 'LOW' ? ' (no obvious obstacle found)' : ''}: class ${items.join(', ')}`];
  });
}

const limitationLines = (items: string[]) => (items.length ? ['Limitations:', ...items.map((item) => `- ${item}`)] : []);

const imageContent = ({ bytes, mimeType }: Logo) => ({
  type: 'image' as const,
  data: Buffer.from(bytes).toString('base64'),
  mimeType,
});

const warningLines = (items: string[]) => items.map((warning) => `Warning: ${warning}`);

function searchReply(found: SearchResult) {
  return reply(found, [
    `${found.total} match(es); page ${found.page} shows ${found.results.length}.`,
    ...found.synonyms.map((s) => `Synonyms of ${s.word}: ${s.alternatives.join(', ')}`),
    ...found.results.map((hit) => {
      const score = hit.phoneticScore ?? hit.figurativeScore;
      return `* ${score === null ? '' : `[${score}] `}${describe(hit)}`;
    }),
    ...warningLines(found.warnings),
  ]);
}

function reply<T extends object>(data: T, lines: string[]) {
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], structuredContent: { ...data } };
}
