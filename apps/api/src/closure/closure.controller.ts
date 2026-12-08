import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { OUTCOMES } from '../processes/processes.service';
import { ClosureService } from './closure.service';

const entity = z.enum(['case', 'process']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

@Controller('closure')
export class ClosureController {
  constructor(private s: ClosureService) {}

  @Get('settings') @Perm('configuracoes', 'view')
  settings(@Auth() a: OrgContext) { return this.s.settings(a); }

  @Put('settings') @Perm('configuracoes', 'edit')
  saveSettings(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.saveSettings(a, parse(z.object({ items: z.array(z.object({ key: z.string().regex(/^[a-z_]{2,40}$/), label: z.string().trim().min(3).max(200) })).max(20) }), b).items);
  }

  @Get(':type/:id') @Perm('dashboard', 'view')
  checklist(@Auth() a: OrgContext, @Param('type') t: string, @Param('id') id: string) { return this.s.checklist(a, parse(entity, t), parse(uuid, id)); }

  @Post(':type/:id/close') @HttpCode(200) @Perm('dashboard', 'view')
  close(@Auth() a: OrgContext, @Param('type') t: string, @Param('id') id: string, @Body() b: unknown) {
    return this.s.close(a, parse(entity, t), parse(uuid, id), parse(z.object({
      answers: z.array(z.object({ key: z.string().max(40), confirmed: z.boolean().optional(), exception: z.string().max(1000).nullable().optional() })).max(40),
      reason: z.string().trim().min(3).max(1000), caseSummary: z.string().max(10_000).nullable().optional(),
      process: z.object({ outcome: z.enum(OUTCOMES), success: z.enum(['exito', 'parcial', 'sem_exito', 'nao_aplicavel']), decidedAt: date, finalJudgmentAt: date.nullable().optional(), amountCents: z.number().int().min(0).nullable().optional(), notes: z.string().max(10_000).optional(), stopMonitoring: z.boolean().default(true), reason: z.string().optional() }).transform((x) => ({ ...x, reason: x.reason ?? '' })).optional(),
    }), b));
  }

  @Post(':type/:id/archive') @HttpCode(200) @Perm('dashboard', 'view')
  archive(@Auth() a: OrgContext, @Param('type') t: string, @Param('id') id: string, @Body() b: unknown) {
    return this.s.archive(a, parse(entity, t), parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(1000), stopMonitoring: z.boolean().default(true) }), b));
  }
}
