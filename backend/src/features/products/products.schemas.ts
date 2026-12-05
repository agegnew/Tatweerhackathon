import { z } from 'zod';
import { zMinor } from '../../core/http/zod.pipe';

export const LocalizedText = z.strictObject({
  en: z.string().trim().min(1).max(4000),
  ar: z.string().max(4000).optional(),
});

/** Bounded free-form attributes (JSONB is bounded metadata, not a substitute for relations — 11 §1). */
export const Attributes = z
  .record(z.string().min(1).max(100), z.unknown())
  .refine((v) => Object.keys(v).length <= 50, 'attributes may have at most 50 keys')
  .refine((v) => JSON.stringify(v).length <= 8000, 'attributes are too large');

export const ProductStatus = z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']);

/** OpenAPI ProductInput (create and full-field PATCH; omitted optional fields stay unchanged on update). */
export const ProductInput = z.strictObject({
  name: LocalizedText,
  description: LocalizedText.optional(),
  category: z.string().trim().min(1).max(100),
  attributes: Attributes.optional(),
  mediaIds: z
    .array(z.uuid())
    .max(12)
    .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, 'mediaIds must be unique')
    .optional(),
  status: ProductStatus.optional(),
});
export type ProductInputDto = z.infer<typeof ProductInput>;

/**
 * OpenAPI VariantInput. `active` is typed `const: true` in openapi.yaml only because the generator reused
 * the `openNow` query anchor; updateVariant is documented as "change future SKU pricing and availability",
 * so `false` (deactivate) is accepted here.
 */
export const VariantInput = z.strictObject({
  sku: z.string().trim().min(1).max(100),
  label: z.string().max(200),
  priceMinor: zMinor,
  currency: z.literal('AED'),
  unit: z.string().trim().min(1).max(50),
  taxCode: z.string().max(100).optional(),
  attributes: Attributes.optional(),
  active: z.boolean().optional(),
});
export type VariantInputDto = z.infer<typeof VariantInput>;

export const PageQuery = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQueryDto = z.infer<typeof PageQuery>;
