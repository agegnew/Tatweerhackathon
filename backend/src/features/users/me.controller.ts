import { Body, Controller, Get, Patch } from '@nestjs/common';
import { z } from 'zod';
import { ok } from '../../core/http/pagination';
import { ZodPipe } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { AccessService } from '../memberships/access.service';
import { UsersService } from './users.service';

const ProfilePatch = z.strictObject({
  displayName: z.string().trim().min(1).max(120).optional(),
  locale: z.enum(['en', 'ar']).optional(),
});

@Controller('me')
@RequireUser()
export class MeController {
  constructor(
    private readonly users: UsersService,
    private readonly access: AccessService,
  ) {}

  @Get()
  async getMe(@CurrentActor() actor: Actor) {
    return ok(await this.users.getDto(actor.user!.id, actor));
  }

  @Patch()
  async updateMe(@CurrentActor() actor: Actor, @Body(new ZodPipe(ProfilePatch)) body: z.infer<typeof ProfilePatch>) {
    await this.users.updateProfile(actor.user!.id, body);
    return ok(await this.users.getDto(actor.user!.id, actor));
  }

  @Get('memberships')
  async getMyAccess(@CurrentActor() actor: Actor) {
    return ok(await this.access.describeAccess(actor.user!.id));
  }
}
