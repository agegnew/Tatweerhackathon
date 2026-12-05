import { types } from 'pg';

let installed = false;

/**
 * Money columns are bigint fils (BR-002). Values stay far below 2^53, so parse int8 to number;
 * reject anything unsafe rather than silently losing precision. `date` stays a 'YYYY-MM-DD' string
 * so local calendar days are never shifted by the process timezone (BR-003).
 */
export function installPgTypeParsers(): void {
  if (installed) return;
  installed = true;
  types.setTypeParser(20, (v: string) => {
    const n = Number(v);
    if (!Number.isSafeInteger(n)) throw new Error(`int8 value ${v} exceeds safe integer range`);
    return n;
  });
  types.setTypeParser(1082, (v: string) => v);
}
