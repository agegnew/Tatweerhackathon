import { Injectable } from '@nestjs/common';
import { Db, Row } from '../../core/database/db';
import { assertVersion } from '../../core/http/etag';
import { Errors } from '../../core/http/errors';
import { Cursor, decodeCursor, paginate } from '../../core/http/pagination';
import { DomainEvent } from '../../core/messaging/outbox.types';
import { Actor } from '../../core/security/actor';
import { InventoryService, pgCode } from '../inventory/inventory.service';
import { MediaService, PublicMediaDto } from '../media/media.service';
import { AccessService, isUuid } from '../memberships/access.service';
import { PageQueryDto, ProductInputDto, VariantInputDto } from './products.schemas';

type ProductStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
type Localized = { en: string; ar?: string };

export interface VariantDto {
  id: string;
  businessId: string;
  productId: string;
  sku: string;
  label: string;
  priceMinor: number;
  currency: 'AED';
  unit: string;
  taxCode?: string;
  attributes: Record<string, unknown>;
  active: boolean;
  version: number;
  availableQuantity?: number;
}

export interface ProductDto {
  id: string;
  businessId: string;
  name: Localized;
  description?: Localized;
  category: string;
  attributes: Record<string, unknown>;
  mediaIds: string[];
  status: ProductStatus;
  variants: VariantDto[];
  version: number;
  media: Array<Omit<PublicMediaDto, 'altText'> & { altText: Localized }>;
  /**
   * Managed reads only (catalog, create/update responses): a regional moderation HIDE in force, with its reason, or
   * null. A hidden product is absent from every public read whatever its status. Public reads omit the field.
   */
  moderation?: { hidden: true; reason: string } | null;
}

/** Read model for the checkout quote engine (current catalog data; the caller snapshots it). */
export interface SellableVariant {
  variantId: string;
  productId: string;
  sku: string;
  label: string;
  productNameEn: string;
  productNameAr: string | null;
  unitPriceMinor: number;
  taxCode: string | null;
  unit: string;
  /**
   * Whether this option can be sold now: the variant is active AND its product is not hidden by a regional moderation
   * decision (A11). Quote/box/reservation callers refuse `active: false`, so a hidden product cannot be bought.
   */
  active: boolean;
  /** The product is hidden by a moderation decision (overlay; `productStatus` stays the merchant's own). */
  moderationHidden: boolean;
  productStatus: ProductStatus;
  variantVersion: number;
}

type View = 'managed' | 'public';

/**
 * Seller-owned catalog (BE-006). Every managed query is scoped by business_id after AccessService checks
 * (non-members 404, missing permission 403). Edits use optimistic concurrency (If-Match → 412) and bump
 * `version`. Products are archived, never deleted, so historical checkout/order lines keep resolving; this
 * feature never reads or writes checkout snapshots, so price edits only affect future quotes (BR-004).
 *
 * Public projections (listProducts/getProduct) read `businesses.status` directly (documented read-only
 * cross-feature projection): only VERIFIED businesses, ACTIVE products and active variants, approved media.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly db: Db,
    private readonly access: AccessService,
    private readonly media: MediaService,
    private readonly inventory: InventoryService,
  ) {}

  // --------------------------------------------------------------------------------------------- public

  async listPublic(businessId: string, query: PageQueryDto): Promise<{ items: ProductDto[]; nextCursor: string | null }> {
    if (!isUuid(businessId)) throw Errors.notFound('Business not found');
    const business = await this.db.maybeOne(`SELECT id FROM businesses WHERE id = $1 AND status = 'VERIFIED'`, [businessId]);
    if (!business) throw Errors.notFound('Business not found');
    return this.page(businessId, query, 'public');
  }

  async getPublic(productId: string): Promise<ProductDto> {
    if (!isUuid(productId)) throw Errors.notFound('Product not found');
    const row = await this.db.maybeOne(
      `SELECT p.* FROM products p JOIN businesses b ON b.id = p.business_id
        WHERE p.id = $1 AND p.status = 'ACTIVE' AND NOT p.moderation_hidden AND b.status = 'VERIFIED'
          AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active)`,
      [productId],
    );
    if (!row) throw Errors.notFound('Product not found');
    return (await this.hydrate([row], 'public'))[0];
  }

  // --------------------------------------------------------------------------------------------- managed reads

  async listManaged(actor: Actor, businessId: string, query: PageQueryDto) {
    const access = await this.access.requireBusiness(actor, businessId, 'products.read');
    return this.page(access.businessId, query, 'managed');
  }

  async getManaged(actor: Actor, businessId: string, productId: string): Promise<ProductDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.read');
    return this.loadManaged(access.businessId, productId);
  }

  // --------------------------------------------------------------------------------------------- commands

  async create(actor: Actor, businessId: string, input: ProductInputDto): Promise<ProductDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.write');
    const status = input.status ?? 'DRAFT';
    if (status === 'ARCHIVED') {
      throw Errors.unprocessable('INVALID_STATUS_TRANSITION', 'A new product starts as DRAFT or ACTIVE', [{ field: 'status' }]);
    }
    if (status === 'ACTIVE') {
      this.access.requireOperational(access);
      // A product is created without options, so it cannot go on sale yet: add a price option, then publish.
      throw noActiveVariants();
    }
    return this.db.transaction(async () => {
      if (input.mediaIds?.length) await this.media.requireAttachable(access.businessId, input.mediaIds);
      const row = await this.db.one<{ id: string }>(
        `INSERT INTO products(business_id, name_en, name_ar, description_en, description_ar, category, status, attributes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          access.businessId,
          input.name.en,
          input.name.ar || null,
          input.description?.en ?? '',
          input.description?.ar || null,
          input.category,
          status,
          JSON.stringify(input.attributes ?? {}),
        ],
      );
      if (input.mediaIds?.length) await this.replaceMedia(row.id, input.mediaIds);
      return this.loadManaged(access.businessId, row.id);
    });
  }

  /** Full-field update with If-Match. Publishing (→ ACTIVE) requires a verified, operational business (BR-008). */
  async update(actor: Actor, businessId: string, productId: string, expectedVersion: number, input: ProductInputDto): Promise<ProductDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.write');
    if (!isUuid(productId)) throw Errors.notFound('Product not found');
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM products WHERE id = $1 AND business_id = $2 FOR UPDATE`, [productId, access.businessId]);
      if (!row) throw Errors.notFound('Product not found');
      assertVersion(expectedVersion, row.version);
      const status: ProductStatus = input.status ?? row.status;
      if (status === 'ACTIVE' && row.status !== 'ACTIVE') {
        this.access.requireOperational(access);
        // Publishing needs at least one active price option, or the product would read "on sale" yet stay invisible.
        const sellable = await this.db.maybeOne(`SELECT 1 FROM product_variants WHERE product_id = $1 AND business_id = $2 AND active LIMIT 1`, [
          row.id,
          access.businessId,
        ]);
        if (!sellable) throw noActiveVariants();
      }
      if (input.mediaIds) {
        await this.media.requireAttachable(access.businessId, input.mediaIds);
        await this.replaceMedia(row.id, input.mediaIds);
      }
      await this.db.exec(
        `UPDATE products SET name_en = $3, name_ar = $4, description_en = $5, description_ar = $6, category = $7, status = $8,
                attributes = $9, version = version + 1, updated_at = now()
          WHERE id = $1 AND business_id = $2`,
        [
          row.id,
          access.businessId,
          input.name.en,
          input.name.ar || null,
          input.description ? input.description.en : row.description_en,
          input.description ? input.description.ar || null : row.description_ar,
          input.category,
          status,
          JSON.stringify(input.attributes ?? row.attributes ?? {}),
        ],
      );
      return this.loadManaged(access.businessId, row.id);
    });
  }

  async createVariant(actor: Actor, businessId: string, productId: string, input: VariantInputDto): Promise<VariantDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.write');
    if (!isUuid(productId)) throw Errors.notFound('Product not found');
    return this.db.transaction(async () => {
      const product = await this.db.maybeOne(`SELECT id, status FROM products WHERE id = $1 AND business_id = $2 FOR SHARE`, [
        productId,
        access.businessId,
      ]);
      if (!product) throw Errors.notFound('Product not found');
      if (product.status === 'ARCHIVED') throw Errors.unprocessable('PRODUCT_ARCHIVED', 'Restore the product before adding variants');
      await this.assertSkuFree(access.businessId, input.sku, null);
      const row = await this.insertOrConflict(() =>
        this.db.one(
          `INSERT INTO product_variants(business_id, product_id, sku, label, price_minor, currency, tax_code, unit, attributes, active)
           VALUES ($1,$2,$3,$4,$5,'AED',$6,$7,$8,$9) RETURNING *`,
          [
            access.businessId,
            product.id,
            input.sku,
            input.label,
            input.priceMinor,
            input.taxCode || null,
            input.unit,
            JSON.stringify(input.attributes ?? {}),
            input.active ?? true,
          ],
        ),
      );
      return toVariantDto(row);
    });
  }

  /**
   * updateVariant — `products.price.write` (x-permission) for price and availability. Changing descriptive SKU
   * fields (sku/label/unit/taxCode/attributes) additionally requires `products.write` (03 §3 matrix).
   * Only the variant row changes: open checkouts keep their immutable line snapshots (BR-004, T-006).
   */
  async updateVariant(actor: Actor, businessId: string, variantId: string, expectedVersion: number, input: VariantInputDto): Promise<VariantDto> {
    const access = await this.access.requireBusiness(actor, businessId, 'products.price.write');
    if (!isUuid(variantId)) throw Errors.notFound('Variant not found');
    return this.db.transaction(async () => {
      const row = await this.db.maybeOne(`SELECT * FROM product_variants WHERE id = $1 AND business_id = $2 FOR UPDATE`, [
        variantId,
        access.businessId,
      ]);
      if (!row) throw Errors.notFound('Variant not found');
      assertVersion(expectedVersion, row.version);
      const next = {
        sku: input.sku,
        label: input.label,
        unit: input.unit,
        taxCode: input.taxCode !== undefined ? input.taxCode || null : row.tax_code,
        attributes: input.attributes ?? row.attributes ?? {},
      };
      const descriptiveChange =
        next.sku !== row.sku ||
        next.label !== row.label ||
        next.unit !== row.unit ||
        next.taxCode !== row.tax_code ||
        canonicalJson(next.attributes) !== canonicalJson(row.attributes ?? {});
      if (descriptiveChange && !access.permissions.has('products.write')) {
        throw Errors.forbidden('Changing SKU, label, unit, tax code or attributes requires products.write');
      }
      if (next.sku !== row.sku) await this.assertSkuFree(access.businessId, next.sku, row.id);
      const updated = await this.insertOrConflict(() =>
        this.db.one(
          `UPDATE product_variants SET sku = $3, label = $4, price_minor = $5, tax_code = $6, unit = $7, attributes = $8, active = $9,
                  version = version + 1, updated_at = now()
            WHERE id = $1 AND business_id = $2 RETURNING *`,
          [
            row.id,
            access.businessId,
            next.sku,
            next.label,
            input.priceMinor,
            next.taxCode,
            next.unit,
            JSON.stringify(next.attributes),
            input.active ?? row.active,
          ],
        ),
      );
      return toVariantDto(updated);
    });
  }

  // --------------------------------------------------------------------------------------------- async inputs

  /**
   * `moderation.decided` consumer (resourceType PRODUCT). HIDE/RESTORE apply only when newer than the last applied
   * decision (event occurredAt) and only to a product whose business is in the decision's region; DISMISS changes
   * nothing. Moderation is an overlay: it never changes the merchant's status or bumps the product version, RESTORE
   * never republishes a product the merchant took off sale, and publishing again cannot clear a HIDE.
   */
  async applyModerationDecision(event: DomainEvent): Promise<void> {
    const p = event.payload as { reportId?: unknown; resourceType?: unknown; resourceId?: unknown; decision?: unknown; regionId?: unknown; reason?: unknown };
    if (p.resourceType !== 'PRODUCT' || !isUuid(p.resourceId) || !isUuid(p.regionId)) return;
    const decision = typeof p.decision === 'string' ? p.decision.trim().toUpperCase() : '';
    const decidedAt = event.occurredAt;
    if (decision === 'HIDE') {
      const reason =
        typeof p.reason === 'string' && p.reason.trim()
          ? p.reason.trim().slice(0, 2000)
          : `Hidden by moderation decision${isUuid(p.reportId) ? ` (report ${p.reportId})` : ''}`;
      await this.db.exec(
        `UPDATE products pr SET moderation_hidden = true, moderation_reason = $3, moderated_at = $4::timestamptz, updated_at = now()
           FROM businesses b
          WHERE pr.id = $1 AND b.id = pr.business_id AND b.region_id = $2
            AND (pr.moderated_at IS NULL OR pr.moderated_at < $4::timestamptz)`,
        [p.resourceId, p.regionId, reason, decidedAt],
      );
    } else if (decision === 'RESTORE') {
      await this.db.exec(
        `UPDATE products pr SET moderation_hidden = false, moderation_reason = NULL, moderated_at = $3::timestamptz, updated_at = now()
           FROM businesses b
          WHERE pr.id = $1 AND b.id = pr.business_id AND b.region_id = $2
            AND (pr.moderated_at IS NULL OR pr.moderated_at < $3::timestamptz)`,
        [p.resourceId, p.regionId, decidedAt],
      );
    }
  }

  // --------------------------------------------------------------------------------------------- exported read

  /**
   * Current catalog facts for the checkout quote engine. Only variants of `businessId` are returned (others,
   * unknown or malformed ids are omitted, so the caller can detect them). Callers must still check
   * `active`/`productStatus` and snapshot what they price.
   */
  async getSellableVariants(businessId: string, variantIds: string[]): Promise<SellableVariant[]> {
    const ids = [...new Set(variantIds)].filter(isUuid);
    if (!ids.length || !isUuid(businessId)) return [];
    const rows = await this.db.query(
      `SELECT v.id, v.product_id, v.sku, v.label, v.price_minor, v.tax_code, v.unit, v.active, v.version,
              p.name_en, p.name_ar, p.status AS product_status, p.moderation_hidden
         FROM product_variants v JOIN products p ON p.id = v.product_id AND p.business_id = v.business_id
        WHERE v.business_id = $1 AND v.id = ANY($2::uuid[])
        ORDER BY v.id`,
      [businessId, ids],
    );
    return rows.map((r) => ({
      variantId: r.id,
      productId: r.product_id,
      sku: r.sku,
      label: r.label,
      productNameEn: r.name_en,
      productNameAr: r.name_ar ?? null,
      unitPriceMinor: Number(r.price_minor),
      taxCode: r.tax_code ?? null,
      unit: r.unit,
      active: r.active === true && r.moderation_hidden !== true,
      moderationHidden: r.moderation_hidden === true,
      productStatus: r.product_status,
      variantVersion: r.version,
    }));
  }

  // --------------------------------------------------------------------------------------------- internals

  private async loadManaged(businessId: string, productId: string): Promise<ProductDto> {
    if (!isUuid(productId)) throw Errors.notFound('Product not found');
    const row = await this.db.maybeOne(`SELECT * FROM products WHERE id = $1 AND business_id = $2`, [productId, businessId]);
    if (!row) throw Errors.notFound('Product not found');
    return (await this.hydrate([row], 'managed'))[0];
  }

  private async page(businessId: string, query: PageQueryDto, view: View) {
    const cursor = decodeCursor(query.cursor);
    if (cursor && !validCursor(cursor)) throw Errors.badRequest('INVALID_CURSOR', 'The pagination cursor is invalid');
    const publicFilter =
      view === 'public'
        ? `AND p.status = 'ACTIVE' AND NOT p.moderation_hidden AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active)`
        : '';
    const rows = await this.db.query<Row & { id: string; sort_key: number }>(
      `SELECT p.*, (extract(epoch FROM p.created_at) * 1000000)::bigint AS sort_key FROM products p
        WHERE p.business_id = $1 ${publicFilter}
          AND ($2::bigint IS NULL OR ((extract(epoch FROM p.created_at) * 1000000)::bigint, p.id) < ($2::bigint, $3::uuid))
        ORDER BY sort_key DESC, p.id DESC LIMIT $4`,
      [businessId, cursor?.k ?? null, cursor?.id ?? null, query.limit + 1],
    );
    const { items, nextCursor } = paginate(rows, query.limit, (r) => r.sort_key);
    return { items: await this.hydrate(items, view), nextCursor };
  }

  private async hydrate(products: Row[], view: View): Promise<ProductDto[]> {
    if (!products.length) return [];
    const ids = products.map((p) => p.id as string);
    const variants = await this.db.query(
      `SELECT * FROM product_variants WHERE product_id = ANY($1::uuid[]) ${view === 'public' ? 'AND active' : ''} ORDER BY created_at, id`,
      [ids],
    );
    const links = await this.db.query<{ product_id: string; media_id: string }>(
      `SELECT product_id, media_id FROM product_media WHERE product_id = ANY($1::uuid[]) ORDER BY sort_order, created_at, id`,
      [ids],
    );
    const media = await this.media.publicMedia(links.map((l) => l.media_id));
    const available = await this.inventory.availableTotals(
      variants.map((v) => v.id as string),
      { activeBranchesOnly: view === 'public' },
    );
    return products.map((p) => {
      const name = localized(p.name_en, p.name_ar);
      const productLinks = links.filter((l) => l.product_id === p.id);
      const shown = productLinks.map((l) => media.get(l.media_id)).filter((m): m is PublicMediaDto => !!m);
      const dto: ProductDto = {
        id: p.id,
        businessId: p.business_id,
        name,
        category: p.category,
        attributes: p.attributes ?? {},
        mediaIds: view === 'public' ? shown.map((m) => m.id) : productLinks.map((l) => l.media_id),
        status: p.status,
        variants: variants
          .filter((v) => v.product_id === p.id)
          .map((v) => toVariantDto(v, available.get(v.id) ?? 0)),
        version: p.version,
        media: shown.map((m) => ({ ...m, altText: m.altText ?? name })),
      };
      if (p.description_en) dto.description = localized(p.description_en, p.description_ar);
      if (view === 'managed') {
        dto.moderation = p.moderation_hidden
          ? { hidden: true, reason: String(p.moderation_reason ?? 'Hidden by moderation decision').slice(0, 2000) }
          : null;
      }
      return dto;
    });
  }

  private async replaceMedia(productId: string, mediaIds: string[]): Promise<void> {
    await this.db.exec(`DELETE FROM product_media WHERE product_id = $1`, [productId]);
    for (const [i, mediaId] of mediaIds.entries()) {
      await this.db.exec(`INSERT INTO product_media(product_id, media_id, sort_order) VALUES ($1,$2,$3)`, [productId, mediaId, i]);
    }
  }

  private async assertSkuFree(businessId: string, sku: string, exceptVariantId: string | null): Promise<void> {
    const taken = await this.db.maybeOne(
      `SELECT id FROM product_variants WHERE business_id = $1 AND sku = $2 AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [businessId, sku, exceptVariantId],
    );
    if (taken) throw skuTaken();
  }

  private async insertOrConflict<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (pgCode(err) === '23505') throw skuTaken();
      throw err;
    }
  }
}

function noActiveVariants() {
  return Errors.unprocessable('NO_ACTIVE_VARIANTS', 'Add at least one active price option before putting this product on sale', [
    { field: 'status', reason: 'NO_ACTIVE_VARIANTS' },
  ]);
}

function skuTaken() {
  return Errors.conflict('SKU_ALREADY_EXISTS', 'Another variant of this business already uses this SKU', [{ field: 'sku' }]);
}

function validCursor(c: Cursor): boolean {
  return typeof c.k === 'number' && Number.isSafeInteger(c.k) && isUuid(c.id);
}

function localized(en: string, ar: string | null | undefined): Localized {
  return ar ? { en, ar } : { en };
}

export function toVariantDto(v: Row, availableQuantity?: number): VariantDto {
  const dto: VariantDto = {
    id: v.id,
    businessId: v.business_id,
    productId: v.product_id,
    sku: v.sku,
    label: v.label,
    priceMinor: Number(v.price_minor),
    currency: 'AED',
    unit: v.unit,
    attributes: v.attributes ?? {},
    active: v.active,
    version: v.version,
  };
  if (v.tax_code) dto.taxCode = v.tax_code;
  if (availableQuantity !== undefined) dto.availableQuantity = availableQuantity;
  return dto;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value as object)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
    .join(',')}}`;
}
