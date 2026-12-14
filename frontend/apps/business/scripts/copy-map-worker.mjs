// MapLibre runs tile decoding in a module Web Worker that must be served from this app (basePath /business).
// Next.js does not bundle it, so dev and build copy it from node_modules into public/vendor (git-ignored).
// The location picker loads it from /business/vendor/maplibre-gl-worker.mjs.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve('maplibre-gl/package.json'));
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'vendor');
mkdirSync(out, { recursive: true });
copyFileSync(join(pkgDir, 'dist', 'maplibre-gl-worker.mjs'), join(out, 'maplibre-gl-worker.mjs'));
