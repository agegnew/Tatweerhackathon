// How stickers fill A4 paper: 3 across, 4 down, the same product together so a sheet is easy to cut and sort.

export const PER_ROW = 3;
export const PER_SHEET = 12;
/** Most stickers of one product in one print. */
export const MAX_EACH = 60;

/** Ids repeated as often as asked, split into sheets. A product without a count gets one row. */
export function toSheets(ids: readonly string[], counts: Readonly<Record<string, number>>): string[][] {
  const all = ids.flatMap((id) => Array<string>(countOf(id, counts)).fill(id));
  const sheets: string[][] = [];
  for (let i = 0; i < all.length; i += PER_SHEET) sheets.push(all.slice(i, i + PER_SHEET));
  return sheets;
}

export function countOf(id: string, counts: Readonly<Record<string, number>>): number {
  return Math.min(MAX_EACH, Math.max(0, counts[id] ?? PER_ROW));
}

/** The message is one line of plain text on the server: line breaks and double spaces from typing become one space. */
export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
