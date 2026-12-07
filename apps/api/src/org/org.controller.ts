import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, NoOrg, OrgContext, Perm, Public } from '../common/auth-context';
import { isValidCNPJ, onlyDigits } from '../common/br-docs';
import { ACTIONS, MODULES } from '../common/permissions';
import { emailSchema, pageSchema, parse, passwordSchema, uuid } from '../common/validation';
import { ONBOARDING_STEPS, OrgService } from './org.service';

const orgSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).nullable(),
  cnpj: z.string().nullable().transform((v) => (v ? onlyDigits(v) : null)).refine((v) => !v || isValidCNPJ(v), 'CNPJ inválido'),
  oabSociety: z.string().trim().max(40).nullable(),
  address: z.object({ cep: z.string().max(9), logradouro: z.string().max(200), numero: z.string().max(20), complemento: z.string().max(100), bairro: z.string().max(100), cidade: z.string().max(100), uf: z.string().length(2) }).partial(),
  contacts: z.object({ email: z.string().email().or(z.literal('')), telefone: z.string().max(30), site: z.string().max(200) }).partial(),
  logoUrl: z.string().url().max(500).nullable(),
  documentFooter: z.string().max(1000).nullable(),
  defaultSignature: z.string().max(1000).nullable(),
  urgencyRules: z.object({ criticalDays: z.number().int().min(0).max(30), urgentDays: z.number().int().min(0).max(60), attentionDays: z.number().int().min(0).max(90) }).partial(),
}).partial();

@Controller()
export class OrgController {
  constructor(private org: OrgService) {}

  @Get('org') @Perm('dashboard', 'view')
  get(@Auth() a: OrgContext) { return this.org.getOrg(a); }

  @Patch('org') @Perm('configuracoes', 'edit')
  update(@Auth() a: OrgContext, @Body() body: unknown) { return this.org.updateOrg(a, parse(orgSchema, body)); }

  @Get('org/versions') @Perm('configuracoes', 'view')
  versions(@Auth() a: OrgContext) { return this.org.listOrgVersions(a); }

  @Get('org/checklist') @Perm('dashboard', 'view')
  checklist(@Auth() a: OrgContext) { return this.org.checklist(a); }

  @Put('org/onboarding/:step') @Perm('configuracoes', 'edit')
  onboarding(@Auth() a: OrgContext, @Param('step') step: string, @Body() body: unknown) {
    parse(z.enum(ONBOARDING_STEPS), step);
    return this.org.saveOnboarding(a, step, parse(z.record(z.string(), z.unknown()), body ?? {}));
  }

  @Post('org/onboarding/finish') @HttpCode(200) @Perm('configuracoes', 'edit')
  async finish(@Auth() a: OrgContext) { await this.org.finishOnboarding(a); return { ok: true }; }

  // Membros e convites
  @Get('members') @Perm('equipe', 'view')
  members(@Auth() a: OrgContext) { return this.org.listMembers(a); }

  @Post('members/invite') @Perm('equipe', 'create') @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async invite(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({ email: emailSchema, roleId: uuid, teamId: uuid.optional() }), body);
    await this.org.invite(a, b.email, b.roleId, b.teamId);
    return { ok: true };
  }

  @Delete('members/invites/:id') @Perm('equipe', 'delete')
  async revokeInvite(@Auth() a: OrgContext, @Param('id') id: string) { await this.org.revokeInvite(a, parse(uuid, id)); return { ok: true }; }

  @Patch('members/:id') @Perm('equipe', 'edit')
  updateMember(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.org.updateMember(a, parse(uuid, id), parse(z.object({ roleId: uuid, status: z.enum(['ACTIVE', 'SUSPENDED']), oab: z.string().trim().max(20).nullable() }).partial(), body));
  }

  @Post('members/transfer') @HttpCode(200) @Perm('equipe', 'edit')
  transfer(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({ fromUserId: uuid, toUserId: uuid, scope: z.array(z.enum(['cases', 'processes', 'leads'])).min(1), dryRun: z.boolean().default(true) }), body);
    return this.org.transferResponsibility(a, b.fromUserId, b.toUserId, b.scope, b.dryRun);
  }

  @Public() @Get('invites/:token')
  inviteInfo(@Param('token') token: string) { return this.org.inviteInfo(token); }

  @Public() @Post('invites/:token/accept-new') @Throttle({ default: { limit: 5, ttl: 60_000 } })
  acceptNew(@Param('token') token: string, @Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ name: z.string().trim().min(2).max(120), password: passwordSchema, acceptTerms: z.literal(true) }), body);
    return this.org.acceptInvite(token, { name: b.name, password: b.password }, req.ip ?? null);
  }

  @NoOrg() @Post('invites/:token/accept')
  accept(@Auth() a: AuthContext, @Param('token') token: string, @Req() req: Request) {
    return this.org.acceptInvite(token, { userId: a.userId }, req.ip ?? null);
  }

  // Perfis
  @Get('roles/catalog') @Perm('papeis', 'view')
  catalog() { return { modules: MODULES, actions: ACTIONS }; }

  @Get('roles') @Perm('equipe', 'view')
  roles(@Auth() a: OrgContext) { return this.org.listRoles(a); }

  @Post('roles') @Perm('papeis', 'create')
  createRole(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), permissions: z.record(z.string(), z.array(z.string())) }), body);
    return this.org.createRole(a, b.name, b.permissions);
  }

  @Patch('roles/:id') @Perm('papeis', 'edit')
  updateRole(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.org.updateRole(a, parse(uuid, id), parse(z.object({ name: z.string().trim().min(2).max(60), permissions: z.record(z.string(), z.array(z.string())) }).partial(), body));
  }

  @Delete('roles/:id') @Perm('papeis', 'delete')
  async deleteRole(@Auth() a: OrgContext, @Param('id') id: string) { await this.org.deleteRole(a, parse(uuid, id)); return { ok: true }; }

  // Equipes
  @Get('teams') @Perm('equipe', 'view')
  teams(@Auth() a: OrgContext) { return this.org.listTeams(a); }

  @Post('teams') @Perm('equipe', 'create')
  createTeam(@Auth() a: OrgContext, @Body() body: unknown) { return this.org.saveTeam(a, null, parse(teamSchema, body)); }

  @Put('teams/:id') @Perm('equipe', 'edit')
  updateTeam(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.org.saveTeam(a, parse(uuid, id), parse(teamSchema, body)); }

  @Delete('teams/:id') @Perm('equipe', 'delete')
  async deleteTeam(@Auth() a: OrgContext, @Param('id') id: string) { await this.org.deleteTeam(a, parse(uuid, id)); return { ok: true }; }

  // Auditoria
  @Get('audit') @Perm('auditoria', 'view')
  audit(@Auth() a: OrgContext, @Query() q: unknown) {
    const f = parse(pageSchema.extend({ entityType: z.string().max(40).optional(), entityId: z.string().max(64).optional(), actorId: uuid.optional() }), q);
    return this.org.listAudit(a, f);
  }

  @Get('audit/verify') @Perm('auditoria', 'view')
  verify(@Auth() a: OrgContext) { return this.org.verifyAudit(a); }

  // Vistas salvas
  @Get('views/:entity') @Perm('dashboard', 'view')
  views(@Auth() a: OrgContext, @Param('entity') entity: string) { return this.org.listViews(a, parse(viewEntity, entity)); }

  @Post('views/:entity') @Perm('dashboard', 'view')
  createView(@Auth() a: OrgContext, @Param('entity') entity: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), filters: z.record(z.string(), z.unknown()), shared: z.boolean().default(false) }), body);
    return this.org.createView(a, parse(viewEntity, entity), b.name, b.filters, b.shared);
  }

  @Delete('views/item/:id') @Perm('dashboard', 'view')
  async deleteView(@Auth() a: OrgContext, @Param('id') id: string) { await this.org.deleteView(a, parse(uuid, id)); return { ok: true }; }
}

const viewEntity = z.enum(['contacts', 'leads', 'attendances', 'cases', 'processes']);
const teamSchema = z.object({ name: z.string().trim().min(2).max(80), leaderId: uuid.nullable().optional(), substituteId: uuid.nullable().optional(), memberIds: z.array(uuid).max(500) });
