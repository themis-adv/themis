import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService, diff } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { randomToken, sha256 } from '../common/crypto';
import { DbService } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { PermissionMap, sanitizePermissions } from '../common/permissions';
import { AuthService } from '../auth/auth.service';
import { normalizeEmail } from '../common/validation';

const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;
export const ONBOARDING_STEPS = ['sociedade', 'oabs', 'equipe', 'areas', 'calendario', 'importacao', 'preferencias'] as const;
// Campos que impactam documentos e faturas: alterações geram versão (01.06)
const VERSIONED = ['name', 'legalName', 'cnpj', 'oabSociety', 'address', 'documentFooter', 'defaultSignature', 'logoUrl'] as const;

@Injectable()
export class OrgService {
  constructor(private db: DbService, private audit: AuditService, private mail: MailService, private auth: AuthService) {}

  // ---------- Escritório (01.06) ----------

  getOrg(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.organization.findUniqueOrThrow({ where: { id: a.orgId } }));
  }

  updateOrg(a: OrgContext, data: Record<string, any>) {
    return this.db.tenant(a, async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId } });
      const updated = await tx.organization.update({ where: { id: a.orgId }, data });
      const changes = diff(before, data);
      if (Object.keys(changes).some((k) => (VERSIONED as readonly string[]).includes(k))) {
        await tx.organizationVersion.create({
          data: { organizationId: a.orgId, createdById: a.userId, data: Object.fromEntries(VERSIONED.map((k) => [k, (before as any)[k]])) },
        });
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'org.updated', entityType: 'organization', entityId: a.orgId, changes, ip: a.ip });
      return updated;
    });
  }

  listOrgVersions(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.organizationVersion.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }));
  }

  // ---------- Onboarding (01.05) ----------

  async saveOnboarding(a: OrgContext, step: string, data: Record<string, unknown>) {
    return this.db.tenant(a, async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId } });
      const ob = (org.onboarding as any) ?? {};
      const done = new Set<string>(ob.done ?? []);
      done.add(step);
      const idx = ONBOARDING_STEPS.indexOf(step as any);
      const next = ONBOARDING_STEPS[idx + 1] ?? 'conclusao';
      const onboarding = { ...ob, step: next, done: [...done], data: { ...(ob.data ?? {}), [step]: data } };
      await tx.organization.update({ where: { id: a.orgId }, data: { onboarding } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'onboarding.step', entityType: 'organization', entityId: a.orgId, changes: { step }, ip: a.ip });
      return onboarding;
    });
  }

  finishOnboarding(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      await tx.organization.update({ where: { id: a.orgId }, data: { onboardingDoneAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'onboarding.finished', entityType: 'organization', entityId: a.orgId, ip: a.ip });
    });
  }

  /** Checklist de implantação derivado de dados reais. */
  checklist(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId } });
      const [members, teams, contacts, processes, mfa] = await Promise.all([
        tx.membership.count({ where: { organizationId: a.orgId } }),
        tx.team.count(),
        tx.contact.count(),
        tx.legalProcess.count(),
        this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } }).then((u) => !!u.mfaEnabledAt),
      ]);
      return [
        { key: 'dados', label: 'Dados do escritório (razão social, CNPJ, endereço)', done: !!(org.legalName && org.cnpj) },
        { key: 'mfa', label: 'Ativar verificação em duas etapas', done: mfa },
        { key: 'equipe', label: 'Convidar a equipe', done: members > 1 },
        { key: 'equipes', label: 'Organizar equipes', done: teams > 0 },
        { key: 'contatos', label: 'Cadastrar ou importar clientes', done: contacts > 0 },
        { key: 'processos', label: 'Cadastrar processos', done: processes > 0 },
      ];
    });
  }

  // ---------- Membros e convites (03.01) ----------

  listMembers(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const ms = await tx.membership.findMany({ where: { organizationId: a.orgId }, include: { role: { select: { id: true, key: true, name: true } } } });
      const users = await this.db.raw.user.findMany({ where: { id: { in: ms.map((m) => m.userId) } }, select: { id: true, name: true, email: true, mfaEnabledAt: true } });
      const invites = await tx.invite.findMany({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, include: { role: { select: { name: true } } }, orderBy: { createdAt: 'desc' } });
      return {
        members: ms.map((m) => {
          const u = users.find((x) => x.id === m.userId)!;
          return { id: m.id, userId: m.userId, name: u.name, email: u.email, mfa: !!u.mfaEnabledAt, status: m.status, oab: m.oab, role: m.role };
        }),
        invites: invites.map((i) => ({ id: i.id, email: i.email, role: i.role.name, expiresAt: i.expiresAt, createdAt: i.createdAt })),
      };
    });
  }

  async invite(a: OrgContext, emailRaw: string, roleId: string, teamId?: string) {
    const email = normalizeEmail(emailRaw);
    const token = randomToken();
    const org = await this.db.tenant(a, async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId } });
      if (!role) throw new BadRequestException('Perfil inválido');
      if (role.key === 'admin' && a.roleKey !== 'admin') throw new ForbiddenException('Só administradores convidam administradores');
      await this.checkLimit(tx, a, 'users');
      const existingUser = await this.db.raw.user.findUnique({ where: { email } });
      if (existingUser && (await tx.membership.findFirst({ where: { userId: existingUser.id } }))) {
        throw new ConflictException('Esta pessoa já é membro do escritório');
      }
      await tx.invite.updateMany({ where: { email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
      const inv = await tx.invite.create({
        data: { organizationId: a.orgId, email, roleId, teamId, tokenHash: sha256(token), invitedById: a.userId, expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'member.invited', entityType: 'invite', entityId: inv.id, changes: { email, role: role.key }, ip: a.ip });
      return tx.organization.findUniqueOrThrow({ where: { id: a.orgId } });
    });
    await this.mail.send(email, `Convite para o escritório ${org.name} no THEMIS`,
      `${a.name} convidou você para o escritório "${org.name}" no THEMIS.\n\nAceite o convite:\n${process.env.APP_URL}/convite?token=${token}\n\nO convite expira em 7 dias.`);
  }

  revokeInvite(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.invite.updateMany({ where: { id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!r.count) throw new NotFoundException('Convite não encontrado');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'member.invite_revoked', entityType: 'invite', entityId: id, ip: a.ip });
    });
  }

  /** Consulta pública do convite (para a tela de aceite). */
  async inviteInfo(token: string) {
    return this.db.system(async (tx) => {
      const inv = await tx.invite.findUnique({ where: { tokenHash: sha256(token) } });
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new BadRequestException('Convite inválido ou expirado');
      const org = await tx.organization.findUniqueOrThrow({ where: { id: inv.organizationId } });
      const hasAccount = !!(await tx.user.findUnique({ where: { email: inv.email } }));
      return { email: inv.email, orgName: org.name, hasAccount };
    });
  }

  /**
   * Aceite de convite. Se a pessoa não tem conta, cria com a senha informada (o link no e-mail comprova a posse).
   * Se já tem, precisa estar autenticada com o mesmo e-mail.
   */
  async acceptInvite(token: string, opts: { userId?: string; name?: string; password?: string }, ip: string | null) {
    const passwordHash = opts.password ? await this.auth.hashPassword(opts.password) : null;
    return this.db.system(async (tx) => {
      const inv = await tx.invite.findUnique({ where: { tokenHash: sha256(token) } });
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new BadRequestException('Convite inválido ou expirado');
      let user = await tx.user.findUnique({ where: { email: inv.email } });
      if (user) {
        if (opts.userId !== user.id) throw new ForbiddenException('Entre com a conta do e-mail convidado para aceitar');
      } else {
        if (!opts.name || !passwordHash) throw new BadRequestException('Informe nome e senha para criar sua conta');
        user = await tx.user.create({ data: { email: inv.email, name: opts.name, passwordHash, emailVerifiedAt: new Date() } });
      }
      const claimed = await tx.invite.updateMany({ where: { id: inv.id, acceptedAt: null }, data: { acceptedAt: new Date() } });
      if (!claimed.count) throw new BadRequestException('Convite já utilizado');
      await tx.membership.create({ data: { organizationId: inv.organizationId, userId: user.id, roleId: inv.roleId } });
      if (inv.teamId) {
        await tx.teamMember.create({ data: { organizationId: inv.organizationId, teamId: inv.teamId, userId: user.id } }).catch(() => undefined);
      }
      await this.audit.log(tx, { orgId: inv.organizationId, actorId: user.id, action: 'member.joined', entityType: 'membership', entityId: user.id, ip });
      return { orgId: inv.organizationId, email: user.email };
    });
  }

  updateMember(a: OrgContext, membershipId: string, data: { roleId?: string; status?: 'ACTIVE' | 'SUSPENDED'; oab?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: membershipId }, include: { role: true } });
      if (!m) throw new NotFoundException('Membro não encontrado');
      if (data.roleId) {
        const role = await tx.role.findUnique({ where: { id: data.roleId } });
        if (!role) throw new BadRequestException('Perfil inválido');
        if ((role.key === 'admin' || m.role.key === 'admin') && a.roleKey !== 'admin') throw new ForbiddenException('Só administradores alteram administradores');
      }
      if (m.userId === a.userId && (data.status === 'SUSPENDED' || (data.roleId && data.roleId !== m.roleId))) {
        throw new BadRequestException('Você não pode suspender ou rebaixar a si mesmo');
      }
      if (m.role.key === 'admin' && (data.status === 'SUSPENDED' || (data.roleId && data.roleId !== m.roleId))) {
        const admins = await tx.membership.count({ where: { roleId: m.roleId, status: 'ACTIVE' } });
        if (admins <= 1) throw new BadRequestException('O escritório precisa de pelo menos um administrador ativo');
      }
      const updated = await tx.membership.update({ where: { id: membershipId }, data });
      if (data.status === 'SUSPENDED') {
        // Revogação imediata: encerra sessões apontadas para este escritório.
        await this.db.raw.session.updateMany({ where: { userId: m.userId, activeOrgId: a.orgId, revokedAt: null }, data: { activeOrgId: null } });
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'member.updated', entityType: 'membership', entityId: membershipId, changes: diff(m, data), ip: a.ip });
      return updated;
    });
  }

  // ---------- Perfis (03.02) ----------

  listRoles(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.role.findMany({ orderBy: [{ system: 'desc' }, { name: 'asc' }], include: { _count: { select: { memberships: true } } } }));
  }

  createRole(a: OrgContext, name: string, permissions: unknown) {
    return this.db.tenant(a, async (tx) => {
      const key = 'custom_' + sha256(name + Date.now()).slice(0, 8);
      const role = await tx.role.create({ data: { organizationId: a.orgId, key, name, permissions: sanitizePermissions(permissions) as object } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'role.created', entityType: 'role', entityId: role.id, changes: { name, permissions: role.permissions }, ip: a.ip });
      return role;
    });
  }

  updateRole(a: OrgContext, id: string, data: { name?: string; permissions?: unknown }) {
    return this.db.tenant(a, async (tx) => {
      const role = await tx.role.findUnique({ where: { id } });
      if (!role) throw new NotFoundException('Perfil não encontrado');
      if (role.key === 'admin') throw new BadRequestException('O perfil Administrador não pode ser alterado');
      const permissions: PermissionMap | undefined = data.permissions ? sanitizePermissions(data.permissions) : undefined;
      const updated = await tx.role.update({ where: { id }, data: { name: data.name, permissions: permissions as object | undefined } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'role.updated', entityType: 'role', entityId: id, changes: diff(role, { name: data.name ?? role.name, permissions: permissions ?? role.permissions }), ip: a.ip });
      return updated;
    });
  }

  deleteRole(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const role = await tx.role.findUnique({ where: { id }, include: { _count: { select: { memberships: true } } } });
      if (!role) throw new NotFoundException('Perfil não encontrado');
      if (role.system) throw new BadRequestException('Perfis padrão não podem ser excluídos');
      if (role._count.memberships) throw new BadRequestException('Há membros com este perfil');
      await tx.role.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'role.deleted', entityType: 'role', entityId: id, changes: { name: role.name }, ip: a.ip });
    });
  }

  // ---------- Equipes e substituições (03.04) ----------

  listTeams(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.team.findMany({ include: { members: true }, orderBy: { name: 'asc' } }));
  }

  saveTeam(a: OrgContext, id: string | null, data: { name: string; leaderId?: string | null; substituteId?: string | null; memberIds: string[] }) {
    return this.db.tenant(a, async (tx) => {
      const valid = await tx.membership.findMany({ where: { organizationId: a.orgId, userId: { in: [...data.memberIds, data.leaderId, data.substituteId].filter(Boolean) as string[] } } });
      const validIds = new Set(valid.map((v) => v.userId));
      for (const u of [...data.memberIds, data.leaderId, data.substituteId]) if (u && !validIds.has(u)) throw new BadRequestException('Usuário não pertence ao escritório');
      const before = id ? await tx.team.findUnique({ where: { id }, include: { members: true } }) : null;
      if (id && !before) throw new NotFoundException('Equipe não encontrada');
      const team = id
        ? await tx.team.update({ where: { id }, data: { name: data.name, leaderId: data.leaderId ?? null, substituteId: data.substituteId ?? null } })
        : await tx.team.create({ data: { organizationId: a.orgId, name: data.name, leaderId: data.leaderId ?? null, substituteId: data.substituteId ?? null } });
      await tx.teamMember.deleteMany({ where: { teamId: team.id, userId: { notIn: data.memberIds } } });
      for (const userId of data.memberIds) {
        await tx.teamMember.upsert({ where: { teamId_userId: { teamId: team.id, userId } }, create: { organizationId: a.orgId, teamId: team.id, userId }, update: {} });
      }
      await this.audit.log(tx, {
        orgId: a.orgId, actorId: a.userId, action: id ? 'team.updated' : 'team.created', entityType: 'team', entityId: team.id,
        changes: { name: data.name, leaderId: data.leaderId, substituteId: data.substituteId, members: data.memberIds, antes: before?.members.map((m) => m.userId) }, ip: a.ip,
      });
      return team;
    });
  }

  deleteTeam(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const inUse = (await tx.case.count({ where: { teamId: id } })) + (await tx.legalProcess.count({ where: { teamId: id } }));
      if (inUse) throw new BadRequestException('Há casos ou processos compartilhados com esta equipe');
      await tx.team.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'team.deleted', entityType: 'team', entityId: id, ip: a.ip });
    });
  }

  /** Transferência em lote de responsabilidade (ausências). dryRun mostra o impacto antes da confirmação. */
  transferResponsibility(a: OrgContext, fromUserId: string, toUserId: string, scope: ('cases' | 'processes' | 'leads')[], dryRun: boolean) {
    return this.db.tenant(a, async (tx) => {
      const target = await tx.membership.findFirst({ where: { organizationId: a.orgId, userId: toUserId, status: 'ACTIVE' } });
      if (!target) throw new BadRequestException('Destinatário inválido ou suspenso');
      const counts = {
        cases: scope.includes('cases') ? await tx.case.count({ where: { responsibleId: fromUserId, status: { notIn: ['concluido', 'arquivado'] } } }) : 0,
        processes: scope.includes('processes') ? await tx.legalProcess.count({ where: { responsibleId: fromUserId, status: 'ativo' } }) : 0,
        leads: scope.includes('leads') ? await tx.lead.count({ where: { ownerId: fromUserId, stage: { notIn: ['contratado', 'perdido'] } } }) : 0,
      };
      if (dryRun) return { dryRun: true, counts };
      if (scope.includes('cases')) await tx.case.updateMany({ where: { responsibleId: fromUserId, status: { notIn: ['concluido', 'arquivado'] } }, data: { responsibleId: toUserId } });
      if (scope.includes('processes')) await tx.legalProcess.updateMany({ where: { responsibleId: fromUserId, status: 'ativo' }, data: { responsibleId: toUserId } });
      if (scope.includes('leads')) await tx.lead.updateMany({ where: { ownerId: fromUserId, stage: { notIn: ['contratado', 'perdido'] } }, data: { ownerId: toUserId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'responsibility.transferred', entityType: 'membership', entityId: fromUserId, changes: { para: toUserId, ...counts }, ip: a.ip });
      return { dryRun: false, counts };
    });
  }

  // ---------- Auditoria (03.05) ----------

  listAudit(a: OrgContext, f: { entityType?: string; entityId?: string; actorId?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const where = { organizationId: a.orgId, entityType: f.entityType, entityId: f.entityId, actorId: f.actorId };
      const [rows, total] = await Promise.all([
        tx.auditLog.findMany({ where, orderBy: { seq: 'desc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
        tx.auditLog.count({ where }),
      ]);
      const users = await this.db.raw.user.findMany({ where: { id: { in: rows.map((r) => r.actorId!).filter(Boolean) } }, select: { id: true, name: true } });
      return { total, rows: rows.map((r) => ({ ...r, seq: r.seq.toString(), actorName: users.find((u) => u.id === r.actorId)?.name ?? null })) };
    });
  }

  verifyAudit(a: OrgContext) {
    return this.db.tenant(a, (tx) => this.audit.verify(tx, a.orgId));
  }

  // ---------- Vistas salvas (02.04) ----------

  listViews(a: OrgContext, entity: string) {
    return this.db.tenant(a, (tx) => tx.savedView.findMany({ where: { entity, OR: [{ userId: a.userId }, { shared: true }] }, orderBy: { name: 'asc' } }));
  }

  createView(a: OrgContext, entity: string, name: string, filters: unknown, shared: boolean) {
    // Vista compartilhada guarda apenas filtros; cada usuário continua vendo só o que pode acessar.
    return this.db.tenant(a, (tx) => tx.savedView.create({ data: { organizationId: a.orgId, userId: a.userId, entity, name, filters: filters as object, shared } }));
  }

  deleteView(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.savedView.deleteMany({ where: { id, userId: a.userId } });
      if (!r.count) throw new NotFoundException('Vista não encontrada');
    });
  }

  // ---------- Limites do plano (20.06) ----------

  async checkLimit(tx: any, a: OrgContext, kind: 'users' | 'processes') {
    const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId } });
    const limit = (org.limits as any)?.[kind];
    if (limit == null) return;
    const used = kind === 'users'
      ? (await tx.membership.count({ where: { organizationId: a.orgId, status: 'ACTIVE' } })) + (await tx.invite.count({ where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }))
      : await tx.legalProcess.count({ where: { status: 'ativo' } });
    if (used >= limit) throw new ForbiddenException(`Limite do plano atingido (${kind}: ${limit})`);
  }
}
