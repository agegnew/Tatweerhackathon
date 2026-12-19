// The picture people send after the trip: 1080x1920, drawn here in the browser from our own photo and our own stamps.
// Never on it: prices, dates or the visitor's name. No map either, so no map licence travels with it.
import { photoUrl } from '@/core/photos';
import { drawSeal, type Seal } from './seal';

const WIDTH = 1080;
const HEIGHT = 1920;

/** Where the stamps sit, by how many there are: over the sky and the sand, clear of the palms. */
const PLACES: Record<number, [x: number, y: number, r: number][]> = {
  2: [[320, 560, 215], [765, 640, 215]],
  3: [[300, 470, 195], [775, 520, 195], [520, 880, 195]],
  4: [[300, 450, 180], [765, 490, 180], [320, 850, 180], [775, 890, 180]],
  5: [[215, 450, 160], [555, 400, 160], [880, 480, 160], [375, 790, 160], [720, 815, 160]],
  6: [[210, 440, 152], [545, 400, 152], [875, 460, 152], [215, 780, 152], [550, 745, 152], [870, 800, 152]],
  7: [[370, 385, 142], [700, 400, 142], [200, 655, 142], [540, 690, 142], [870, 670, 142], [365, 955, 142], [705, 970, 142]],
  8: [[210, 395, 142], [545, 370, 142], [875, 410, 142], [370, 665, 142], [710, 680, 142], [205, 950, 142], [540, 975, 142], [870, 960, 142]],
};
export const MAX_SEALS = 8;
const TILTS = [-9, 6, -5, 8, -7, 5, -8, 7];

export interface ShareCardWords {
  title: string;
  /** "8 stops in Liwa". */
  headline: string;
  /** "Over 2 days", only when it was more than one. */
  under: string;
  rtl: boolean;
  /** CSS font family for the reader's language. */
  font: string;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** The fonts are downloaded only for letters the page shows, so ask for the ones this picture needs. */
export function loadFont(font: string, letters: string): Promise<unknown> {
  return document.fonts.load(`600 40px ${font}`, letters).catch(() => undefined);
}

/** The finished picture, or null when the browser cannot draw it. */
export async function drawShareCard(seals: readonly Seal[], words: ShareCardWords): Promise<File | null> {
  const letters = [words.title, words.headline, words.under, ...seals.flatMap((s) => [s.name, s.under])].join(' ');
  const [photo] = await Promise.all([loadImage(photoUrl('dunes')), loadFont(words.font, letters)]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#d98a3d';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (photo) {
    const scale = Math.max(WIDTH / photo.naturalWidth, HEIGHT / photo.naturalHeight);
    ctx.drawImage(photo, (WIDTH - photo.naturalWidth * scale) / 2, (HEIGHT - photo.naturalHeight * scale) / 2, photo.naturalWidth * scale, photo.naturalHeight * scale);
  }
  const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  shade.addColorStop(0, 'rgba(43, 22, 6, 0.42)');
  shade.addColorStop(0.16, 'rgba(43, 22, 6, 0)');
  shade.addColorStop(0.6, 'rgba(43, 22, 6, 0)');
  shade.addColorStop(0.84, 'rgba(26, 14, 5, 0.78)');
  shade.addColorStop(1, 'rgba(20, 11, 4, 0.94)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const places = PLACES[Math.min(MAX_SEALS, Math.max(2, seals.length))];
  ctx.direction = words.rtl ? 'rtl' : 'ltr';
  seals.slice(0, places.length).forEach((seal, i) => {
    // The first stop is where the reader starts: on the right in Arabic.
    const [x, y, r] = places[i];
    drawSeal(ctx, seal, { x: words.rtl ? WIDTH - x : x, y, r, tilt: TILTS[i], ink: i }, words.font);
  });

  const edge = words.rtl ? WIDTH - 84 : 84;
  ctx.textAlign = words.rtl ? 'right' : 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 58px ${words.font}`;
  ctx.fillText(words.title, edge, 172);
  let size = 136;
  do {
    size -= 4;
    ctx.font = `600 ${size}px ${words.font}`;
  } while (ctx.measureText(words.headline).width > WIDTH - 168 && size > 60);
  ctx.fillText(words.headline, edge, 1670);
  ctx.globalAlpha = 0.9;
  ctx.font = `500 52px ${words.font}`;
  ctx.fillText(words.under, edge, 1764);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return blob && new File([blob], 'my-liwa.jpg', { type: 'image/jpeg' });
}
