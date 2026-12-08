import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { Auth, OrgContext, Perm, Public } from '../common/auth-context';
import { parse, qbool, uuid } from '../common/validation';
import { AgendaService, EVENT_TYPES, MODALITIES } from './agenda.service';

const dt = z.string().datetime({ offset: true });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const event = z.object({
  type: z.enum(EVENT_TYPES), title: z.string().trim().min(2).max(200), startsAt: dt, endsAt: dt, timezone: z.string().max(60).optional(), allDay: z.boolean().optional(),
  location: z.string().trim().max(300).nullable().optional(), room: z.string().trim().max(120).nullable().optional(), link: z.string().url().max(500).nullable().optional(),
  court: z.string().trim().max(40).nullable().optional(), modality: z.enum(MODALITIES).nullable().optional(), agenda: z.string().max(10_000).nullable().optional(),
  caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), contactId: uuid.nullable().optional(), publicationId: uuid.nullable().optional(),
  responsibleId: uuid, participantIds: z.array(uuid).max(30).optional(), force: z.boolean().optional(),
});

@Controller()
export class AgendaController {
  constructor(private s: AgendaService) {}

  @Get('events') @Perm('agenda', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(z.object({ from: dt, to: dt, responsibleId: uuid.optional(), teamId: uuid.optional(), type: z.enum(EVENT_TYPES).optional(), processId: uuid.optional(), caseId: uuid.optional(), contactId: uuid.optional(), mine: qbool.optional(), includeCancelled: qbool.optional() }), q));
  }

  @Get('events/feed') @Perm('agenda', 'view')
  feedStatus(@Auth() a: OrgContext) { return this.s.feedStatus(a); }

  @Post('events/feed') @Perm('agenda', 'view')
  createFeed(@Auth() a: OrgContext) { return this.s.createFeed(a); }

  @Delete('events/feed') @Perm('agenda', 'view')
  revokeFeed(@Auth() a: OrgContext) { return this.s.revokeFeed(a); }

  @Get('events/:id') @Perm('agenda', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post('events') @Perm('agenda', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.create(a, parse(event, b)); }

  @Patch('events/:id') @Perm('agenda', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.update(a, parse(uuid, id), parse(event.partial().extend({ reason: z.string().trim().max(500).nullable().optional() }), b));
  }

  @Post('events/:id/cancel') @HttpCode(200) @Perm('agenda', 'edit')
  cancel(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.cancel(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(500) }), b).reason); }

  @Post('events/:id/minutes') @HttpCode(200) @Perm('agenda', 'edit')
  minutes(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.minutes(a, parse(uuid, id), parse(z.object({
      decisions: z.string().max(20_000).nullable().optional(), requestedDocs: z.string().max(5000).nullable().optional(), notes: z.string().max(20_000).nullable().optional(),
      outcome: z.enum(['realizado', 'redesignado', 'nao_realizado']).optional(),
      followUps: z.array(z.object({ title: z.string().trim().min(2).max(200), kind: z.enum(['tarefa', 'prazo', 'documento']), dueDate: date.nullable().optional(), assigneeId: uuid.nullable().optional(), critical: z.boolean().optional() })).max(30).optional(),
    }), b));
  }

  @Post('events/:id/followups') @HttpCode(200) @Perm('tarefas', 'create')
  followUps(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.confirmFollowUps(a, parse(uuid, id), parse(z.object({ indexes: z.array(z.number().int().min(0).max(29)).min(1).max(30) }), b).indexes); }

  /** Feed iCalendar público por token (somente leitura). */
  @Public() @Get('ics/:file') @Header('Content-Type', 'text/calendar; charset=utf-8') @Header('Cache-Control', 'private, max-age=300')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  ics(@Param('file') file: string) { return this.s.feed(parse(z.string().regex(/^[A-Za-z0-9_-]{20,64}\.ics$/), file).replace(/\.ics$/, '')); }
}
