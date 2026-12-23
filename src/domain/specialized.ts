import type { AdvancedField } from '../impi/client.js';
import { isPersonField, NAME_FIELD, OPERATORS, type ApiCondition, type ApiGroup, type Comparison } from '../impi/requests.js';

export const MAX_CONDITIONS = 20;

export type Condition =
  | { kind: 'field'; field: string; comparison: Comparison; value: string | number; valueTo?: string | number | undefined }
  | { kind: 'phonetic'; name: string; threshold: number; classes: number[] }
  | { kind: 'figurative'; imagePath: string; classes: number[] };
export interface Group {
  operator: 'AND' | 'OR';
  conditions: Condition[];
  groups?: Group[] | undefined;
}

export class InvalidQueryError extends Error {
  override name = 'InvalidQueryError';
}

/** Comparisons the website offers for each field. */
export function allowedComparisons(field: AdvancedField): Comparison[] {
  if (field.DropdownList) return ['='];
  if (isPersonField(field.NameInApp)) return ['=', 'similar_to'];
  if (field.NameInApp.toUpperCase() === NAME_FIELD) return ['=', 'synonym_of'];
  if (field.SupportsOrderedComparison && /^(NUMBER|DATE)$/i.test(field.FieldDataType ?? '')) {
    return ['=', '>', '<', '>=', '<=', 'between'];
  }
  return ['='];
}

const isMedia = (condition: Condition) => condition.kind !== 'field';
const leaves = (group: Group): Condition[] => [...group.conditions, ...(group.groups ?? []).flatMap(leaves)];
const allGroups = (group: Group): Group[] => [group, ...(group.groups ?? []).flatMap(allGroups)];

/** Structural rules the website applies before sending a query that mixes text with sound or image. */
export function assertValidTree(root: Group): void {
  const all = leaves(root);
  if (all.length === 0) throw new InvalidQueryError('Add at least one condition.');
  if (all.length > MAX_CONDITIONS) throw new InvalidQueryError(`Use at most ${MAX_CONDITIONS} conditions.`);
  const count = (kind: Condition['kind']) => all.filter((c) => c.kind === kind).length;
  if (count('phonetic') > 1) throw new InvalidQueryError('Only one phonetic condition is allowed.');
  if (count('figurative') > 1) throw new InvalidQueryError('Only one figurative condition is allowed.');

  // With all three kinds present, media beside a subgroup that mixes text and media is accepted.
  const exempt =
    count('field') > 0 &&
    count('phonetic') > 0 &&
    count('figurative') > 0 &&
    root.conditions.some(isMedia) &&
    (root.groups ?? []).some((g) => leaves(g).some(isMedia) && !leaves(g).every(isMedia));

  for (const group of allGroups(root)) {
    const inside = leaves(group);
    if (inside.length === 0) throw new InvalidQueryError('Groups must not be empty.');
    const mixed = inside.some(isMedia) && !inside.every(isMedia);
    if (mixed && !exempt && inside.length < all.length) {
      throw new InvalidQueryError(
        'IMPI does not support a group that mixes field conditions with a phonetic or figurative one while other conditions sit outside it. Move them into the same group.',
      );
    }
    const direct = group.conditions;
    if (
      direct.some(isMedia) &&
      !direct.every(isMedia) &&
      (group.groups ?? []).some((g) => leaves(g).some((c) => !isMedia(c)))
    ) {
      throw new InvalidQueryError(
        'IMPI does not support field conditions split between a group with a phonetic or figurative condition and its subgroups.',
      );
    }
  }
}

export interface ConditionResolvers {
  fields: AdvancedField[];
  /** Accepted values of a dropdown field */
  options(field: AdvancedField): Promise<Array<{ label: string; value: string }>>;
  image(path: string): Promise<string>;
}

export async function toApiGroup(group: Group, resolvers: ConditionResolvers): Promise<ApiGroup> {
  return {
    GroupOperator: group.operator === 'AND' ? 0 : 1,
    Conditions: await Promise.all(group.conditions.map((condition) => toApiCondition(condition, resolvers))),
    SubGroups: await Promise.all((group.groups ?? []).map((child) => toApiGroup(child, resolvers))),
  };
}

async function toApiCondition(condition: Condition, { fields, options, image }: ConditionResolvers): Promise<ApiCondition> {
  if (condition.kind === 'phonetic') {
    const { name, threshold, classes } = condition;
    return { Type: 1, NomDenominacion: name, Umbral: threshold, ClaseNiza: classes.map(String) };
  }
  if (condition.kind === 'figurative') {
    // IMPI requires the threshold but ignores it for images; 50 is the website's default.
    return { Type: 2, ImageBase64: await image(condition.imagePath), Umbral: 50, ClaseNiza: condition.classes.map(String) };
  }
  const field = fields.find((f) => f.NameInApp === condition.field);
  if (!field) throw new InvalidQueryError(`Unknown field "${condition.field}". Use list_search_fields to see the valid ones.`);
  const allowed = allowedComparisons(field);
  if (!allowed.includes(condition.comparison)) {
    throw new InvalidQueryError(`${condition.field} accepts only: ${allowed.join(', ')}.`);
  }
  const Value = fieldValue(condition, field);
  if (field.DropdownList && !(await options(field)).some((option) => option.value === Value)) {
    throw new InvalidQueryError(`"${Value}" is not an option of ${condition.field}. Use list_search_fields with that field.`);
  }
  return { Type: 0, Field: field.NameInApp, Operator: OPERATORS[condition.comparison], Value };
}

function fieldValue(condition: Extract<Condition, { kind: 'field' }>, field: AdvancedField): string {
  const type = field.FieldDataType?.toUpperCase();
  const convert = (raw: string | number | undefined): string => {
    const value = String(raw ?? '').trim();
    if (!value) throw new InvalidQueryError(`${condition.field} needs a value.`);
    if (type === 'DATE' && !isCalendarDay(value)) {
      throw new InvalidQueryError(`${condition.field} needs a date as YYYY-MM-DD.`);
    }
    if (type === 'NUMBER' && !/^[+-]?\d+(\.\d+)?$/.test(value)) {
      throw new InvalidQueryError(`${condition.field} needs a number.`);
    }
    return value;
  };
  const from = convert(condition.value);
  if (condition.comparison !== 'between') {
    if (condition.valueTo !== undefined) throw new InvalidQueryError('valueTo is only used with "between".');
    return from;
  }
  const to = convert(condition.valueTo);
  if (type === 'DATE' ? from > to : Number(from) > Number(to)) {
    throw new InvalidQueryError(`The ${condition.field} range is reversed.`);
  }
  return `${from},${to}`;
}

function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
