import { makeJpeg, makeMp4, makePdf, makePng, makeWebp, PLANTED_GPS } from '../../../tests/support/factories/media';
import {
  ContentRejected,
  exifOrientation,
  inspectPdf,
  mp4DurationSeconds,
  neutralizeMp4Metadata,
  sanitizeImage,
  scanMp4TopLevel,
  sniffContent,
} from './inspection';
import { assertSafeObjectKey, derivativeObjectKey, originalObjectKey } from './object-keys';

const has = (buf: Buffer, text: string) => buf.includes(Buffer.from(text, 'latin1'));

function expectRejected(fn: () => unknown, verdict: 'REJECTED' | 'QUARANTINED', code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ContentRejected);
    expect((err as ContentRejected).verdict).toBe(verdict);
    if (code) expect((err as ContentRejected).code).toBe(code);
    return;
  }
  throw new Error('expected ContentRejected');
}

describe('BE-008 content inspection (core/storage)', () => {
  it('identifies content by magic bytes, not by name or declared type', () => {
    expect(sniffContent(makePng())).toEqual({ mime: 'image/png', ext: 'png' });
    expect(sniffContent(makeJpeg())).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
    expect(sniffContent(makeWebp())).toEqual({ mime: 'image/webp', ext: 'webp' });
    expect(sniffContent(makeMp4())?.mime).toBe('video/mp4');
    expect(sniffContent(makeMp4({ brand: 'qt  ' }))?.mime).toBe('video/quicktime');
    expect(sniffContent(makeMp4({ brand: 'heic' }))?.mime).toBe('image/heic');
    expect(sniffContent(makePdf())?.mime).toBe('application/pdf');
    expect(sniffContent(Buffer.from('﻿  <svg onload="alert(1)"></svg>'))?.mime).toBe('text/html');
    expect(sniffContent(Buffer.from('<!doctype html><script>x</script>'))?.mime).toBe('text/html');
    expect(sniffContent(Buffer.from('MZ\x90\x00'))?.mime).toBe('application/x-msdownload');
    expect(sniffContent(Buffer.from('just some text'))).toBeNull();
  });

  it('JPEG: strips EXIF/GPS, IPTC, comments and trailing payloads but keeps orientation', () => {
    const original = makeJpeg({ width: 640, height: 480, orientation: 6, gps: true, trailing: Buffer.from('<html>polyglot</html>') });
    expect(has(original, PLANTED_GPS)).toBe(true);
    const clean = sanitizeImage(original, 'image/jpeg');
    expect(clean).toMatchObject({ width: 640, height: 480 });
    expect(has(clean.data, PLANTED_GPS)).toBe(false);
    expect(has(clean.data, 'polyglot')).toBe(false);
    expect(clean.data.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    const app1 = clean.data.indexOf(Buffer.from([0xff, 0xe1]));
    expect(app1).toBeGreaterThan(0);
    expect(exifOrientation(clean.data.subarray(app1 + 4, app1 + 4 + clean.data.readUInt16BE(app1 + 2) - 2))).toBe(6);
    // Entropy-coded data (with byte stuffing and restart markers) is preserved byte-for-byte.
    expect(clean.data.includes(Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78, 0x9a]))).toBe(true);
  });

  it('JPEG without EXIF orientation gets no EXIF segment; truncated JPEG is rejected', () => {
    const clean = sanitizeImage(makeJpeg(), 'image/jpeg');
    expect(clean.data.indexOf(Buffer.from([0xff, 0xe1]))).toBe(-1);
    expectRejected(() => sanitizeImage(makeJpeg({ noEoi: true }), 'image/jpeg'), 'REJECTED', 'INVALID_IMAGE');
    expectRejected(() => sanitizeImage(makePng(), 'image/jpeg'), 'REJECTED', 'INVALID_IMAGE');
  });

  it('PNG: verifies CRCs, drops text chunks and data after IEND', () => {
    const original = makePng({ width: 3, height: 2, text: PLANTED_GPS, trailing: Buffer.from('PK\x03\x04zip-payload') });
    const clean = sanitizeImage(original, 'image/png');
    expect(clean).toMatchObject({ width: 3, height: 2 });
    expect(has(clean.data, PLANTED_GPS)).toBe(false);
    expect(has(clean.data, 'zip-payload')).toBe(false);
    expect(has(clean.data, 'IEND')).toBe(true);
    expectRejected(() => sanitizeImage(makePng({ corruptCrc: true }), 'image/png'), 'REJECTED', 'INVALID_IMAGE');
  });

  it('WebP: drops EXIF/XMP chunks and clears the VP8X metadata flags', () => {
    const clean = sanitizeImage(makeWebp({ width: 5, height: 7, gps: true }), 'image/webp');
    expect(clean).toMatchObject({ width: 5, height: 7 });
    expect(has(clean.data, PLANTED_GPS)).toBe(false);
    expect(clean.data[20] & 0x0c).toBe(0);
    expect(clean.data.readUInt32LE(4)).toBe(clean.data.length - 8);
  });

  it('PDF: requires a trailer and quarantines script/launch content (including #-escaped names)', () => {
    expect(() => inspectPdf(makePdf())).not.toThrow();
    expectRejected(() => inspectPdf(makePdf({ truncated: true })), 'REJECTED', 'INVALID_DOCUMENT');
    expectRejected(() => inspectPdf(makePdf({ javascript: true })), 'QUARANTINED', 'ACTIVE_CONTENT');
    expectRejected(() => inspectPdf(makePdf({ obfuscatedJs: true })), 'QUARANTINED', 'ACTIVE_CONTENT');
  });

  it('MP4: reads duration from mvhd and blanks metadata boxes without changing box sizes', async () => {
    const file = makeMp4({ durationSeconds: 12.5, gps: true });
    const boxes = await scanMp4TopLevel(async (s, e) => file.subarray(s, e), file.length);
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat', 'uuid']);
    const moovBox = boxes[1];
    const moov = file.subarray(moovBox.start, moovBox.start + moovBox.size);
    expect(mp4DurationSeconds(moov)).toBeCloseTo(12.5);
    expect(has(moov, PLANTED_GPS)).toBe(true);
    const clean = neutralizeMp4Metadata(moov);
    expect(clean.length).toBe(moov.length);
    expect(has(clean, PLANTED_GPS)).toBe(false);
    expect(mp4DurationSeconds(clean)).toBeCloseTo(12.5);
    await expect(scanMp4TopLevel(async (s, e) => makePng().subarray(s, e), makePng().length)).rejects.toBeInstanceOf(ContentRejected);
  });

  it('object keys are server-generated and reject traversal', () => {
    const asset = '6f1c2b8e-6a51-4c55-9d8c-0a1b2c3d4e5f';
    expect(originalObjectKey({ businessId: '0b8f7a1e-1111-4222-8333-944455566677' }, asset)).toBe(
      `originals/b-0b8f7a1e-1111-4222-8333-944455566677/${asset}`,
    );
    expect(derivativeObjectKey(asset, 'png')).toMatch(new RegExp(`^public/${asset}/[0-9a-f]{32}\\.png$`));
    expect(() => assertSafeObjectKey('originals/b-x/../../etc/passwd')).toThrow();
    expect(() => assertSafeObjectKey(`public/${asset}/../../secret.png`)).toThrow();
  });
});
