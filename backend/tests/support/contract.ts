import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

/**
 * Minimal OpenAPI conformance check for integration tests: walks a response value against a components schema and
 * reports what does not match (missing required fields, properties outside an `additionalProperties: false` object,
 * wrong primitive types, enum and const values, string/array bounds). It is deliberately small; it covers the
 * keywords this contract uses for response bodies.
 */
type Schema = Record<string, any>;

let cached: Record<string, Schema> | null = null;
function schemas(): Record<string, Schema> {
  if (!cached) {
    const file = path.resolve(__dirname, '../../../docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml');
    cached = YAML.parse(fs.readFileSync(file, 'utf8'), { maxAliasCount: -1 }).components.schemas as Record<string, Schema>;
  }
  return cached;
}

function resolve(s: Schema): Schema {
  let cur = s;
  while (cur && typeof cur.$ref === 'string') cur = schemas()[cur.$ref.split('/').pop()!];
  return cur;
}

function typeOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function check(value: unknown, raw: Schema, at: string, problems: string[]): void {
  const s = resolve(raw);
  if (!s) return;
  if (s.allOf) for (const part of s.allOf) check(value, part, at, problems);
  const types: string[] | undefined = s.type ? (Array.isArray(s.type) ? s.type : [s.type]) : undefined;
  const actual = typeOf(value);
  if (types && !types.includes(actual) && !(actual === 'integer' && types.includes('number'))) {
    problems.push(`${at}: expected ${types.join('|')}, got ${actual}`);
    return;
  }
  if (s.const !== undefined && value !== s.const) problems.push(`${at}: expected const ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(value)) problems.push(`${at}: ${JSON.stringify(value)} not in enum`);
  if (actual === 'string') {
    const str = value as string;
    if (s.maxLength !== undefined && str.length > s.maxLength) problems.push(`${at}: longer than ${s.maxLength}`);
    if (s.format === 'uuid' && !/^[0-9a-f-]{36}$/i.test(str)) problems.push(`${at}: not a uuid`);
    if (s.format === 'date-time' && Number.isNaN(Date.parse(str))) problems.push(`${at}: not a date-time`);
    if (s.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(str)) problems.push(`${at}: not a date`);
  }
  if ((actual === 'integer' || actual === 'number') && typeof value === 'number') {
    if (s.minimum !== undefined && value < s.minimum) problems.push(`${at}: below minimum ${s.minimum}`);
    if (s.maximum !== undefined && value > s.maximum) problems.push(`${at}: above maximum ${s.maximum}`);
  }
  if (actual === 'array') {
    const arr = value as unknown[];
    if (s.maxItems !== undefined && arr.length > s.maxItems) problems.push(`${at}: more than ${s.maxItems} items`);
    if (s.items) arr.forEach((item, i) => check(item, s.items, `${at}[${i}]`, problems));
  }
  if (actual === 'object' && (s.properties || s.additionalProperties !== undefined || s.required)) {
    const obj = value as Record<string, unknown>;
    for (const key of s.required ?? []) if (!(key in obj)) problems.push(`${at}.${key}: required but missing`);
    for (const [key, v] of Object.entries(obj)) {
      if (s.properties && key in s.properties) check(v, s.properties[key], `${at}.${key}`, problems);
      else if (s.additionalProperties === false) problems.push(`${at}.${key}: not in the contract`);
      else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(v, s.additionalProperties, `${at}.${key}`, problems);
    }
  }
}

/** Problems found when `value` is read as components.schemas[name]; an empty list means it conforms. */
export function contractProblems(name: string, value: unknown): string[] {
  if (!schemas()[name]) return [`schema ${name} is not in the contract`];
  const problems: string[] = [];
  check(value, { $ref: `#/components/schemas/${name}` }, name, problems);
  return problems;
}
