import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { PUB_SOURCES, PUB_STATUS, PublicationsService, RELATIONS, UFS } from './publications.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');

@Controller()
export class PublicationsController {
  constructor(private s: PublicationsService) {}

  // OABs monitoradas
  @Get('oabs') @Perm('publicacoes', 'view')
  oabs(@Auth() a: OrgContext) { return this.s.listOabs(a); }

  @Post('oabs') @Perm('configuracoes', 'edit')
  createOab(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createOab(a, parse(z.object({ number: z.string().trim().min(1).max(12), uf: z.string().length(2).refine((u) => UFS.includes(u.toUpperCase()), 'UF inválida'), lawyerName: z.string().trim().max(200).nullable().optional(), lawyerUserId: uuid.nullable().optional() }), b));
  }

  @Patch('oabs/:id') @Perm('configuracoes', 'edit')
  updateOab(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.updateOab(a, parse(uuid, id), parse(z.object({ lawyerName: z.string().trim().max(200).nullable().optional(), lawyerUserId: uuid.nullable().optional(), active: z.boolean().optional() }), b));
  }

  @Post('oabs/:id/capture') @HttpCode(200) @Perm('publicacoes', 'create')
  capture(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.captureNow(a, parse(uuid, id)); }

  // Caixa de entrada
  @Get('publications') @Perm('publicacoes', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(pageSchema.extend({
      source: z.enum(PUB_SOURCES).optional(), status: z.enum(PUB_STATUS).optional(), processId: uuid.optional(), clientId: uuid.optional(), from: date.optional(), to: date.optional(),
      assigneeId: uuid.optional(), mine: qbool.optional(), unread: qbool.optional(), pending: qbool.optional(), risk: z.enum(['baixo', 'normal', 'alto']).optional(),
      linkStatus: z.enum(['nao_vinculada', 'sugerida', 'ambigua', 'vinculada']).optional(), relation: z.enum(RELATIONS).optional(), oabId: uuid.optional(),
    }), q));
  }

  @Get('publications/process-search') @Perm('publicacoes', 'view')
  processSearch(@Auth() a: OrgContext, @Query('q') q: string) { return this.s.searchProcesses(a, parse(z.string().trim().min(2).max(60), q)); }

  @Get('publications/:id') @Perm('publicacoes', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post('publications') @Perm('publicacoes', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.create(a, parse(z.object({
      source: z.enum(['domicilio', 'manual', 'outro']), availableAt: date, court: z.string().trim().max(40).nullable().optional(), organ: z.string().trim().max(300).nullable().optional(),
      kind: z.string().trim().max(80).nullable().optional(), processNumber: z.string().trim().max(40).nullable().optional(), text: z.string().trim().min(10).max(200_000),
      link: z.string().url().startsWith('https://').nullable().optional(), assigneeId: uuid.nullable().optional(), externalId: z.string().trim().max(120).nullable().optional(),
    }), b));
  }

  @Post('publications/:id/read') @HttpCode(200) @Perm('publicacoes', 'view')
  read(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.markRead(a, parse(uuid, id), parse(z.object({ read: z.boolean().default(true) }), b ?? {}).read); }

  @Patch('publications/:id') @Perm('publicacoes', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.updateMeta(a, parse(uuid, id), parse(z.object({ notes: z.string().max(20_000).nullable().optional(), risk: z.enum(['baixo', 'normal', 'alto']).optional(), assigneeId: uuid.nullable().optional(), reviewerId: uuid.nullable().optional() }).strict(), b));
  }

  @Post('publications/:id/link') @HttpCode(200) @Perm('publicacoes', 'edit')
  link(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(z.object({ processId: uuid.nullable(), reason: z.string().trim().max(500).nullable().optional() }), b);
    return this.s.link(a, parse(uuid, id), x.processId, x.reason);
  }

  @Post('publications/:id/relation') @HttpCode(200) @Perm('publicacoes', 'edit')
  relation(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.setRelation(a, parse(uuid, id), parse(z.object({ relation: z.enum(RELATIONS), relatedId: uuid.nullable().optional(), reason: z.string().trim().min(3).max(500) }), b));
  }

  @Post('publications/:id/status') @HttpCode(200) @Perm('publicacoes', 'edit')
  status(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.transition(a, parse(uuid, id), parse(z.object({ to: z.enum(PUB_STATUS), note: z.string().trim().max(2000).nullable().optional() }), b));
  }
}
