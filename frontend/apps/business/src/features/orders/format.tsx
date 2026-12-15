import { Fragment } from 'react';
// Small display helpers shared by Orders, Sell and Counter.

/** "Demo Dates pack — Dates pack" → "Demo Dates pack" when the variant only repeats the product (server line names). */
export function shortLineName(name: string): string {
  const parts = name.split(' — ');
  if (parts.length === 2 && parts[0].toLocaleLowerCase().includes(parts[1].toLocaleLowerCase())) return parts[0];
  return name;
}

/** First 8 characters of an id, as a support reference ("Reference: 1a2b3c4d"). */
export const shortRef = (id: string) => id.replace(/-/g, '').slice(0, 8);

/** The first item lines, each isolated (an Arabic product name next to an English variant keeps its order and its ×N). */
export function ItemLines({ names, locale }: { names: string[]; locale: 'en' | 'ar' }) {
  const sep = locale === 'ar' ? '، ' : ', ';
  return names.map((n, i) => (
    <Fragment key={i}>
      {i > 0 && sep}
      <bdi>{n}</bdi>
    </Fragment>
  ));
}
