import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Visibility } from '@prisma/client';
import { AuditService, diff } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { visibleCases, visibleProcesses } from '../common/visibility';
import { NotificationsService } from '../notifications/notifications.service';

export const CASE_STATUSES = ['aberto', 'em_andamento', 'suspenso', 'concluido', 'arquivado'] as const;
// Máquina de estados (06.03, 06.06)
const CASE_TRANSITIONS: Record<string, string[]> = {
  aberto: ['em_andamento', 'suspenso', 'concluido'],
  em_andamento: ['aberto', 'suspenso', 'concluido'],
  suspenso: ['em_andamento', 'concluido'],
  concluido: ['arquivado', 'em_andamento'],
  arquivado: ['em_andamento'],
};
const NEEDS_REASON = new Set(['suspenso', 'concluido', 'arquivado']);

export interface CaseInput {
  title: string;
  clientId: string;
  area?: string;
  objective?: string;
  description?: string;
  responsibleId: string;
  visibility?: Visibility;
  teamId?: string | null;
  tags?: string[];
  originLeadId?: string;
  originAttendanceId?: string;
}

export async function nextNumber(tx: Tx, orgId: string, key: string) {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("organizationId", key, value) VALUES (${orgId}::uuid, ${key}, 1)
    ON CONFLICT ("organizationId", key) DO UPDATE SET value = "Counter".value + 1
    RETURNING value`;
  return rows[0].value;
}

@Injectable()
export class CasesService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  /** Garante que o usuário pode ver/alterar o caso; devolve-o. */
  async getVisible(tx: Tx, a: OrgContext, id: string) {
    const c = await tx.case.findFirst({ where: { AND: [{ id }, await visibleCases(tx, a)] } });
    if (!c) throw new NotFoundException('Caso não encontrado');
    return c;
  }

  private async validateRefs(tx: Tx, a: OrgContext, d: Partial<CaseInput>) {
    if (d.clientId && !(await tx.contact.findFirst({ where: { id: d.clientId, mergedIntoId: null } }))) throw new BadRequestException('Cliente inválido');
    if (d.responsibleId && !(await tx.membership.findFirst({ where: { organizationId: a.orgId, userId: d.responsibleId, status: 'ACTIVE' } }))) {
      throw new BadRequestException('Responsável não pertence ao escritório');
    }
    if (d.teamId && !(await tx.team.findUnique({ where: { id: d.teamId } }))) throw new BadRequestException('Equipe inválida');
    if (d.visibility === 'TEAM' && !d.teamId) throw new BadRequestException('Selecione a equipe para compartilhar');
  }

  async createInTx(tx: Tx, a: OrgContext, d: CaseInput) {
    await this.validateRefs(tx, a, d);
    const number = await nextNumber(tx, a.orgId, 'case');
    const c = await tx.case.create({ data: { ...d, organizationId: a.orgId, number, status: 'aberto' } });
    await tx.caseParty.create({ data: { organizationId: a.orgId, caseId: c.id, contactId: d.clientId, role: 'cliente' } });
    await tx.contact.update({ where: { id: d.clientId }, data: { isClient: true } });
    await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.created', entityType: 'case', entityId: c.id, changes: { number, title: c.title, origemLead: d.originLeadId ?? null }, ip: a.ip });
    if (d.responsibleId !== a.userId) {
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [d.responsibleId], kind: 'case', title: `Caso #${number} atribuído a você`, body: c.title, link: `/casos/${c.id}`, sourceType: 'case', sourceId: c.id, dedupKey: `case-resp:${c.id}:${d.responsibleId}` });
    }
    return c;
  }

  create(a: OrgContext, d: CaseInput) {
    return this.db.tenant(a, (tx) => this.createInTx(tx, a, d));
  }

  list(a: OrgContext, f: { q?: string; status?: string; area?: string; responsibleId?: string; teamId?: string; tag?: string; clientId?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const where: Prisma.CaseWhereInput = {
        AND: [
          await visibleCases(tx, a),
          {
            status: f.status, area: f.area, responsibleId: f.responsibleId, teamId: f.teamId, clientId: f.clientId,
            ...(f.tag ? { tags: { has: f.tag } } : {}),
            ...(f.q ? { OR: [{ title: { contains: f.q, mode: 'insensitive' } }, ...(/^\d+$/.test(f.q) ? [{ number: Number(f.q) }] : [])] } : {}),
          },
        ],
      };
      const [rows, total] = await Promise.all([
        tx.case.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
        tx.case.count({ where }),
      ]);
      const clients = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.clientId) } }, select: { id: true, name: true } });
      return { total, rows: rows.map((r) => ({ ...r, clientName: clients.find((c) => c.id === r.clientId)?.name })) };
    });
  }

  /** Pasta digital (06.02). */
  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.getVisible(tx, a, id);
      const procWhere = await visibleProcesses(tx, a);
      const [client, parties, processes, attendances, grants, history, hiddenProcesses] = await Promise.all([
        tx.contact.findUnique({ where: { id: c.clientId } }),
        tx.caseParty.findMany({ where: { caseId: id }, orderBy: { createdAt: 'asc' } }),
        tx.legalProcess.findMany({ where: { AND: [{ caseId: id }, procWhere] }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] }),
        tx.attendance.findMany({ where: { caseId: id }, orderBy: { scheduledAt: 'desc' } }),
        tx.accessGrant.findMany({ where: { entityType: 'case', entityId: id } }),
        tx.auditLog.findMany({ where: { entityType: 'case', entityId: id }, orderBy: { seq: 'desc' }, take: 100 }),
        tx.legalProcess.count({ where: { caseId: id, NOT: procWhere } }),
      ]);
      const contacts = await tx.contact.findMany({ where: { id: { in: parties.map((p) => p.contactId) } }, select: { id: true, name: true, kind: true } });
      return {
        case: c,
        client,
        parties: parties.map((p) => ({ ...p, contact: contacts.find((x) => x.id === p.contactId) })),
        processes,
        hiddenProcesses,
        attendances: attendances.map((r) => (r.professionalId === a.userId || a.roleKey === 'admin' ? r : { ...r, confidentialNotes: r.confidentialNotes ? '[restrito]' : null })),
        grants,
        history: history.map((h) => ({ ...h, seq: h.seq.toString() })),
        // Abas de módulos ainda não implementados nesta fase
        pending: { documentos: 'fase 4', tarefas: 'fase 3', honorarios: 'fase 4' },
      };
    });
  }

  update(a: OrgContext, id: string, d: Partial<CaseInput>) {
    return this.db.tenant(a, async (tx) => {
      const before = await this.getVisible(tx, a, id);
      await this.validateRefs(tx, a, { ...d, teamId: d.teamId ?? before.teamId, visibility: d.visibility ?? before.visibility });
      if (d.clientId && d.clientId !== before.clientId) {
        await tx.caseParty.upsert({ where: { caseId_contactId_role: { caseId: id, contactId: d.clientId, role: 'cliente' } }, create: { organizationId: a.orgId, caseId: id, contactId: d.clientId, role: 'cliente' }, update: {} });
      }
      const c = await tx.case.update({ where: { id }, data: d });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.updated', entityType: 'case', entityId: id, changes: diff(before, d), ip: a.ip });
      return c;
    });
  }

  /** Alteração de status com motivo e revisão de pendências (06.06). Arquivar não apaga nada. */
  changeStatus(a: OrgContext, id: string, status: string, reason?: string, summary?: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.getVisible(tx, a, id);
      if (c.status === status) return { case: c, pendencies: [] };
      if (!CASE_TRANSITIONS[c.status]?.includes(status)) throw new BadRequestException(`Transição não permitida: ${c.status} → ${status}`);
      if (NEEDS_REASON.has(status) && !reason?.trim()) throw new BadRequestException('Informe o motivo');
      const pendencies: string[] = [];
      if (status === 'concluido' || status === 'arquivado') {
        const activeProc = await tx.legalProcess.count({ where: { caseId: id, status: 'ativo' } });
        if (activeProc) pendencies.push(`${activeProc} processo(s) ainda ativo(s) neste caso`);
      }
      const reopening = ['concluido', 'arquivado'].includes(c.status);
      const updated = await tx.case.update({
        where: { id },
        data: { status, statusReason: reason?.trim() ?? null, ...(status === 'concluido' && summary ? { closedSummary: summary } : {}) },
      });
      await this.audit.log(tx, {
        orgId: a.orgId, actorId: a.userId, action: reopening ? 'case.reopened' : 'case.status_changed', entityType: 'case', entityId: id,
        changes: { de: c.status, para: status, motivo: reason ?? null, pendencias: pendencies }, ip: a.ip,
      });
      return { case: updated, pendencies };
    });
  }

  addParty(a: OrgContext, id: string, contactId: string, role: string) {
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, id);
      if (!(await tx.contact.findFirst({ where: { id: contactId, mergedIntoId: null } }))) throw new BadRequestException('Contato inválido');
      const p = await tx.caseParty.create({ data: { organizationId: a.orgId, caseId: id, contactId, role } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.party_added', entityType: 'case', entityId: id, changes: { contactId, role }, ip: a.ip });
      return p;
    });
  }

  removeParty(a: OrgContext, id: string, partyId: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.getVisible(tx, a, id);
      const p = await tx.caseParty.findFirst({ where: { id: partyId, caseId: id } });
      if (!p) throw new NotFoundException('Vínculo não encontrado');
      if (p.role === 'cliente' && p.contactId === c.clientId) throw new BadRequestException('Altere o cliente principal antes de remover este vínculo');
      await tx.caseParty.delete({ where: { id: partyId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.party_removed', entityType: 'case', entityId: id, changes: { contactId: p.contactId, role: p.role }, ip: a.ip });
    });
  }

  /** Concessões de acesso a casos privados (03.03). Só o responsável ou administrador concede. */
  setGrants(a: OrgContext, id: string, userIds: string[]) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.getVisible(tx, a, id);
      if (c.responsibleId !== a.userId && a.roleKey !== 'admin') throw new ForbiddenException('Só o responsável ou um administrador altera o acesso');
      const valid = await tx.membership.count({ where: { organizationId: a.orgId, userId: { in: userIds } } });
      if (valid !== new Set(userIds).size) throw new BadRequestException('Usuário inválido');
      const before = await tx.accessGrant.findMany({ where: { entityType: 'case', entityId: id } });
      await tx.accessGrant.deleteMany({ where: { entityType: 'case', entityId: id, userId: { notIn: userIds } } });
      for (const userId of userIds) {
        await tx.accessGrant.upsert({ where: { entityType_entityId_userId: { entityType: 'case', entityId: id, userId } }, create: { organizationId: a.orgId, entityType: 'case', entityId: id, userId }, update: {} });
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.access_changed', entityType: 'case', entityId: id, changes: { antes: before.map((g) => g.userId), depois: userIds }, ip: a.ip });
    });
  }

  /** Visão Kanban por status (06.03). */
  kanban(a: OrgContext, f: { area?: string; teamId?: string; tag?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.case.findMany({
        where: { AND: [await visibleCases(tx, a), { area: f.area, teamId: f.teamId, ...(f.tag ? { tags: { has: f.tag } } : {}), status: { not: 'arquivado' } }] },
        orderBy: { updatedAt: 'desc' },
        take: 1000,
      });
      const clients = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.clientId) } }, select: { id: true, name: true } });
      return CASE_STATUSES.filter((s) => s !== 'arquivado').map((s) => ({
        status: s,
        cards: rows.filter((r) => r.status === s).map((r) => ({ ...r, clientName: clients.find((c) => c.id === r.clientId)?.name })),
      }));
    });
  }
}
