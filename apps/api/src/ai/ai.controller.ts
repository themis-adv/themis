import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { EVENT_TYPES as AGENDA_TYPES, MODALITIES } from '../agenda/agenda.service';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, uuid } from '../common/validation';
import { EVENT_TYPES, PROCEDURES } from '../deadlines/engine';
import { AiService } from './ai.service';
import { AI_FEATURES, AiFeature, LegalAiService } from './legal-ai.service';

const item = z.object({ type: z.enum(['movement', 'publication']), id: uuid });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const deadline = z.object({
  title: z.string().trim().min(3).max(200), procedure: z.enum(PROCEDURES), eventType: z.enum(EVENT_TYPES), eventDate: date, days: z.number().int().min(1).max(365),
  responsibleId: uuid, reviewerId: uuid.nullable().optional(), legalBasis: z.string().max(300).nullable().optional(), publicationId: uuid.nullable().optional(), suggestedDate: date.nullable().optional(),
});
const event = z.object({
  type: z.enum(AGENDA_TYPES), title: z.string().trim().min(3).max(200), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }),
  responsibleId: uuid, location: z.string().max(300).nullable().optional(), link: z.string().max(500).nullable().optional(), modality: z.enum(MODALITIES).nullable().optional(),
});
const T = { default: { limit: 20, ttl: 60_000 } };

@Controller('ai')
export class AiController {
  constructor(private s: AiService, private l: LegalAiService) {}

  @Get('status') @Perm('publicacoes', 'view')
  status() { return { ...this.s.status(), features: AI_FEATURES }; }

  @Post('publications/:id/triage') @Perm('publicacoes', 'edit') @Throttle(T)
  async triage(@Auth() a: OrgContext, @Param('id') id: string) { await this.l.guard(a, 'triagem'); return this.s.triagePublication(a, parse(uuid, id)); }

  @Post('analyses/:id/decision') @HttpCode(200) @Perm('publicacoes', 'edit')
  decide(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.decide(a, parse(uuid, id), parse(z.object({ decision: z.enum(['aceita', 'rejeitada']), note: z.string().trim().max(1000).nullable().optional() }), b));
  }

  // ---------- 17.x ----------
  @Post('summarize') @Perm('ia', 'create') @Throttle(T)
  summarize(@Auth() a: OrgContext, @Body() b: unknown) { return this.l.summarize(a, parse(z.object({ processId: uuid.nullable().optional(), items: z.array(item).min(1).max(30) }), b)); }

  @Post('agenda') @Perm('ia', 'create') @Throttle(T)
  agenda(@Auth() a: OrgContext, @Body() b: unknown) { return this.l.detectAgenda(a, parse(z.object({ processId: uuid, items: z.array(item).min(1).max(10) }), b)); }

  @Post('agenda/:id/confirm') @HttpCode(200) @Perm('ia', 'create')
  confirm(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.l.confirmAgenda(a, parse(uuid, id), parse(z.object({ deadlines: z.array(deadline).max(10), events: z.array(event).max(10), note: z.string().max(1000).nullable().optional() }), b));
  }

  @Post('client-text') @Perm('ia', 'create') @Throttle(T)
  clientText(@Auth() a: OrgContext, @Body() b: unknown) { return this.l.clientText(a, parse(z.object({ processId: uuid, item }), b)); }

  @Post('pieces') @Perm('ia', 'create') @Throttle({ default: { limit: 5, ttl: 60_000 } })
  piece(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.l.draftPiece(a, parse(z.object({ caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), documentIds: z.array(uuid).max(10), pieceType: z.string().trim().min(3).max(120), instructions: z.string().trim().min(10).max(8000), title: z.string().trim().min(3).max(200) }).refine((x) => x.caseId || x.processId, 'Informe o caso ou o processo'), b));
  }

  @Post('ask') @Perm('ia', 'create') @Throttle(T)
  ask(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.l.ask(a, parse(z.object({ caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), question: z.string().trim().min(5).max(2000) }).refine((x) => x.caseId || x.processId, 'Informe o caso ou o processo'), b));
  }

  @Post('meetings') @Perm('ia', 'create') @Throttle(T)
  meeting(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.l.meeting(a, parse(z.object({ eventId: uuid, origin: z.enum(['anotacoes', 'transcricao']), consent: z.boolean(), text: z.string().trim().min(20).max(100_000) }), b));
  }

  @Get('analyses/:id') @Perm('ia', 'view')
  analysis(@Auth() a: OrgContext, @Param('id') id: string) { return this.l.get(a, parse(uuid, id)); }

  @Post('analyses/:id/review') @HttpCode(200) @Perm('ia', 'view')
  review(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.l.decide(a, parse(uuid, id), parse(z.object({ decision: z.enum(['aceita', 'rejeitada']), note: z.string().trim().max(1000).nullable().optional() }), b));
  }

  // ---------- governança (17.08) ----------
  @Get('governance') @Perm('configuracoes', 'view')
  governance(@Auth() a: OrgContext) { return this.l.governance(a); }

  @Get('logs') @Perm('configuracoes', 'view')
  logs(@Auth() a: OrgContext, @Query() q: unknown) { return this.l.logs(a, parse(pageSchema.pick({ page: true, pageSize: true }).extend({ kind: z.string().max(40).optional(), userId: uuid.optional() }), q)); }

  @Put('settings') @Perm('configuracoes', 'edit')
  settings(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.l.saveSettings(a, parse(z.object({ disabled: z.array(z.enum(Object.keys(AI_FEATURES) as [AiFeature, ...AiFeature[]])).optional(), retentionDays: z.number().int().min(30).max(3650).nullable().optional(), sendDocuments: z.boolean().optional() }).strict(), b));
  }
}
