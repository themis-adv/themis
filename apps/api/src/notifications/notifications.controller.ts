import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private n: NotificationsService) {}

  @Get()
  list(@Auth() a: OrgContext, @Query('unread') unread?: string) { return this.n.list(a, unread === '1'); }

  @Post('read') @HttpCode(200)
  async read(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({ ids: z.union([z.array(uuid).max(200), z.literal('all')]) }), body);
    const r = await this.n.markRead(a, b.ids);
    return { updated: r.count };
  }
}
