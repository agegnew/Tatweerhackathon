// Photography for businesses and products until merchants upload their own (the API's `media` is empty in the demo).
// These are AI placeholder photos from the approved Figma design, chosen by keyword. Replace them with the
// merchants' real photos before anything public; a business or product that has its own media should win.

export type PhotoKey =
  | 'dates'
  | 'weaving'
  | 'soap'
  | 'coffee'
  | 'dunes'
  | 'honey'
  | 'camel'
  // Licensed photos (docs/PHOTO-CREDITS.md):
  | 'dunebash'
  | 'quad'
  | 'sandboard'
  | 'camelride'
  | 'camelsunset'
  | 'falcon'
  | 'falcon2'
  | 'camp'
  | 'stars'
  | 'bbq'
  | 'luqaimat'
  | 'machboos'
  | 'harees'
  | 'karak'
  | 'chebab'
  | 'spices'
  | 'sadu'
  | 'incense';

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
  'demo-heritage-workshop': { photo: 'incense', ar: 'فخار مزيرعة' },
  'demo-dune-crafts': { photo: 'weaving', ar: 'نسيج المريب' },
  'moreeb-dune-rides': { photo: 'dunebash', ar: 'رحلات كثبان المريب' },
  'liwa-camel-treks': { photo: 'camelsunset', ar: 'رحلات الهجن في ليوا' },
  'al-dhafra-falconry': { photo: 'falcon', ar: 'صقارة الظفرة' },
  'umm-saeed-s-kitchen': { photo: 'machboos', ar: 'مطبخ أم سعيد' },
  'liwa-karak-corner': { photo: 'karak', ar: 'ركن كرك ليوا' },
  'moreeb-star-camp': { photo: 'camp', ar: 'مخيم نجوم المريب' },
};

// Most specific first: "Camel milk soap" is soap, "Sunset camel trek" is the sunset photo.
const KEYWORDS: [RegExp, PhotoKey][] = [
  [/soap|صابون/i, 'soap'],
  [/sunset|trek|غروب/i, 'camelsunset'],
  [/camel milk|حليب نوق|حليب النوق/i, 'camel'],
  [/camel|هجن|جمل/i, 'camelride'],
  [/quad|دراجة رملية/i, 'quad'],
  [/sandboard|تزلج/i, 'sandboard'],
  [/dunes? print|لوحة/i, 'dunes'],
  [/dune|4x4|كثبان/i, 'dunebash'],
  [/flying|show|طيران/i, 'falcon2'],
  [/falcon|صقر|صقارة/i, 'falcon'],
  [/stargaz|star|نجوم/i, 'stars'],
  [/grill|bbq|barbecue|مشويات/i, 'bbq'],
  [/camp|مخيم/i, 'camp'],
  [/luqaimat|لقيمات/i, 'luqaimat'],
  [/machboos|kabsa|مجبوس/i, 'machboos'],
  [/harees|هريس/i, 'harees'],
  [/karak|\btea\b|كرك|شاي/i, 'karak'],
  [/chebab|pancake|جباب/i, 'chebab'],
  [/kitchen|مطبخ/i, 'machboos'],
  [/bookmark|frond|سعف/i, 'weaving'],
  [/honey/i, 'honey'],
  [/saffron|cardamom|spice|زعفران|بهار/i, 'spices'],
  [/date|palm|khalas|tamr/i, 'dates'],
  [/coffee|gahwa|qahwa|roast/i, 'coffee'],
  [/oil|perfume|oud/i, 'soap'],
  [/incense|burner|bukhoor|bakhoor|مبخرة/i, 'incense'],
  [/sadu|coaster|pouch|سدو/i, 'sadu'],
  [/wove|weav|basket|bookmark|print|pottery|craft|heritage|clay/i, 'weaving'],
  [/farm/i, 'camel'],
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
