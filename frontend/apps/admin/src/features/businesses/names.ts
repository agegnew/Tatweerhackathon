// Business names the admin has already seen (queue, public list, detail), so help requests and audit-derived rows
// can show a name instead of an id. In memory only; a fresh tab falls back to "Business …123456".
import type { LocalizedText } from '@liwa/api-client';

const names = new Map<string, LocalizedText>();

export function rememberBusinesses(list: ReadonlyArray<{ id: string; name: LocalizedText } | undefined | null>): void {
  for (const b of list) if (b?.id && b.name) names.set(b.id, b.name);
}

export function knownBusinessName(id: string | null | undefined): LocalizedText | undefined {
  return id ? names.get(id) : undefined;
}
