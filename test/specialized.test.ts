import { describe, expect, it } from 'vitest';
import { assertValidTree, toApiGroup, type Condition, type Group } from '../src/domain/specialized.js';
import { FIELDS } from './helpers.js';

const text: Condition = { kind: 'field', field: 'COD_CLASE', comparison: '=', value: 9 };
const sound: Condition = { kind: 'phonetic', name: 'nexo', threshold: 75, classes: [9] };
const image: Condition = { kind: 'figurative', imagePath: '/logo.png', classes: [] };
const and = (conditions: Condition[], groups: Group[] = []): Group => ({ operator: 'AND', conditions, groups });

describe('assertValidTree', () => {
  it.each<[string, Group]>([
    ['text only, nested', and([text], [and([text], [and([text])])])],
    ['text beside media in one group', and([text, sound, image])],
    ['text and media in separate groups', and([], [and([text]), and([sound])])],
    ['text group beside media', and([sound], [and([text])])],
    ['all three kinds, media beside a mixed group', and([image], [and([text, sound])])],
  ])('accepts %s', (_name, group) => expect(() => assertValidTree(group)).not.toThrow());

  it.each<[string, Group, RegExp]>([
    ['nothing', and([]), /at least one/],
    ['an empty group', and([text], [and([])]), /empty/],
    ['two phonetic conditions', and([sound, sound]), /one phonetic/],
    ['two images', and([image], [and([image])]), /one figurative/],
    ['a mixed group with text outside', and([text], [and([text, sound])]), /does not support/],
    ['text split around media', and([text, sound], [and([text])]), /split/],
    ['too many conditions', and(Array.from({ length: 21 }, () => text)), /at most 20/],
  ])('rejects %s', (_name, group, message) => expect(() => assertValidTree(group)).toThrow(message));
});

describe('toApiGroup', () => {
  const resolvers = { fields: FIELDS, options: async () => [{ label: 'SONORA', value: '34' }], image: async () => 'BASE64' };
  const field = (name: string, comparison: string, value: string | number, valueTo?: string) =>
    toApiGroup(and([{ kind: 'field', field: name, comparison, value, valueTo } as Condition]), resolvers).then((g) => g.Conditions[0]);

  it('builds what the website sends', async () => {
    expect(await toApiGroup({ operator: 'OR', conditions: [text, sound, image], groups: [and([text])] }, resolvers)).toEqual({
      GroupOperator: 1,
      Conditions: [
        { Type: 0, Field: 'COD_CLASE', Operator: 0, Value: '9' },
        { Type: 1, NomDenominacion: 'nexo', Umbral: 75, ClaseNiza: ['9'] },
        { Type: 2, ImageBase64: 'BASE64', Umbral: 50, ClaseNiza: [] },
      ],
      SubGroups: [{ GroupOperator: 0, Conditions: [{ Type: 0, Field: 'COD_CLASE', Operator: 0, Value: '9' }], SubGroups: [] }],
    });
    expect(await field('FECHA_REGISTRO', 'between', '2024-01-01', '2024-12-31')).toMatchObject({ Operator: 3, Value: '2024-01-01,2024-12-31' });
    expect(await field('NOMBRE_TITULAR', 'similar_to', 'acme')).toMatchObject({ Operator: 6 });
    expect(await field('NOM_DENOMINACION', 'synonym_of', 'casa')).toMatchObject({ Operator: 7 });
    expect(await field('COD_DELEGACION_FEDERAL', '=', 34)).toMatchObject({ Value: '34' });
  });

  it.each([
    ['NOPE', '=', 'x', undefined, /Unknown field/],
    ['COD_CLASE', '>', 9, undefined, /accepts only: =/],
    ['COD_CLASE', '=', 'nine', undefined, /needs a number/],
    ['FECHA_REGISTRO', '=', '2024-02-30', undefined, /YYYY-MM-DD/],
    ['FECHA_REGISTRO', 'between', '2024-01-01', undefined, /needs a value/],
    ['FECHA_REGISTRO', 'between', '2025-01-01', '2024-01-01', /reversed/],
    ['FECHA_REGISTRO', '>', '2025-01-01', '2026-01-01', /only used with/],
    ['COD_DELEGACION_FEDERAL', '=', '999', undefined, /not an option/],
  ])('rejects %s %s %s %s', async (name, comparison, value, to, message) => {
    await expect(field(name, comparison, value, to)).rejects.toThrow(message);
  });
});
