import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { requireIfMatch, setEtag } from '../../core/http/etag';
import { Idempotent } from '../../core/http/idempotency';
import { list, ok, PageQuery } from '../../core/http/pagination';
import { ZodPipe, zQueryInt } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { BranchesService } from './branches.service';
import { BranchExceptionInput, BranchInput } from './schemas';

const Uuid = new ZodPipe(z.uuid());
const LocalDate = new ZodPipe(z.iso.date());

/** listBranchExceptions query: `from` is a branch-local date (default today); keyset cursor by local date. */
const ExceptionListQuery = z.strictObject({
  from: z.iso.date().optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: zQueryInt(1, 100).default(50),
});

@Controller('businesses/:businessId')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  /** listBranches — public; ACTIVE, currently valid branches of a VERIFIED business with hours. */
  @Get('branches')
  @Header('Cache-Control', 'public, max-age=60')
  async listBranches(@Param('businessId', Uuid) businessId: string, @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>) {
    const { items, nextCursor } = await this.branches.listPublic(businessId, page);
    return list(items, nextCursor);
  }

  /** listManagedBranches — branches.read; includes hidden/closed, limited to the member's branch scope. */
  @Get('management/branches')
  @RequireUser()
  async listManagedBranches(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Query(new ZodPipe(PageQuery)) page: z.infer<typeof PageQuery>,
  ) {
    const { items, nextCursor } = await this.branches.listManaged(actor, businessId, page);
    return list(items, nextCursor);
  }

  /** createBranch — branches.write (all-branch scope). */
  @Post('branches')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('createBranch')
  async createBranch(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('businessId', Uuid) businessId: string,
    @Body(new ZodPipe(BranchInput)) body: z.infer<typeof BranchInput>,
  ) {
    const branch = await this.branches.create(actor, businessId, body);
    setEtag(res, branch.version);
    return ok(branch);
  }

  /** updateBranch — branches.write for that branch; full replacement guarded by If-Match. */
  @Patch('branches/:branchId')
  @RequireUser()
  async updateBranch(
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) res: Response,
    @Param('businessId', Uuid) businessId: string,
    @Param('branchId', Uuid) branchId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodPipe(BranchInput)) body: z.infer<typeof BranchInput>,
  ) {
    const expected = requireIfMatch(ifMatch);
    const branch = await this.branches.update(actor, businessId, branchId, expected, body);
    setEtag(res, branch.version);
    return ok(branch);
  }

  /** listBranchExceptions — branches.read for that branch; special days from `from` (default today), soonest first. */
  @Get('branches/:branchId/exceptions')
  @RequireUser()
  async listBranchExceptions(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('branchId', Uuid) branchId: string,
    @Query(new ZodPipe(ExceptionListQuery)) query: z.infer<typeof ExceptionListQuery>,
  ) {
    const { items, nextCursor } = await this.branches.listExceptions(actor, businessId, branchId, query);
    return list(items, nextCursor);
  }

  /** removeBranchException — branches.write for that branch; the weekly hours apply again on that date (audited). */
  @Delete('branches/:branchId/exceptions/:localDate')
  @HttpCode(200)
  @RequireUser()
  async removeBranchException(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('branchId', Uuid) branchId: string,
    @Param('localDate', LocalDate) localDate: string,
  ) {
    return ok(await this.branches.removeException(actor, businessId, branchId, localDate));
  }

  /** setBranchException — branches.write for that branch; closure/override for one local date. */
  @Post('branches/:branchId/exceptions')
  @HttpCode(201)
  @RequireUser()
  @Idempotent('setBranchException')
  async setBranchException(
    @CurrentActor() actor: Actor,
    @Param('businessId', Uuid) businessId: string,
    @Param('branchId', Uuid) branchId: string,
    @Body(new ZodPipe(BranchExceptionInput)) body: z.infer<typeof BranchExceptionInput>,
  ) {
    return ok(await this.branches.setException(actor, businessId, branchId, body));
  }
}
