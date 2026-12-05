#!/usr/bin/env node
// Compact view of OpenAPI operations from docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml.
// Usage: node scripts/api-op.mjs <operationId|path-substring|#SchemaName> [...more]
// Prints method/path, permission, phase, idempotency, params, request schema and success response schema
// with $refs expanded (depth-limited). Generic 4xx/5xx error responses are omitted (they all use Error).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const specPath = path.resolve(here, '../../docs/Liwa-Documentation-v1.0/docs/api/openapi.yaml');
const spec = YAML.parse(fs.readFileSync(specPath, 'utf8'), { maxAliasCount: -1 });
const schemas = spec.components.schemas;

function expand(node, depth, seen) {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((n) => expand(n, depth, seen));
  if (node.$ref) {
    const name = node.$ref.split('/').pop();
    if (depth <= 0 || seen.has(name)) return `<ref ${name}>`;
    const next = new Set(seen); next.add(name);
    return { ['$' + name]: expand(schemas[name], depth - 1, next) };
  }
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'additionalProperties' && v === false) continue;
    out[k] = expand(v, depth, seen);
  }
  return out;
}

const args = process.argv.slice(2);
if (!args.length) { console.error('usage: api-op <operationId|path-substring|#Schema>'); process.exit(1); }
for (const q of args) {
  if (q.startsWith('#')) {
    const name = q.slice(1);
    console.log(`=== schema ${name}`);
    console.log(YAML.stringify(expand({ $ref: `#/components/schemas/${name}` }, 4, new Set())));
    continue;
  }
  for (const [p, item] of Object.entries(spec.paths)) {
    for (const [method, op] of Object.entries(item)) {
      if (typeof op !== 'object' || !op.operationId) continue;
      if (op.operationId !== q && !(q.startsWith('/') && p.includes(q))) continue;
      const success = Object.fromEntries(Object.entries(op.responses || {}).filter(([c]) => c.startsWith('2')));
      const view = {
        operation: `${method.toUpperCase()} /v1${p}`,
        operationId: op.operationId,
        permission: op['x-permission'],
        phase: op['x-phase'],
        idempotencyRequired: op['x-idempotency-required'],
        description: op.description,
        parameters: (op.parameters || []).map((x) => `${x.in}:${x.name}${x.required ? '*' : ''} ${JSON.stringify(x.schema)}`),
        requestBody: op.requestBody ? expand(op.requestBody.content?.['application/json']?.schema, 3, new Set()) : undefined,
        responses: expand(success, 3, new Set()),
      };
      console.log(`=== ${view.operation}`);
      console.log(YAML.stringify(view));
    }
  }
}
