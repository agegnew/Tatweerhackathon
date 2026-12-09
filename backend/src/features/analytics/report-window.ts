import { z } from 'zod';

/** Longest period one report may cover, so every report stays a bounded aggregate (BE-034). */
export const MAX_REPORT_DAYS = 366;
const DAY_MS = 86_400_000;

/**
 * Query of getMerchantReports / getRegionalReports: ISO-8601 instants (openapi `format: date-time`),
 * `from` inclusive and `to` exclusive. Unknown parameters are rejected like every other input.
 */
export const ReportQuery = z
  .strictObject({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .transform((q) => ({ from: new Date(q.from), to: new Date(q.to) }))
  .refine((w) => w.to.getTime() > w.from.getTime(), { message: 'to must be after from', path: ['to'] })
  .refine((w) => w.to.getTime() - w.from.getTime() <= MAX_REPORT_DAYS * DAY_MS, {
    message: `The period may not exceed ${MAX_REPORT_DAYS} days`,
    path: ['to'],
  });

export type ReportWindow = z.output<typeof ReportQuery>;
