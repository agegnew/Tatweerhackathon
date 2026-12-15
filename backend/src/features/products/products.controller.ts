import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { PageQuery, ProductInput, VariantInput } from './products.schemas';
import { ProductsService } from './products.service';

/** Business-scoped catalog routes (managed + the public per-business listing). */
@Controller('businesses/:businessId')
export class BusinessProductsController {
  constructor(private readonly products: ProductsService) {}

  /**
   * listProducts — public: VERIFIED business, ACTIVE products not hidden by moderation, active variants, approved media
   * only. Cached for 10 s so a price or stock edit shows up almost at once (the quote re-prices on the server anyway).
   */
  @Get('products')
  @Header('Cache-Control', 'public, max-age=10')
  async listProducts(@Param('businessId') businessId: string, @Query(new ZodPipe(PageQuery)) query: z.infer<typeof PageQuery>) {
    const page = await this.products.listPublic(businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** listManagedCatalog — products.read; includes drafts, archived products and inactive variants. */
  @Get('catalog')
  @RequireUser()
  async listManagedCatalog(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(PageQuery)) query: z.infer<typeof PageQuery>,
  ) {
    const page = await this.products.listManaged(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** getManagedProduct — products.read. */
  @Get('catalog/:productId')
  @RequireUser()
  async getManagedProduct(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = await this.products.getManaged(actor, businessId, productId);
    setEtag(res, product.version);
    return ok(product);
  }

  /** createProduct — products.write; idempotent. */
  @Post('products')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createProduct')
  async createProduct(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(ProductInput)) body: z.infer<typeof ProductInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const product = await this.products.create(actor, businessId, body);
    setEtag(res, product.version);
    return ok(product);
  }

  /** updateProduct — products.write; If-Match required. */
  @Patch('products/:productId')
  @RequireUser()
  async updateProduct(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(ProductInput)) body: z.infer<typeof ProductInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const expected = requireIfMatch(ifMatch);
    const product = await this.products.update(actor, businessId, productId, expected, body);
    setEtag(res, product.version);
    return ok(product);
  }

  /** createVariant — products.write; idempotent. */
  @Post('products/:productId/variants')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createVariant')
  async createVariant(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('productId') productId: string,
    @Body(new ZodPipe(VariantInput)) body: z.infer<typeof VariantInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const variant = await this.products.createVariant(actor, businessId, productId, body);
    setEtag(res, variant.version);
    return ok(variant);
  }

  /** updateVariant — products.price.write; If-Match required. Affects future quotes only. */
  @Patch('variants/:variantId')
  @RequireUser()
  async updateVariant(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('variantId') variantId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(VariantInput)) body: z.infer<typeof VariantInput>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const expected = requireIfMatch(ifMatch);
    const variant = await this.products.updateVariant(actor, businessId, variantId, expected, body);
    setEtag(res, variant.version);
    return ok(variant);
  }
}

/** Public product read. */
@Controller('products')
export class PublicProductsController {
  constructor(private readonly products: ProductsService) {}

  /** getProduct — public (same visibility and 10 s cache as listProducts). */
  @Get(':productId')
  @Header('Cache-Control', 'public, max-age=10')
  async getProduct(@Param('productId') productId: string) {
    return ok(await this.products.getPublic(productId));
  }
}
