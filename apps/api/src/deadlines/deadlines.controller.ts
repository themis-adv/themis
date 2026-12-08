import { Body, Controller, ForbiddenException, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { can } from '../common/permissions';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { CalendarService } from './calendar.service';
import { DEADLINE_STATUS, DeadlinesService } from './deadlines.service';
import { CALENDAR_KINDS, EVENT_TYPES, PROCEDURES } from './engine';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');
const calc = z.object({
  procedure: z.enum(PROCEDURES), eventType: z.enum(EVENT_TYPES), eventDate: date, days: z.number().int().min(1).max(365),
  doubled: z.boolean().optional(), doubledReason: z.string().trim().max(300).nullable().optional(),
  court: z.string().trim().max(40).nullable().optional(), locality: z.string().trim().max(120).nullable().optional(), criminalUrgent: z.boolean().optional(),
});
const create = calc.extend({
  title: z.string().trim().min(2).max(200), processId: uuid.nullable().optional(), caseId: uuid.nullable().optional(), publicationId: uuid.nullable().optional(),
  legalBasis: z.string().trim().max(300).nullable().optional(), suggestedDate: date.nullable().optional(), responsibleId: uuid, reviewerId: uuid.nullable().optional(),
  requireReview: z.boolean().optional(), internalDaysBefore: z.number().int().min(0).max(30).optional(),
});
const entry = z.object({
  scope: z.enum(['tribunal', 'comarca', 'nacional_extra']), court: z.string().trim().max(40).nullable().optional(), locality: z.string().trim().max(120).nullable().optional(),
  startDate: date, endDate: date, kind: z.enum(CALENDAR_KINDS), description: z.string().trim().min(2).max(300), source: z.string().trim().min(2).max(500),
});

@Controller()
export class DeadlinesController {
  constructor(private s: DeadlinesService, private cal: CalendarService) {}

  @Get('deadlines') @Perm('prazos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    const f = parse(pageSchema.extend({
      status: z.enum(DEADLINE_STATUS).optional(), open: qbool.optional(), responsibleId: uuid.optional(), processId: uuid.optional(), caseId: uuid.optional(),
      mine: qbool.optional(), needsRecalc: qbool.optional(), from: date.optional(), to: date.optional(),
    }), q);
    return this.s.list(a, f);
  }

  @Post('deadlines/preview') @HttpCode(200) @Perm('prazos', 'view')
  preview(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.preview(a, parse(calc, b)); }

  @Get('deadlines/:id') @Perm('prazos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post('deadlines') @Perm('prazos', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.create(a, parse(create, b)); }

  @Patch('deadlines/:id') @Perm('prazos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.update(a, parse(uuid, id), parse(create.partial().extend({ reason: z.string().trim().min(3).max(500) }), b));
  }

  @Post('deadlines/:id/validate') @HttpCode(200) @Perm('prazos', 'edit')
  validate(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.validate(a, parse(uuid, id), parse(z.object({ date, note: z.string().trim().max(1000).nullable().optional() }), b));
  }

  @Post('deadlines/:id/recalculate') @HttpCode(200) @Perm('prazos', 'edit')
  recalc(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.recalc(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().max(500).optional() }), b ?? {}).reason);
  }

  @Post('deadlines/:id/transition') @HttpCode(200) @Perm('prazos', 'edit')
  transition(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.transition(a, parse(uuid, id), parse(z.object({ action: z.enum(['iniciar', 'pronto', 'aprovar', 'rejeitar', 'cancelar', 'reabrir', 'cumprir']), note: z.string().trim().max(1000).nullable().optional() }), b));
  }

  @Post('deadlines/:id/protocol') @HttpCode(200) @Perm('prazos', 'edit')
  protocol(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.protocol(a, parse(uuid, id), parse(z.object({
      at: z.string().datetime({ offset: true }), channel: z.string().trim().min(2).max(80), protocolNumber: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(2000).nullable().optional(), receiptAttachmentId: uuid.nullable().optional(), noReceiptReason: z.string().trim().max(500).nullable().optional(), markDone: z.boolean().optional(),
    }), b));
  }

  // ---------- calendário forense ----------
  @Get('calendar') @Perm('prazos', 'view')
  calList(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.cal.list(a, parse(z.object({ court: z.string().max(40).optional(), year: z.coerce.number().int().min(2000).max(2100).optional(), status: z.enum(['pendente', 'aprovado', 'revogado']).optional() }), q));
  }

  @Post('calendar') @Perm('configuracoes', 'edit')
  calCreate(@Auth() a: OrgContext, @Body() b: unknown) { return this.cal.create(a, parse(entry, b)); }

  @Post('calendar/import') @Perm('configuracoes', 'edit')
  calImport(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.cal.import(a, parse(z.object({ scope: z.enum(['tribunal', 'comarca', 'nacional_extra']), court: z.string().trim().max(40).nullable().optional(), locality: z.string().trim().max(120).nullable().optional(), source: z.string().trim().min(2).max(500), csv: z.string().max(200_000) }), b));
  }

  @Post('calendar/suggest') @Perm('configuracoes', 'edit')
  calSuggest(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.cal.suggest(a, parse(z.object({ court: z.string().trim().min(2).max(40), year: z.number().int().min(2000).max(2100) }), b));
  }

  @Patch('calendar/:id') @Perm('configuracoes', 'edit')
  calUpdate(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.cal.update(a, parse(uuid, id), parse(entry, b)); }

  @Delete('calendar/:id') @Perm('configuracoes', 'edit')
  calDelete(@Auth() a: OrgContext, @Param('id') id: string) { return this.cal.remove(a, parse(uuid, id)); }

  @Post('calendar/approve') @HttpCode(200) @Perm('prazos', 'approve')
  calApprove(@Auth() a: OrgContext, @Body() b: unknown) { calendarAdmin(a); return this.cal.approve(a, parse(z.object({ ids: z.array(uuid).min(1).max(500) }), b).ids); }

  @Post('calendar/:id/revoke') @HttpCode(200) @Perm('prazos', 'approve')
  calRevoke(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { calendarAdmin(a); return this.cal.revoke(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(500) }), b).reason); }
}

/** Aprovar/revogar calendário exige gestão de configurações E aprovação de prazos (10.03). */
function calendarAdmin(a: OrgContext) {
  if (!can(a.permissions, 'configuracoes', 'edit')) throw new ForbiddenException('Aprovação do calendário forense exige permissão de configurações');
}
