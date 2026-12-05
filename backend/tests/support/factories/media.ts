import { randomBytes, randomUUID } from 'node:crypto';
import zlib from 'node:zlib';
import { Db } from '../../../src/core/database/db';
import { crc32, PNG_SIGNATURE } from '../../../src/core/storage/inspection';

/**
 * Synthetic media samples for BE-008 tests. PNGs are real, decodable images (zlib-compressed pixels);
 * JPEG/WebP/MP4 samples are structurally valid containers (correct markers/chunks/boxes) carrying
 * planted "location" metadata so tests can prove it is removed. Synthetic data only.
 */

export const PLANTED_GPS = 'GPS 23.1352N 53.7745E';

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

export function makePng(opts: { width?: number; height?: number; text?: string; trailing?: Buffer; corruptCrc?: boolean } = {}): Buffer {
  const w = opts.width ?? 2;
  const h = opts.height ?? 2;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x7f);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0; // filter type 0 per row
  const parts = [PNG_SIGNATURE, pngChunk('IHDR', ihdr)];
  if (opts.text) parts.push(pngChunk('tEXt', Buffer.from(`Comment\0${opts.text}`, 'latin1')));
  parts.push(pngChunk('IDAT', zlib.deflateSync(raw)));
  parts.push(pngChunk('IEND', Buffer.alloc(0)));
  let out = Buffer.concat(parts);
  if (opts.corruptCrc) {
    out = Buffer.from(out);
    out[out.length - 20] ^= 0xff;
  }
  return opts.trailing ? Buffer.concat([out, opts.trailing]) : out;
}

function seg(marker: number, payload: Buffer): Buffer {
  const h = Buffer.from([0xff, marker, 0, 0]);
  h.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([h, payload]);
}

function exifApp1(orientation: number, extraText: string): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('II', 0, 'latin1');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  tiff.writeUInt32LE(0, 22);
  return seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(extraText, 'latin1')]));
}

export function makeJpeg(opts: { width?: number; height?: number; orientation?: number; gps?: boolean; trailing?: Buffer; noEoi?: boolean } = {}): Buffer {
  const w = opts.width ?? 4;
  const h = opts.height ?? 3;
  const sof = Buffer.from([0x08, 0, 0, 0, 0, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  sof.writeUInt16BE(h, 1);
  sof.writeUInt16BE(w, 3);
  const dht = Buffer.concat([Buffer.from([0x00]), Buffer.from([1, ...new Array(15).fill(0)]), Buffer.from([0x00])]);
  const parts = [
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00])),
  ];
  if (opts.orientation || opts.gps) parts.push(exifApp1(opts.orientation ?? 1, opts.gps ? PLANTED_GPS : ''));
  if (opts.gps) parts.push(seg(0xed, Buffer.from(`Photoshop 3.0\0${PLANTED_GPS}`, 'latin1')));
  if (opts.gps) parts.push(seg(0xfe, Buffer.from(`taken at ${PLANTED_GPS}`, 'latin1')));
  parts.push(seg(0xdb, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(64, 1)])));
  parts.push(seg(0xc0, sof));
  parts.push(seg(0xc4, dht));
  parts.push(seg(0xda, Buffer.from([0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00])));
  parts.push(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a]));
  if (!opts.noEoi) parts.push(Buffer.from([0xff, 0xd9]));
  if (opts.trailing) parts.push(opts.trailing);
  return Buffer.concat(parts);
}

function riffChunk(fourcc: string, data: Buffer): Buffer {
  const h = Buffer.alloc(8);
  h.write(fourcc, 0, 'latin1');
  h.writeUInt32LE(data.length, 4);
  return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

export function makeWebp(opts: { width?: number; height?: number; gps?: boolean } = {}): Buffer {
  const w = opts.width ?? 5;
  const h = opts.height ?? 7;
  const vp8x = Buffer.alloc(10);
  vp8x[0] = opts.gps ? 0x08 | 0x04 : 0;
  vp8x.writeUIntLE(w - 1, 4, 3);
  vp8x.writeUIntLE(h - 1, 7, 3);
  const vp8l = Buffer.alloc(12);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14), 1);
  const chunks = [riffChunk('VP8X', vp8x), riffChunk('VP8L', vp8l)];
  if (opts.gps) {
    chunks.push(riffChunk('EXIF', Buffer.from(`II*\0${PLANTED_GPS}`, 'latin1')));
    chunks.push(riffChunk('XMP ', Buffer.from(`<x:xmpmeta>${PLANTED_GPS}</x:xmpmeta>`, 'latin1')));
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}

function box(type: string, ...children: Buffer[]): Buffer {
  const body = Buffer.concat(children);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + body.length, 0);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, body]);
}

export function makeMp4(opts: { durationSeconds?: number; brand?: string; gps?: boolean; mdatBytes?: number } = {}): Buffer {
  const timescale = 1000;
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(timescale, 12);
  mvhd.writeUInt32BE(Math.round((opts.durationSeconds ?? 10) * timescale), 16);
  mvhd.writeUInt32BE(0x00010000, 20);
  mvhd.writeUInt16BE(0x0100, 24);
  mvhd.writeUInt32BE(2, 96);
  const ftyp = box('ftyp', Buffer.from(`${opts.brand ?? 'isom'}\0\0\x02\0isommp41`, 'latin1'));
  const gpsAtom = box('\xa9xyz', Buffer.from(`\0\x0f\x15\xc7+23.1352+053.7745/ ${PLANTED_GPS}`, 'latin1'));
  const trak = box('trak', box('tkhd', Buffer.alloc(84)), ...(opts.gps ? [box('udta', box('\xa9nam', Buffer.from(PLANTED_GPS, 'latin1')))] : []));
  const moov = box('moov', box('mvhd', mvhd), trak, ...(opts.gps ? [box('udta', gpsAtom)] : []));
  const mdat = box('mdat', randomBytes(opts.mdatBytes ?? 2048));
  const top = [ftyp, moov, mdat];
  if (opts.gps) top.push(box('uuid', Buffer.concat([randomBytes(16), Buffer.from(`<xmp>${PLANTED_GPS}</xmp>`, 'latin1')])));
  return Buffer.concat(top);
}

export function makePdf(opts: { javascript?: boolean; truncated?: boolean; obfuscatedJs?: boolean } = {}): Buffer {
  let action = '';
  if (opts.javascript) action = '/OpenAction << /S /JavaScript /JS (app.alert(1)) >>';
  if (opts.obfuscatedJs) action = '/OpenAction << /S /J#61vaScript >>';
  const text =
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R ${action} >> endobj\n` +
    `2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n` +
    (opts.truncated ? '' : '%%EOF\n');
  return Buffer.from(text, 'latin1');
}

/** Direct-SQL media row (bypasses upload) for catalog tests. APPROVED images get a syntactically valid derivative key. */
export async function createMediaAsset(
  db: Db,
  opts: {
    businessId: string | null;
    regionId: string;
    uploadedBy: string;
    kind?: 'IMAGE' | 'VIDEO' | 'DOCUMENT';
    status?: 'PENDING_UPLOAD' | 'PROCESSING' | 'APPROVED' | 'REJECTED' | 'QUARANTINED';
    altEn?: string;
  },
) {
  const id = randomUUID();
  const kind = opts.kind ?? 'IMAGE';
  const status = opts.status ?? 'APPROVED';
  const scope = opts.businessId ? `b-${opts.businessId}` : `u-${opts.uploadedBy}`;
  const approvedKey = status === 'APPROVED' && kind !== 'DOCUMENT' ? `public/${id}/${randomBytes(16).toString('hex')}.png` : null;
  await db.exec(
    `INSERT INTO media_assets(id, business_id, region_id, uploaded_by, kind, object_key, approved_object_key, mime_type, size_bytes, status, alt_text_en)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, opts.businessId, opts.regionId, opts.uploadedBy, kind, `originals/${scope}/${id}`, approvedKey, kind === 'DOCUMENT' ? 'application/pdf' : 'image/png', 100, status, opts.altEn ?? null],
  );
  return { id, approvedKey };
}
