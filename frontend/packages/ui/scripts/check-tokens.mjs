#!/usr/bin/env node
// Fails when a token defined in both @liwa/ui tokens.css and the customer app's globals.css has different values
// (design §2.1: shared names are copied 1:1 from Nati's file; change a shared value in both files or in neither).
// Usage: node scripts/check-tokens.mjs
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ui = resolve(here, '../src/tokens.css');
const customer = resolve(here, '../../../apps/customer/src/app/globals.css');

/** Custom properties declared in the first `:root { … }` block, comments stripped, whitespace normalised. */
function rootTokens(file) {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const block = /:root\s*\{([\s\S]*?)\}/.exec(css)?.[1] ?? '';
  const tokens = new Map();
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens.set(m[1], m[2].trim().replace(/\s+/g, ' '));
  return tokens;
}

const a = rootTokens(ui);
const b = rootTokens(customer);
const mismatches = [...a].filter(([name, value]) => b.has(name) && b.get(name) !== value);
if (mismatches.length) {
  for (const [name, value] of mismatches) console.error(`${name}: @liwa/ui "${value}" ≠ customer "${b.get(name)}"`);
  process.exit(1);
}
const shared = [...a.keys()].filter((n) => b.has(n)).length;
console.log(`tokens OK: ${shared} shared names match the customer app.`);
