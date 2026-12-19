import { z } from 'zod';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !CONTROL_CHARS.test(s), 'Use one line of plain text');

const localized = (max: number) => z.strictObject({ en: line(max), ar: line(max).optional() });

/** What a shop may write itself. A recording is added by the team, so it is not accepted here. */
export const MakerNoteInputSchema = z.strictObject({ speaker: localized(80), message: localized(280) });
export type MakerNoteInput = z.infer<typeof MakerNoteInputSchema>;

export interface MakerNoteDto {
  speaker: { en: string; ar?: string };
  message: { en: string; ar?: string };
  /** `sample` is true until it is the family's own voice, and the page says so. */
  voice: { url: string; seconds: number; sample: boolean } | null;
}
