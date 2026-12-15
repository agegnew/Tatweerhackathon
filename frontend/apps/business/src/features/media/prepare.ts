// Client-side preparation before an upload (biz-catalog §4.3). The backend keeps images at their original size (gap
// G4), so phone photos are scaled to 2048 px and re-encoded here: smaller uploads on stall mobile data, the camera's
// rotation applied, and the location metadata dropped (the server strips it again anyway).

const MAX_SIDE = 2048;
const MAX_BYTES = 2 * 1024 * 1024;
const JPEG_QUALITY = 0.85;

function toBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
}

/**
 * The bytes to upload for an image. JPEGs (which may carry a rotation flag) and anything over 2048 px or 2 MB are
 * redrawn as a JPEG. A PNG/WebP that is already small is kept as it is (transparency survives). Falls back to the
 * original file whenever the browser cannot decode or encode it.
 */
export async function prepareImage(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const isJpeg = file.type === 'image/jpeg';
    if (!isJpeg && longest <= MAX_SIDE && file.size <= MAX_BYTES) return file;
    const scale = Math.min(1, MAX_SIDE / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // JPEG has no transparency: paint white first so a transparent PNG does not turn black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await toBlob(canvas);
    if (!blob || blob.size === 0) return file;
    // A rotated JPEG must be re-encoded even if slightly larger; anything else only when it got smaller.
    if (blob.size < file.size || (isJpeg && blob.size <= 10 * 1024 * 1024)) return blob;
    return file;
  } catch {
    return file;
  } finally {
    bitmap.close();
  }
}

/** Duration of a video file in seconds, or null when the browser can't read it (the server checks it anyway). */
export function readVideoDuration(file: File, timeoutMs = 8000): Promise<number | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => finish(null);
    video.src = url;
  });
}

/** A neutral file name for the upload (never the device's file name). */
export function neutralFilename(purpose: string, mimeType: string): string {
  const ext: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
  };
  const kind = mimeType.startsWith('video/') ? 'video' : 'photo';
  return `${purpose}-${kind}.${ext[mimeType] ?? 'bin'}`;
}
