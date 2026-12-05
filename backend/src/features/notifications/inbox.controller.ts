import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { list, ok } from '../../core/http/pagination';
import { ZodPipe, zUuid } from '../../core/http/zod.pipe';
import { Actor, CurrentActor } from '../../core/security/actor';
import { RequireUser } from '../../core/security/decorators';
import { InboxService } from './inbox.service';
import { ListQuery } from './model';

/** /me/notifications — private in-app inbox (permission: self; default Cache-Control: no-store). */
@Controller('me/notifications')
@RequireUser()
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  async listNotifications(@CurrentActor() actor: Actor, @Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>) {
    const page = await this.inbox.list(actor.user!.id, query);
    return list(page.items, page.nextCursor);
  }

  @Post(':notificationId/read')
  @HttpCode(200)
  async markNotificationRead(@CurrentActor() actor: Actor, @Param('notificationId', new ZodPipe(zUuid)) notificationId: string) {
    return ok(await this.inbox.markRead(actor.user!.id, notificationId));
  }
}
