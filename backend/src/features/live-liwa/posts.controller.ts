import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { parseIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor, requireUserId } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { PageQuery, PageQueryDto } from './content.schemas';
import { FeedService } from './feed.service';
import { EmptyBody, FeedQuery, FeedQueryDto, PostInput, PostInputDto, UnpublishInput, UnpublishInputDto } from './posts.schemas';
import { PostsService } from './posts.service';

/** Merchant-managed Live Liwa posts (BE-024). */
@Controller('businesses/:businessId')
export class BusinessPostsController {
  constructor(private readonly posts: PostsService) {}

  /** listManagedPosts — content.read. */
  @Get('management/posts')
  @RequireUser()
  async listManagedPosts(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Query(new ZodPipe(PageQuery)) query: PageQueryDto,
  ) {
    const page = await this.posts.listManaged(actor, businessId, query);
    return list(page.items, page.nextCursor);
  }

  /** createPost — content.write; idempotent; always a DRAFT. */
  @Post('posts')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createPost')
  async createPost(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Body(new ZodPipe(PostInput)) body: PostInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const post = await this.posts.create(actor, businessId, body);
    setEtag(res, post.version);
    return ok(post.data);
  }

  /**
   * updatePost — content.write. The contract does not declare If-Match for this operation, so it is optional:
   * when sent it must match the current ETag (412 VERSION_CONFLICT otherwise).
   */
  @Patch('posts/:postId')
  @RequireUser()
  async updatePost(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('postId') postId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(PostInput)) body: PostInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const post = await this.posts.update(actor, businessId, postId, parseIfMatch(ifMatch), body);
    setEtag(res, post.version);
    return ok(post.data);
  }

  /** publishPost — content.publish; idempotent. */
  @Post('posts/:postId/publish')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('publishPost')
  async publishPost(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('postId') postId: string,
    @Body(new ZodPipe(EmptyBody)) _body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const post = await this.posts.publish(actor, businessId, postId);
    setEtag(res, post.version);
    return ok(post.data);
  }

  /** unpublishPost — content.publish; idempotent; reason required (audited). */
  @Post('posts/:postId/unpublish')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('unpublishPost')
  async unpublishPost(
    @CurrentActor() actor: Actor,
    @Param('businessId') businessId: string,
    @Param('postId') postId: string,
    @Body(new ZodPipe(UnpublishInput)) body: UnpublishInputDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const post = await this.posts.unpublish(actor, businessId, postId, body.reason);
    setEtag(res, post.version);
    return ok(post.data);
  }
}

/** Public Live Liwa feed (listFeed). */
@Controller('feed')
export class FeedController {
  constructor(private readonly feed: FeedService) {}

  /**
   * Public; `following=true` requires a signed-in user (401 SESSION_REQUIRED otherwise) and uses only the
   * caller's own follows. The anonymous feed is shared-cacheable briefly; the personal one is never stored.
   */
  @Get()
  async listFeed(
    @CurrentActor() actor: Actor,
    @Query(new ZodPipe(FeedQuery)) query: FeedQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const followerUserId = query.following ? requireUserId(actor) : undefined;
    const page = await this.feed.listFeed({
      regionId: query.regionId,
      followerUserId,
      businessId: query.businessId,
      cursor: query.cursor,
      limit: query.limit,
    });
    res.setHeader('Cache-Control', followerUserId ? 'private, no-store' : 'public, max-age=60');
    return list(page.items, page.nextCursor);
  }
}

/** Public single post page (getPublicPost): a shared or notified post link. */
@Controller('posts')
export class PublicPostsController {
  constructor(private readonly feed: FeedService) {}

  /** Public; a live post (status PUBLISHED) or one whose window ended (status EXPIRED). Others are 404. */
  @Get(':postId')
  @Header('Cache-Control', 'public, max-age=60')
  async getPublicPost(@Param('postId') postId: string) {
    return ok(await this.feed.getPublicPost(postId));
  }
}
