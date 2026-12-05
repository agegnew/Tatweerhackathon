/**
 * Content inspection primitives (14-SECURITY §7). Everything here works on the actual stored bytes —
 * never on a filename, extension or client-declared type — and is pure (no I/O), so it is unit-tested
 * directly. It does not decode pixels or transcode video: it validates container structure, extracts
 * dimensions/duration, and rewrites the container without metadata (EXIF/GPS, XMP, text chunks,
 * trailing polyglot payloads). Publication decisions stay in the media feature.
 */

export interface DetectedContent {
  mime: string;
  ext: string;
}

export type InspectionVerdict = 'REJECTED' | 'QUARANTINED';

/** Thrown when content fails inspection. QUARANTINED = suspicious/disguised; REJECTED = invalid/out of policy. */
export class ContentRejected extends Error {
  constructor(
    readonly verdict: InspectionVerdict,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ContentRejected';
  }
}

const invalid = (code: string, message: string) => new ContentRejected('REJECTED', code, message);
const suspicious = (code: string, message: string) => new ContentRejected('QUARANTINED', code, message);

/** Identifies content by magic bytes. Returns null when the signature is not recognized. */
export function sniffContent(head: Buffer): DetectedContent | null {
  const ascii = (start: number, end: number) => head.toString('latin1', start, end);
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (head.length >= 8 && head.subarray(0, 8).equals(PNG_SIGNATURE)) return { mime: 'image/png', ext: 'png' };
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (head.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return { mime: 'image/gif', ext: 'gif' };
  if (head.length >= 5 && ascii(0, 5) === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (head.length >= 12 && ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: 'mov' };
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return { mime: 'image/heic', ext: 'heic' };
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', ext: 'avif' };
    if (brand.startsWith('3g')) return { mime: 'video/3gpp', ext: '3gp' };
    if (brand === 'M4A ' || brand === 'M4B ') return { mime: 'audio/mp4', ext: 'm4a' };
    return { mime: 'video/mp4', ext: 'mp4' };
  }
  if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return { mime: 'video/webm', ext: 'webm' };
  if (head.length >= 4 && ascii(0, 4) === 'PK\x03\x04') return { mime: 'application/zip', ext: 'zip' };
  if (head.length >= 2 && ascii(0, 2) === 'MZ') return { mime: 'application/x-msdownload', ext: 'exe' };
  if (head.length >= 4 && head.readUInt32BE(0) === 0x7f454c46) return { mime: 'application/x-elf', ext: 'elf' };
  if (head.length >= 2 && ascii(0, 2) === '#!') return { mime: 'text/x-shellscript', ext: 'sh' };
  const text = head.toString('utf8', 0, Math.min(head.length, 512)).trimStart().toLowerCase();
  if (text.startsWith('<')) return { mime: 'text/html', ext: 'html' };
  return null;
}

// ---------------------------------------------------------------------------------------------------
// Images

export interface SanitizedImage {
  data: Buffer;
  width: number;
  height: number;
}

/** Validates image structure and returns a metadata-free copy plus its dimensions. */
export function sanitizeImage(buf: Buffer, mime: string): SanitizedImage {
  switch (mime) {
    case 'image/jpeg':
      return sanitizeJpeg(buf);
    case 'image/png':
      return sanitizePng(buf);
    case 'image/webp':
      return sanitizeWebp(buf);
    default:
      throw invalid('UNSUPPORTED_IMAGE', `Images of type ${mime} are not supported`);
  }
}

function isSof(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/**
 * JPEG: keeps the coding segments (DQT/DHT/SOFn/DRI/SOS + entropy data), JFIF APP0, ICC (APP2) and Adobe
 * APP14; drops EXIF/XMP (APP1), all other APPn and comments, and everything after EOI. The EXIF orientation
 * tag alone is re-emitted in a minimal APP1 so phone photos keep displaying upright.
 */
function sanitizeJpeg(buf: Buffer): SanitizedImage {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw invalid('INVALID_IMAGE', 'Not a JPEG stream');
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let pos = 2;
  let width = 0;
  let height = 0;
  let scans = 0;
  let orientation: number | null = null;
  let headerDone = false;
  let segments = 0;
  for (;;) {
    if (++segments > 10_000) throw invalid('INVALID_IMAGE', 'Too many JPEG segments');
    if (pos >= buf.length) throw invalid('INVALID_IMAGE', 'JPEG ended before its end-of-image marker');
    if (buf[pos] !== 0xff) throw invalid('INVALID_IMAGE', 'Malformed JPEG marker');
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) throw invalid('INVALID_IMAGE', 'Truncated JPEG');
    const marker = buf[pos++];
    if (marker === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0xd8 || marker === 0x00) throw invalid('INVALID_IMAGE', 'Unexpected JPEG marker');
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (pos + 2 > buf.length) throw invalid('INVALID_IMAGE', 'Truncated JPEG segment');
    const len = buf.readUInt16BE(pos);
    if (len < 2 || pos + len > buf.length) throw invalid('INVALID_IMAGE', 'JPEG segment length out of range');
    const payload = buf.subarray(pos + 2, pos + len);
    const segment = Buffer.concat([Buffer.from([0xff, marker]), buf.subarray(pos, pos + len)]);
    pos += len;

    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (isApp || marker === 0xfe) {
      if (marker === 0xe1 && orientation === null) orientation = exifOrientation(payload);
      const keep =
        marker === 0xe0 ||
        (marker === 0xe2 && payload.toString('latin1', 0, 12) === 'ICC_PROFILE\0') ||
        (marker === 0xee && payload.toString('latin1', 0, 5) === 'Adobe');
      if (keep && !headerDone) out.push(segment);
      continue;
    }
    if (!headerDone) {
      headerDone = true;
      if (orientation !== null && orientation !== 1) out.push(minimalExifSegment(orientation));
    }
    if (isSof(marker)) {
      if (payload.length < 6) throw invalid('INVALID_IMAGE', 'Truncated JPEG frame header');
      height = payload.readUInt16BE(1);
      width = payload.readUInt16BE(3);
    }
    out.push(segment);
    if (marker === 0xda) {
      scans++;
      const start = pos;
      while (pos < buf.length) {
        if (buf[pos] === 0xff) {
          const next = buf[pos + 1];
          if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) {
            pos += 2;
            continue;
          }
          break;
        }
        pos++;
      }
      out.push(buf.subarray(start, pos));
    }
  }
  if (!scans || !width || !height) throw invalid('INVALID_IMAGE', 'JPEG has no decodable frame');
  return { data: Buffer.concat(out), width, height };
}

/** Reads the IFD0 Orientation (0x0112) tag from an APP1 Exif payload. */
export function exifOrientation(payload: Buffer): number | null {
  if (payload.length < 14 || payload.toString('latin1', 0, 6) !== 'Exif\0\0') return null;
  const t = payload.subarray(6);
  const order = t.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > t.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count && i < 512; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112 && u16(e + 2) === 3) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

function minimalExifSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); // one IFD0 entry
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // count
  tiff.writeUInt16BE(orientation, 18);
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT']);

/** PNG: verifies chunk CRCs and ordering, keeps rendering chunks, drops text/EXIF/time/unknown chunks and data after IEND. */
function sanitizePng(buf: Buffer): SanitizedImage {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw invalid('INVALID_IMAGE', 'Not a PNG stream');
  const out: Buffer[] = [PNG_SIGNATURE];
  let pos = 8;
  let width = 0;
  let height = 0;
  let chunks = 0;
  let sawIdat = false;
  let sawEnd = false;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) throw invalid('INVALID_IMAGE', 'Malformed PNG chunk type');
    const end = pos + 12 + len;
    if (len > 0x7fffffff || end > buf.length) throw invalid('INVALID_IMAGE', 'Truncated PNG chunk');
    if (chunks === 0 && (type !== 'IHDR' || len !== 13)) throw invalid('INVALID_IMAGE', 'PNG must start with IHDR');
    if (buf.readUInt32BE(pos + 8 + len) !== crc32(buf.subarray(pos + 4, pos + 8 + len))) {
      throw invalid('INVALID_IMAGE', `PNG chunk ${type} failed its CRC check`);
    }
    if (type === 'IHDR') {
      width = buf.readUInt32BE(pos + 8);
      height = buf.readUInt32BE(pos + 12);
    }
    if (type === 'IDAT') sawIdat = true;
    if (PNG_KEEP.has(type)) out.push(buf.subarray(pos, end));
    pos = end;
    if (++chunks > 100_000) throw invalid('INVALID_IMAGE', 'Too many PNG chunks');
    if (type === 'IEND') {
      sawEnd = true;
      break;
    }
  }
  if (!sawIdat || !sawEnd || !width || !height) throw invalid('INVALID_IMAGE', 'PNG is missing image data');
  return { data: Buffer.concat(out), width, height };
}

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

/** WebP: rebuilds the RIFF container without EXIF/XMP/unknown chunks (clearing the VP8X flags) or trailing data. */
function sanitizeWebp(buf: Buffer): SanitizedImage {
  if (buf.length < 20 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    throw invalid('INVALID_IMAGE', 'Not a WebP stream');
  }
  const riffEnd = 8 + buf.readUInt32LE(4);
  if (riffEnd > buf.length || riffEnd < 20) throw invalid('INVALID_IMAGE', 'Truncated WebP container');
  const kept: Buffer[] = [];
  let pos = 12;
  let width = 0;
  let height = 0;
  let sawImage = false;
  let chunks = 0;
  while (pos + 8 <= riffEnd) {
    const fourcc = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffEnd) throw invalid('INVALID_IMAGE', 'Truncated WebP chunk');
    const data = buf.subarray(dataStart, dataEnd);
    if (fourcc === 'VP8X') {
      if (size < 10) throw invalid('INVALID_IMAGE', 'Malformed VP8X chunk');
      width = 1 + data.readUIntLE(4, 3);
      height = 1 + data.readUIntLE(7, 3);
    } else if (fourcc === 'VP8 ') {
      if (size < 10 || data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) throw invalid('INVALID_IMAGE', 'Malformed VP8 frame');
      if (!width) {
        width = data.readUInt16LE(6) & 0x3fff;
        height = data.readUInt16LE(8) & 0x3fff;
      }
      sawImage = true;
    } else if (fourcc === 'VP8L') {
      if (size < 5 || data[0] !== 0x2f) throw invalid('INVALID_IMAGE', 'Malformed VP8L frame');
      if (!width) {
        const bits = data.readUInt32LE(1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >>> 14) & 0x3fff) + 1;
      }
      sawImage = true;
    } else if (fourcc === 'ANMF') {
      sawImage = true;
    }
    if (WEBP_KEEP.has(fourcc)) {
      const chunk = Buffer.alloc(8 + size + (size & 1));
      buf.copy(chunk, 0, pos, dataEnd);
      if (fourcc === 'VP8X') chunk[8] &= ~(0x08 | 0x04); // clear EXIF and XMP presence flags
      kept.push(chunk);
    }
    pos = dataEnd + (size & 1);
    if (++chunks > 100_000) throw invalid('INVALID_IMAGE', 'Too many WebP chunks');
  }
  if (!sawImage || !width || !height) throw invalid('INVALID_IMAGE', 'WebP is missing image data');
  const body = Buffer.concat(kept);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'latin1');
  return { data: Buffer.concat([header, body]), width, height };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------------------------------
// Documents

const PDF_ACTIVE = /\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|RichMedia|XFA)(?![A-Za-z0-9])/;

/**
 * PDF evidence: structural sanity (header, trailer) and a conservative active-content screen. Names are
 * normalized (`#xx` escapes) before matching. Content inside compressed object streams is not decoded, so
 * this is a screen, not a guarantee — evidence is never published and is served only as a download.
 */
export function inspectPdf(buf: Buffer): void {
  if (buf.toString('latin1', 0, 5) !== '%PDF-') throw invalid('INVALID_DOCUMENT', 'Not a PDF document');
  if (!buf.toString('latin1', Math.max(0, buf.length - 2048)).includes('%%EOF')) {
    throw invalid('INVALID_DOCUMENT', 'PDF is truncated (no end-of-file marker)');
  }
  const text = buf.toString('latin1').replace(/#([0-9a-fA-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  if (PDF_ACTIVE.test(text)) throw suspicious('ACTIVE_CONTENT', 'PDF contains scripts, launch actions or embedded files');
}

// ---------------------------------------------------------------------------------------------------
// Video (ISO BMFF: MP4/QuickTime)

export interface Mp4Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
}

/** Container types whose children may hold user metadata; boxes of METADATA_TYPES inside them are blanked. */
const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'edts']);
const MP4_METADATA = new Set(['udta', 'meta', 'uuid', 'free', 'skip']);

function parseBoxHeader(header: Buffer, start: number, limit: number): Mp4Box {
  if (header.length < 8) throw invalid('INVALID_VIDEO', 'Truncated MP4 box header');
  let size = header.readUInt32BE(0);
  const type = header.toString('latin1', 4, 8);
  let headerSize = 8;
  if (size === 1) {
    if (header.length < 16) throw invalid('INVALID_VIDEO', 'Truncated MP4 large box header');
    const big = header.readBigUInt64BE(8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('INVALID_VIDEO', 'MP4 box too large');
    size = Number(big);
    headerSize = 16;
  } else if (size === 0) {
    size = limit - start;
  }
  if (!/^[\x20-\x7e\xa9]{4}$/.test(type)) throw invalid('INVALID_VIDEO', 'Malformed MP4 box type');
  if (size < headerSize || start + size > limit) throw invalid('INVALID_VIDEO', `MP4 box ${type.trim()} exceeds its container`);
  return { type, start, headerSize, size };
}

/** Lists top-level boxes using positional reads (the file is never loaded whole). */
export async function scanMp4TopLevel(readAt: (start: number, end: number) => Promise<Buffer>, fileSize: number): Promise<Mp4Box[]> {
  const boxes: Mp4Box[] = [];
  let pos = 0;
  while (pos < fileSize) {
    if (boxes.length >= 1000) throw invalid('INVALID_VIDEO', 'Too many top-level MP4 boxes');
    const header = await readAt(pos, Math.min(fileSize, pos + 16));
    const box = parseBoxHeader(header, pos, fileSize);
    boxes.push(box);
    pos += box.size;
  }
  if (!boxes.length || boxes[0].type !== 'ftyp') throw invalid('INVALID_VIDEO', 'MP4 must start with an ftyp box');
  if (boxes.filter((b) => b.type === 'moov').length !== 1) throw invalid('INVALID_VIDEO', 'MP4 must contain exactly one movie (moov) box');
  if (!boxes.some((b) => b.type === 'mdat')) throw invalid('INVALID_VIDEO', 'MP4 has no media data');
  return boxes;
}

function childBoxes(buf: Buffer, start: number, end: number): Mp4Box[] {
  const out: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    const box = parseBoxHeader(buf.subarray(pos, Math.min(end, pos + 16)), pos, end);
    out.push(box);
    pos += box.size;
    if (out.length > 10_000) throw invalid('INVALID_VIDEO', 'Too many MP4 boxes');
  }
  return out;
}

/** Reads the movie duration from moov/mvhd. Fragmented or zero-duration movies are rejected. */
export function mp4DurationSeconds(moov: Buffer): number {
  const root = parseBoxHeader(moov.subarray(0, 16), 0, moov.length);
  if (root.type !== 'moov') throw invalid('INVALID_VIDEO', 'Expected a moov box');
  const mvhd = childBoxes(moov, root.headerSize, root.size).find((b) => b.type === 'mvhd');
  if (!mvhd) throw invalid('INVALID_VIDEO', 'MP4 movie header (mvhd) missing');
  const d = moov.subarray(mvhd.start + mvhd.headerSize, mvhd.start + mvhd.size);
  if (d.length < 20) throw invalid('INVALID_VIDEO', 'Truncated MP4 movie header');
  const version = d[0];
  let timescale: number;
  let duration: number;
  if (version === 1) {
    if (d.length < 32) throw invalid('INVALID_VIDEO', 'Truncated MP4 movie header');
    timescale = d.readUInt32BE(20);
    duration = Number(d.readBigUInt64BE(24));
  } else {
    timescale = d.readUInt32BE(12);
    duration = d.readUInt32BE(16);
  }
  if (!timescale || !duration || !Number.isFinite(duration)) throw invalid('UNSUPPORTED_VIDEO', 'Video duration is unknown (fragmented or empty movie)');
  return duration / timescale;
}

/** Copy of a moov box with every user-metadata box (udta/meta/uuid/free) blanked into a zero-filled `free` box. */
export function neutralizeMp4Metadata(moov: Buffer): Buffer {
  const copy = Buffer.from(moov);
  const walk = (start: number, end: number, depth: number) => {
    if (depth > 8) return;
    for (const box of childBoxes(copy, start, end)) {
      if (MP4_METADATA.has(box.type)) blankBox(copy, box);
      else if (MP4_CONTAINERS.has(box.type)) walk(box.start + box.headerSize, box.start + box.size, depth + 1);
    }
  };
  const root = parseBoxHeader(copy.subarray(0, 16), 0, copy.length);
  walk(root.headerSize, root.size, 0);
  return copy;
}

function blankBox(buf: Buffer, box: Mp4Box): void {
  buf.write('free', box.start + 4, 'latin1');
  buf.fill(0, box.start + box.headerSize, box.start + box.size);
}

/** Header of a zero-filled `free` box replacing a top-level metadata box of the same size and header form. */
export function freeBoxHeader(box: Mp4Box): Buffer {
  const h = Buffer.alloc(box.headerSize);
  if (box.headerSize === 16) {
    h.writeUInt32BE(1, 0);
    h.writeBigUInt64BE(BigInt(box.size), 8);
  } else {
    h.writeUInt32BE(box.size, 0);
  }
  h.write('free', 4, 'latin1');
  return h;
}

export function isMp4MetadataBox(type: string): boolean {
  return MP4_METADATA.has(type);
}
