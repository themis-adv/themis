import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { AiService } from './ai.service';

@Controller('ai')
export class AiController {
  constructor(private s: AiService) {}

  @Get('status') @Perm('publicacoes', 'view')
  status() { return this.s.status(); }

  @Post('publications/:id/triage') @Perm('publicacoes', 'edit') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  triage(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.triagePublication(a, parse(uuid, id)); }

  @Post('analyses/:id/decision') @HttpCode(200) @Perm('publicacoes', 'edit')
  decide(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.decide(a, parse(uuid, id), parse(z.object({ decision: z.enum(['aceita', 'rejeitada']), note: z.string().trim().max(1000).nullable().optional() }), b));
  }
}
