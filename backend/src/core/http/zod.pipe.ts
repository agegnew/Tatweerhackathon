import { PipeTransform } from '@nestjs/common';
import { z, ZodType } from 'zod';
import { Errors } from './errors';

/**
 * Validates and narrows request input. Object schemas should be `z.strictObject` so unknown fields
 * are rejected (12-API-SPECIFICATION §1). Usage: `@Body(new ZodPipe(Schema)) body: z.infer<typeof Schema>`.
 */
export class ZodPipe<T extends ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) {
      throw Errors.validation(
        'Request validation failed',
        result.error.issues.slice(0, 50).map((i) => ({ field: i.path.join('.'), code: i.code, message: i.message })),
      );
    }
    return result.data;
  }
}

/** Common reusable field schemas. */
export const zUuid = z.uuid();
export const zMinor = z.number().int().min(0).max(9_000_000_000_000);
export const zLocale = z.enum(['en', 'ar']);
/** Query-string integers arrive as strings. */
export const zQueryInt = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
