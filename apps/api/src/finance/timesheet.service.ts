import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks } from '../common/scope';

export interface TimeInput {
  startedAt: string; endedAt?: string | null; minutes?: number | null; description: string; billable?: boolean; rate?: string | null;
  caseId?: string | null; processId?: string | null; taskId?: string | null; contactId?: string | null;
}

/**
 * Timesheet (15.04): cronômetro ou lançamento manual; sobreposição do mesmo profissional é bloqueada;
 * só horas aprovadas por outra pessoa podem ser faturadas. Quem não aprova vê só as próprias horas;
 * quem aprova vê as das suas equipes (administrador vê todas).
 */
@Injectable()
export class TimesheetService {
  constructor(private db: DbService, private audit: AuditService) {}

  private async visibleUsers(tx: Tx, a: OrgContext): Promise<string[] | null> {
    if (a.roleKey === 'admin' || a.roleKey === 'gestor') return null;
    if (!can(a.permissions, 'timesheet', 'approve')) return [a.userId];
    // Perfil financeiro aprova horas de todo o escritório; demais aprovadores, das próprias equipes.
    if (a.roleKey === 'financeiro' || !a.teamIds.length) return a.roleKey === 'financeiro' ? null : [a.userId];
    const m = await tx.teamMember.findMany({ where: { teamId: { in: a.teamIds } }, select: { userId: true } });
    return [...new Set([a.userId, ...m.map((x) => x.userId)])];
  }

  list(a: OrgContext, q: { userId?: string; status?: string; from?: string; to?: string; caseId?: string; contactId?: string; billable?: boolean; invoiceable?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const users = await this.visibleUsers(tx, a);
      if (q.userId && users && !users.includes(q.userId)) throw new ForbiddenException('Sem acesso às horas deste profissional');
      const where: Prisma.TimeEntryWhereInput = {
        ...(q.userId ? { userId: q.userId } : users ? { userId: { in: users } } : {}),
        ...(q.status ? { status: q.status } : {}), ...(q.caseId ? { caseId: q.caseId } : {}), ...(q.contactId ? { contactId: q.contactId } : {}),
        ...(q.billable !== undefined ? { billable: q.billable } : {}),
        ...(q.invoiceable ? { status: 'aprovado', billable: true, invoiceId: null } : {}),
        ...(q.from || q.to ? { startedAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } } : {}),
      };
      const rows = await tx.timeEntry.findMany({ where, orderBy: { startedAt: 'desc' }, take: 500 });
      const names = await tx.membership.findMany({ where: { userId: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { userId: true, user: { select: { name: true } } } });
      const totals = { minutes: 0, billableMinutes: 0, amount: 0 };
      for (const r of rows) {
        const m = r.minutes ?? 0;
        totals.minutes += m;
        if (r.billable) { totals.billableMinutes += m; totals.amount += Math.round((m / 60) * Number(r.rate ?? 0) * 100); }
      }
      const running = await tx.timeEntry.findFirst({ where: { userId: a.userId, endedAt: null } });
      return { rows, running, totals: { ...totals, amount: (totals.amount / 100).toFixed(2) }, names: Object.fromEntries(names.map((n) => [n.userId, n.user.name])) };
    });
  }

  /** Conflitos de horário do mesmo profissional (intervalos semiabertos). */
  private async overlaps(tx: Tx, userId: string, start: Date, end: Date, exceptId?: string) {
    return tx.timeEntry.findMany({
      where: { userId, id: exceptId ? { not: exceptId } : undefined, status: { not: 'rejeitado' }, startedAt: { lt: end }, OR: [{ endedAt: { gt: start } }, { endedAt: null }] },
      select: { id: true, startedAt: true, endedAt: true, description: true },
    });
  }

  private async assertRefs(tx: Tx, a: OrgContext, b: Partial<TimeInput>) {
    await assertLinks(tx, a, { processId: b.processId, caseId: b.caseId });
    if (b.taskId && !(await tx.task.findFirst({ where: { id: b.taskId }, select: { id: true } }))) throw new NotFoundException('Tarefa não encontrada');
    if (b.contactId && !(await tx.contact.findFirst({ where: { id: b.contactId }, select: { id: true } }))) throw new NotFoundException('Contato não encontrado');
  }

  /** Contato do caso (para faturar) e tarifa do acordo por hora, quando houver. */
  private async defaults(tx: Tx, b: Partial<TimeInput>) {
    let contactId = b.contactId ?? null;
    if (!contactId && b.caseId) contactId = (await tx.case.findFirst({ where: { id: b.caseId }, select: { clientId: true } }))?.clientId ?? null;
    let rate = b.rate ?? null;
    if (!rate && (b.caseId || contactId)) {
      const fee = await tx.feeAgreement.findFirst({ where: { status: 'ativo', hourlyRate: { not: null }, OR: [...(b.caseId ? [{ caseId: b.caseId }] : []), ...(contactId ? [{ contactId }] : [])] }, orderBy: { createdAt: 'desc' } });
      rate = fee?.hourlyRate?.toString() ?? null;
    }
    return { contactId, rate };
  }

  private span(b: { startedAt: string; endedAt?: string | null; minutes?: number | null }) {
    const start = new Date(b.startedAt);
    const end = b.endedAt ? new Date(b.endedAt) : b.minutes ? new Date(start.getTime() + b.minutes * 60_000) : null;
    if (!end) throw new BadRequestException('Informe o fim ou a duração');
    if (end <= start) throw new BadRequestException('O fim deve ser depois do início');
    if (end.getTime() - start.getTime() > 16 * 3_600_000) throw new BadRequestException('Lançamento acima de 16 horas: divida em períodos');
    if (end.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Não lance horas no futuro');
    return { start, end, minutes: Math.round((end.getTime() - start.getTime()) / 60_000) };
  }

  create(a: OrgContext, b: TimeInput) {
    return this.db.tenant(a, async (tx) => {
      await this.assertRefs(tx, a, b);
      const { start, end, minutes } = this.span(b);
      const conflicts = await this.overlaps(tx, a.userId, start, end);
      if (conflicts.length) throw new ConflictException({ message: 'Horário sobreposto a outro lançamento seu', conflicts });
      const d = await this.defaults(tx, b);
      const r = await tx.timeEntry.create({ data: {
        organizationId: a.orgId, userId: a.userId, caseId: b.caseId ?? null, processId: b.processId ?? null, taskId: b.taskId ?? null, contactId: d.contactId,
        startedAt: start, endedAt: end, minutes, description: b.description, billable: b.billable ?? true, rate: d.rate,
      } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'time.create', entityType: 'time', entityId: r.id, changes: { minutes }, ip: a.ip });
      return r;
    });
  }

  start(a: OrgContext, b: Omit<TimeInput, 'startedAt' | 'endedAt' | 'minutes'>) {
    return this.db.tenant(a, async (tx) => {
      await this.assertRefs(tx, a, b);
      if (await tx.timeEntry.findFirst({ where: { userId: a.userId, endedAt: null } })) throw new ConflictException('Já há um cronômetro em andamento; pare-o antes');
      const now = new Date();
      const conflicts = await this.overlaps(tx, a.userId, now, new Date(now.getTime() + 60_000));
      if (conflicts.length) throw new ConflictException({ message: 'Horário sobreposto a outro lançamento seu', conflicts });
      const d = await this.defaults(tx, b);
      return tx.timeEntry.create({ data: { organizationId: a.orgId, userId: a.userId, caseId: b.caseId ?? null, processId: b.processId ?? null, taskId: b.taskId ?? null, contactId: d.contactId, startedAt: now, description: b.description, billable: b.billable ?? true, rate: d.rate } });
    });
  }

  stop(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.timeEntry.findFirst({ where: { userId: a.userId, endedAt: null } });
      if (!r) throw new NotFoundException('Nenhum cronômetro em andamento');
      const end = new Date();
      const minutes = Math.max(1, Math.round((end.getTime() - r.startedAt.getTime()) / 60_000));
      const conflicts = await this.overlaps(tx, a.userId, r.startedAt, end, r.id);
      if (conflicts.length) throw new ConflictException({ message: 'O período do cronômetro se sobrepõe a outro lançamento; ajuste manualmente', conflicts });
      return tx.timeEntry.update({ where: { id: r.id }, data: { endedAt: end, minutes } });
    });
  }

  update(a: OrgContext, id: string, b: Partial<TimeInput>) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.timeEntry.findFirst({ where: { id, userId: a.userId } });
      if (!r) throw new NotFoundException('Lançamento não encontrado');
      if (!['rascunho', 'rejeitado'].includes(r.status) || !r.endedAt) throw new ConflictException('Só lançamentos em rascunho ou rejeitados podem ser alterados');
      await this.assertRefs(tx, a, b);
      const s = this.span({ startedAt: b.startedAt ?? r.startedAt.toISOString(), endedAt: b.endedAt ?? (b.minutes ? null : r.endedAt.toISOString()), minutes: b.minutes });
      const conflicts = await this.overlaps(tx, a.userId, s.start, s.end, id);
      if (conflicts.length) throw new ConflictException({ message: 'Horário sobreposto a outro lançamento seu', conflicts });
      return tx.timeEntry.update({ where: { id }, data: { startedAt: s.start, endedAt: s.end, minutes: s.minutes, description: b.description, billable: b.billable, rate: b.rate, caseId: b.caseId, processId: b.processId, taskId: b.taskId, contactId: b.contactId, status: 'rascunho', reviewNote: null } });
    });
  }

  remove(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.timeEntry.findFirst({ where: { id, userId: a.userId } });
      if (!r) throw new NotFoundException('Lançamento não encontrado');
      if (!['rascunho', 'rejeitado'].includes(r.status)) throw new ConflictException('Lançamento enviado não pode ser excluído');
      await tx.timeEntry.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'time.delete', entityType: 'time', entityId: id, changes: { minutes: r.minutes }, ip: a.ip });
      return { ok: true };
    });
  }

  submit(a: OrgContext, ids: string[]) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.timeEntry.updateMany({ where: { id: { in: ids }, userId: a.userId, status: { in: ['rascunho', 'rejeitado'] }, endedAt: { not: null } }, data: { status: 'enviado' } });
      return { submitted: r.count };
    });
  }

  review(a: OrgContext, b: { ids: string[]; decision: 'aprovar' | 'rejeitar'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      if (b.decision === 'rejeitar' && !b.note?.trim()) throw new BadRequestException('Informe o motivo da rejeição');
      const users = await this.visibleUsers(tx, a);
      const rows = await tx.timeEntry.findMany({ where: { id: { in: b.ids }, status: 'enviado', ...(users ? { userId: { in: users } } : {}) } });
      const own = rows.filter((r) => r.userId === a.userId);
      if (own.length && a.roleKey !== 'admin') throw new ForbiddenException('Ninguém aprova as próprias horas');
      const r = await tx.timeEntry.updateMany({ where: { id: { in: rows.map((x) => x.id) } }, data: { status: b.decision === 'aprovar' ? 'aprovado' : 'rejeitado', reviewedById: a.userId, reviewedAt: new Date(), reviewNote: b.note ?? null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `time.${b.decision}`, entityType: 'time', changes: { ids: rows.map((x) => x.id), note: b.note ?? null }, ip: a.ip });
      return { updated: r.count };
    });
  }
}
