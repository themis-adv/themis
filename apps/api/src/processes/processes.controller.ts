import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, uuid } from '../common/validation';
import { MonitoringWorker } from '../integrations/monitoring.worker';
import { LINK_KINDS, OUTCOMES, PARTY_ROLES, ProcessesService } from './processes.service';

const procSchema = z.object({
  cnj: z.string().max(30).nullable().optional(),
  nonCnjNumber: z.string().max(60).nullable().optional(),
  caseId: uuid.nullable().optional(),
  court: z.string().trim().max(40).nullable().optional(),
  organ: z.string().trim().max(200).nullable().optional(),
  className: z.string().trim().max(200).nullable().optional(),
  subject: z.string().trim().max(500).nullable().optional(),
  phase: z.string().trim().max(60).nullable().optional(),
  area: z.string().trim().max(80).nullable().optional(),
  claimValueCents: z.number().int().min(0).max(1e15).nullable().optional(),
  secret: z.boolean().optional(),
  visibility: z.enum(['PUBLIC', 'PRIVATE', 'TEAM']).optional(),
  teamId: uuid.nullable().optional(),
  responsibleId: uuid,
  priority: z.enum(['baixa', 'normal', 'alta', 'urgente']).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

@Controller()
export class ProcessesController {
  constructor(private s: ProcessesService, private worker: MonitoringWorker) {}

  @Get('processes') @Perm('processos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    const f = parse(pageSchema.extend({
      court: z.string().max(40).optional(), area: z.string().max(80).optional(), phase: z.string().max(60).optional(), status: z.enum(['ativo', 'encerrado', 'arquivado']).optional(),
      responsibleId: uuid.optional(), teamId: uuid.optional(), clientId: uuid.optional(), priority: z.string().max(20).optional(), tag: z.string().max(40).optional(), monitoring: z.string().max(20).optional(),
    }), q);
    return this.s.list(a, f);
  }

  @Get('processes/lookup/:cnj') @Perm('processos', 'create')
  lookup(@Auth() a: OrgContext, @Param('cnj') cnj: string) { return this.s.lookup(a, cnj); }

  @Post('processes/import') @Perm('processos', 'create')
  import(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(procSchema.omit({ cnj: true, nonCnjNumber: true }).extend({ cnj: z.string().max(30), monitor: z.boolean().default(true) }), body);
    const { cnj, ...rest } = b;
    return this.s.importFromDatajud(a, cnj, rest);
  }

  @Get('processes/oab-search') @Perm('processos', 'create')
  oab() {
    return { supported: false, message: 'Busca por OAB indisponível: não há provedor autorizado integrado, e a API pública do DataJud não oferece essa consulta.' };
  }

  @Get('processes/:id') @Perm('processos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post('processes') @Perm('processos', 'create')
  create(@Auth() a: OrgContext, @Body() body: unknown) { return this.s.create(a, parse(procSchema, body)); }

  @Post('cases/:caseId/judicialize') @Perm('processos', 'create')
  judicialize(@Auth() a: OrgContext, @Param('caseId') caseId: string, @Body() body: unknown) {
    const b = parse(procSchema.omit({ caseId: true }).extend({ filedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), body);
    return this.s.judicialize(a, parse(uuid, caseId), b);
  }

  @Patch('processes/:id') @Perm('processos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.s.update(a, parse(uuid, id), parse(procSchema.partial(), body)); }

  @Post('processes/:id/parties') @Perm('processos', 'edit')
  addParty(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.s.addParty(a, parse(uuid, id), parse(z.object({ contactId: uuid, role: z.enum(PARTY_ROLES), pole: z.enum(['ativo', 'passivo', 'terceiro']).nullable().optional() }), body));
  }

  @Post('processes/:id/parties/:partyId/end') @HttpCode(200) @Perm('processos', 'edit')
  async endParty(@Auth() a: OrgContext, @Param('id') id: string, @Param('partyId') pid: string) { await this.s.endParty(a, parse(uuid, id), parse(uuid, pid)); return { ok: true }; }

  @Post('processes/:id/links') @Perm('processos', 'edit')
  link(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ toId: uuid, kind: z.enum(LINK_KINDS) }), body);
    return this.s.link(a, parse(uuid, id), b.toId, b.kind);
  }

  @Delete('processes/:id/links/:linkId') @Perm('processos', 'edit')
  async unlink(@Auth() a: OrgContext, @Param('id') id: string, @Param('linkId') lid: string) { await this.s.unlink(a, parse(uuid, id), parse(uuid, lid)); return { ok: true }; }

  @Put('processes/:id/access') @Perm('processos', 'edit')
  async access(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    await this.s.setGrants(a, parse(uuid, id), parse(z.object({ userIds: z.array(uuid).max(200) }), body).userIds);
    return { ok: true };
  }

  @Post('processes/:id/movements') @Perm('processos', 'edit')
  movement(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.s.addManualMovement(a, parse(uuid, id), parse(z.object({ occurredAt: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)), description: z.string().trim().min(3).max(5000) }), body));
  }

  @Post('processes/:id/monitoring') @HttpCode(200) @Perm('processos', 'edit')
  monitoring(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.s.setMonitoring(a, parse(uuid, id), parse(z.object({ on: z.boolean() }), body).on);
  }

  @Post('processes/:id/sync') @HttpCode(200) @Perm('processos', 'edit')
  async sync(@Auth() a: OrgContext, @Param('id') id: string) {
    await this.s.detail(a, parse(uuid, id)); // checa acesso
    return this.worker.enqueueNow(a.orgId, id);
  }

  @Post('processes/:id/close') @HttpCode(200) @Perm('processos', 'approve')
  close(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({
      outcome: z.enum(OUTCOMES), success: z.enum(['exito', 'parcial', 'sem_exito', 'nao_aplicavel']), decidedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      finalJudgmentAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), amountCents: z.number().int().min(0).nullable().optional(),
      reason: z.string().trim().min(3).max(1000), notes: z.string().max(10000).optional(), stopMonitoring: z.boolean().default(true),
    }), body);
    return this.s.close(a, parse(uuid, id), b);
  }

  @Post('processes/:id/reopen') @HttpCode(200) @Perm('processos', 'approve')
  reopen(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.s.reopen(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(1000) }), body).reason);
  }
}
