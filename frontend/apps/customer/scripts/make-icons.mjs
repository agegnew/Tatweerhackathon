// Renders the PWA icons from src/app/icon.svg (green #17392f tile, gold pin). Dev-only; commit the PNGs.
//   pnpm --filter @liwa/customer icons
// - public/icons/icon-192.png, icon-512.png: the rounded tile ("any" purpose; transparent corners).
// - public/icons/icon-maskable-512.png: full green square, pin at 80 % so it survives any launcher mask.
// - src/app/apple-icon.png (180×180): full green square (iOS adds its own rounded corners; transparency turns black).
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = await readFile(join(root, 'src/app/icon.svg'), 'utf8');

// The art inside the 64×64 tile: everything after the background <rect>.
const art = svg.replace(/^[\s\S]*?<rect[^>]*\/>/, '').replace(/<\/svg>\s*$/, '');
const GREEN = '#17392f';
const square = (scale) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${GREEN}"/>` +
  `<g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${art}</g></svg>`;

const outputs = [
  { file: 'public/icons/icon-192.png', size: 192, source: svg },
  { file: 'public/icons/icon-512.png', size: 512, source: svg },
  { file: 'public/icons/icon-maskable-512.png', size: 512, source: square(0.8) },
  { file: 'src/app/apple-icon.png', size: 180, source: square(1) },
];

for (const { file, size, source } of outputs) {
  const target = join(root, file);
  await mkdir(dirname(target), { recursive: true });
  await sharp(Buffer.from(source), { density: Math.ceil((72 * size) / 64) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(target);
  console.log(`${file} ${size}x${size}`);
}
