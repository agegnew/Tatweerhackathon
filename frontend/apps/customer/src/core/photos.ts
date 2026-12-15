// Photography for businesses and products until merchants upload their own (the API's `media` is empty in the demo).
// These are AI placeholder photos from the approved Figma design, chosen by keyword. Replace them with the
// merchants' real photos before anything public; a business or product that has its own media should win.

export type PhotoKey = 'dates' | 'weaving' | 'soap' | 'coffee' | 'dunes' | 'honey' | 'camel';

export function photoUrl(key: PhotoKey, size: 'sm' | 'lg' = 'lg'): string {
  return `/photos/${key}${size === 'sm' ? '-sm' : ''}.jpg`;
}

/** The map's first frame while satellite tiles load: a render of the Liwa oasis from the same imagery. */
export const MAP_POSTER = '/photos/liwa-oasis.jpg';

interface DemoBusiness {
  photo: PhotoKey;
  /** Arabic name for the demo merchants, which were seeded with English only. */
  ar: string;
}

const DEMO_BUSINESSES: Record<string, DemoBusiness> = {
  'demo-palm-pantry': { photo: 'dates', ar: 'تمور الحمراء' },
  'demo-oasis-roastery': { photo: 'coffee', ar: 'قهوة ليوا' },
  'demo-heritage-workshop': { photo: 'weaving', ar: 'فخار مزيرعة' },
  'demo-dune-crafts': { photo: 'weaving', ar: 'نسيج المريب' },
};

const KEYWORDS: [RegExp, PhotoKey][] = [
  [/honey/i, 'honey'],
  [/date|palm|khalas|tamr/i, 'dates'],
  [/coffee|gahwa|qahwa|roast|spice|cardamom/i, 'coffee'],
  [/soap|oil|perfume|oud/i, 'soap'],
  [/wove|weav|sadu|coaster|pouch|basket|bookmark|print|pottery|craft|heritage|clay|incense/i, 'weaving'],
  [/camel|farm/i, 'camel'],
];

function byKeyword(text: string): PhotoKey | undefined {
  return KEYWORDS.find(([re]) => re.test(text))?.[1];
}

export function businessPhoto(b: { slug?: string; name?: { en?: string } | string } | undefined): PhotoKey {
  if (!b) return 'dunes';
  const demo = b.slug ? DEMO_BUSINESSES[b.slug] : undefined;
  if (demo) return demo.photo;
  const name = typeof b.name === 'string' ? b.name : (b.name?.en ?? '');
  return byKeyword(name) ?? 'dunes';
}

export function businessArabic(b: { slug?: string; name?: { ar?: string } | string } | undefined): string {
  if (!b) return '';
  if (typeof b.name === 'object' && b.name?.ar) return b.name.ar;
  return (b.slug && DEMO_BUSINESSES[b.slug]?.ar) || '';
}

export function productPhoto(name: string, fallback: PhotoKey = 'dunes'): PhotoKey {
  return byKeyword(name) ?? fallback;
}
