import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Task } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks, assertMembers, linkedScope, memberCanSee } from '../common/scope';
import { isValidTimeZone, todayIso, zonedToUtc } from '../common/urgency';
import { addDays, iso } from '../deadlines/engine';
import { approvedCalendar } from '../deadlines/deadlines.service';
import { NotificationsService } from '../notifications/notifications.service';
import { touchPublication } from '../publications/touch';
import { occurrences } from './recurrence';
import { emit } from '../common/events';

export const TASK_STATUS = ['a_fazer', 'em_andamento', 'em_revisao', 'concluida', 'cancelada'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];
export const PRIORITIES = ['baixa', 'normal', 'alta', 'urgente'] as const;
const OPEN: TaskStatus[] = ['a_fazer', 'em_andamento', 'em_revisao'];
const LOOKAHEAD_DAYS = Number(process.env.RECURRENCE_LOOKAHEAD_DAYS ?? 7);

export interface TaskInput {
  title: string;
  description?: string | null;
  caseId?: string | null;
  processId?: string | null;
  publicationId?: string | null;
  deadlineId?: string | null;
  eventId?: string | null;
  assigneeId: string;
  participantIds?: string[];
  priority?: (typeof PRIORITIES)[number];
  startAt?: string | null;
  dueAt?: string | null;
  requiresApproval?: boolean;
  approverId?: string | null;
  effortMinutes?: number | null;
  dependsOn?: string[];
  checklist?: { text: string; critical?: boolean; assigneeId?: string | null }[];
}

@Injectable()
export class TasksService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  private async get(tx: Tx, a: OrgContext, id: string) {
    const t = await tx.task.findFirst({ where: { AND: [{ id }, await linkedScope(tx, a)] } });
    if (!t) throw new NotFoundException('Tarefa não encontrada');
    return t;
  }

  private checkDates(startAt?: Date | null, dueAt?: Date | null) {
    if (startAt && dueAt && startAt > dueAt) throw new BadRequestException('Início posterior ao vencimento');
  }

  private async checkRefs(tx: Tx, a: OrgContext, b: Partial<TaskInput>) {
    await assertLinks(tx, a, b);
    await assertMembers(tx, [b.assigneeId, b.approverId, ...(b.participantIds ?? []), ...(b.checklist ?? []).map((c) => c.assigneeId)]);
    if (b.publicationId && !(await tx.publication.findFirst({ where: { AND: [{ id: b.publicationId }, await linkedScope(tx, a, { process: true, case: false })] }, select: { id: true } }))) throw new NotFoundException('Publicação não encontrada');
    if (b.deadlineId && !(await tx.deadline.findFirst({ where: { AND: [{ id: b.deadlineId }, await linkedScope(tx, a)] }, select: { id: true } }))) throw new NotFoundException('Prazo não encontrado');
    if (b.eventId && !(await tx.event.findFirst({ where: { AND: [{ id: b.eventId }, await linkedScope(tx, a)] }, select: { id: true } }))) throw new NotFoundException('Compromisso não encontrado');
    if (b.dependsOn?.length && (await tx.task.count({ where: { id: { in: b.dependsOn } } })) !== new Set(b.dependsOn).size) throw new BadRequestException('Dependência inexistente');
    if (b.requiresApproval && b.approverId && b.approverId === b.assigneeId) throw new BadRequestException('O aprovador deve ser diferente do responsável');
  }

  /** Participantes/responsável precisam enxergar o processo/caso vinculado (protege itens sigilosos). */
  private async assertAudience(tx: Tx, a: OrgContext, users: (string | null | undefined)[], l: { processId?: string | null; caseId?: string | null }) {
    if (!l.processId && !l.caseId) return;
    for (const u of new Set(users.filter((x): x is string => !!x))) {
      if (!(await memberCanSee(tx, a.orgId, u, l))) throw new ForbiddenException('Um dos usuários indicados não tem acesso ao processo/caso vinculado');
    }
  }

  create(a: OrgContext, b: TaskInput) {
    return this.db.tenant(a, async (tx) => {
      await this.checkRefs(tx, a, b);
      await this.assertAudience(tx, a, [b.assigneeId, b.approverId, ...(b.participantIds ?? [])], b);
      const startAt = b.startAt ? new Date(b.startAt) : null, dueAt = b.dueAt ? new Date(b.dueAt) : null;
      this.checkDates(startAt, dueAt);
      const t = await tx.task.create({
        data: {
          organizationId: a.orgId, title: b.title, description: b.description, caseId: b.caseId, processId: b.processId, publicationId: b.publicationId, deadlineId: b.deadlineId, eventId: b.eventId,
          assigneeId: b.assigneeId, participantIds: [...new Set(b.participantIds ?? [])], createdById: a.userId, priority: b.priority ?? 'normal', startAt, dueAt,
          requiresApproval: !!b.requiresApproval, approverId: b.requiresApproval ? b.approverId ?? null : null, effortMinutes: b.effortMinutes, dependsOn: b.dependsOn ?? [],
          accepted: b.assigneeId === a.userId,
          checklist: b.checklist?.length ? { create: b.checklist.map((c, i) => ({ organizationId: a.orgId, text: c.text, critical: !!c.critical, assigneeId: c.assigneeId, position: i })) } : undefined,
        },
      });
      await emit(tx, a.orgId, 'tarefa.criada', { type: 'task', id: t.id }, { assigneeId: t.assigneeId, processId: t.processId, caseId: t.caseId });
      await touchPublication(tx, b.publicationId);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.create', entityType: 'task', entityId: t.id, changes: { title: t.title, assigneeId: t.assigneeId, dueAt: t.dueAt }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [t.assigneeId, ...t.participantIds].filter((u) => u !== a.userId), kind: 'tarefa', title: `Nova tarefa: ${t.title}`, body: t.dueAt ? `Vence em ${t.dueAt.toISOString().slice(0, 10).split('-').reverse().join('/')}` : undefined, link: `/tarefas/${t.id}`, sourceType: 'task', sourceId: t.id, dedupKey: `task:${t.id}:create` });
      return t;
    });
  }

  async list(a: OrgContext, f: { status?: string; open?: boolean; assigneeId?: string; mine?: boolean; participant?: boolean; processId?: string; caseId?: string; publicationId?: string; deadlineId?: string; eventId?: string; priority?: string; overdue?: boolean; from?: string; to?: string; workflowRunId?: string; q?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const now = new Date();
      const where: Prisma.TaskWhereInput = {
        AND: [
          await linkedScope(tx, a),
          f.status ? { status: f.status } : {},
          f.open ? { status: { in: OPEN } } : {},
          f.assigneeId ? { assigneeId: f.assigneeId } : {},
          f.mine ? { assigneeId: a.userId } : {},
          f.participant ? { OR: [{ participantIds: { has: a.userId } }, { approverId: a.userId }] } : {},
          f.processId ? { processId: f.processId } : {},
          f.caseId ? { caseId: f.caseId } : {},
          f.publicationId ? { publicationId: f.publicationId } : {},
          f.deadlineId ? { deadlineId: f.deadlineId } : {},
          f.eventId ? { eventId: f.eventId } : {},
          f.workflowRunId ? { workflowRunId: f.workflowRunId } : {},
          f.priority ? { priority: f.priority } : {},
          f.overdue ? { status: { in: OPEN }, dueAt: { lt: now } } : {},
          f.from ? { dueAt: { gte: new Date(f.from) } } : {},
          f.to ? { dueAt: { lte: new Date(`${f.to}T23:59:59.999Z`) } } : {},
          f.q ? { OR: [{ title: { contains: f.q, mode: 'insensitive' } }, { description: { contains: f.q, mode: 'insensitive' } }] } : {},
        ],
      };
      const [total, rows] = await Promise.all([
        tx.task.count({ where }),
        tx.task.findMany({ where, orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { checklist: { select: { done: true, critical: true } }, _count: { select: { comments: true } } } }),
      ]);
      return {
        total,
        rows: rows.map(({ checklist, _count, ...t }) => ({ ...t, overdue: OPEN.includes(t.status as TaskStatus) && !!t.dueAt && t.dueAt < now, progress: progress(checklist), comments: _count.comments })),
      };
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      const [checklist, comments, attachments, deps, history] = await Promise.all([
        tx.taskChecklistItem.findMany({ where: { taskId: id }, orderBy: { position: 'asc' } }),
        tx.taskComment.findMany({ where: { taskId: id }, orderBy: { createdAt: 'asc' } }),
        tx.attachment.findMany({ where: { entityType: 'task', entityId: id }, orderBy: { createdAt: 'desc' } }),
        t.dependsOn.length ? tx.task.findMany({ where: { id: { in: t.dependsOn } }, select: { id: true, title: true, status: true } }) : [],
        tx.auditLog.findMany({ where: { entityType: 'task', entityId: id }, orderBy: { createdAt: 'asc' }, select: { action: true, actorId: true, createdAt: true, changes: true } }),
      ]);
      return { ...t, checklist, comments, attachments, dependencies: deps, history, progress: progress(checklist), overdue: OPEN.includes(t.status as TaskStatus) && !!t.dueAt && t.dueAt < new Date() };
    });
  }

  update(a: OrgContext, id: string, b: Partial<Omit<TaskInput, 'assigneeId' | 'checklist'>> & { blockedReason?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      if (!OPEN.includes(t.status as TaskStatus)) throw new ConflictException('Tarefa encerrada; reabra para editar');
      await this.checkRefs(tx, a, { ...b, assigneeId: t.assigneeId });
      const links = { processId: b.processId !== undefined ? b.processId : t.processId, caseId: b.caseId !== undefined ? b.caseId : t.caseId };
      await this.assertAudience(tx, a, [t.assigneeId, b.approverId ?? t.approverId, ...(b.participantIds ?? t.participantIds)], links);
      if (b.dependsOn?.includes(id)) throw new BadRequestException('Uma tarefa não pode depender de si mesma');
      const startAt = b.startAt !== undefined ? (b.startAt ? new Date(b.startAt) : null) : t.startAt;
      const dueAt = b.dueAt !== undefined ? (b.dueAt ? new Date(b.dueAt) : null) : t.dueAt;
      this.checkDates(startAt, dueAt);
      const y = await tx.task.update({
        where: { id },
        data: {
          title: b.title, description: b.description, caseId: b.caseId, processId: b.processId, priority: b.priority, startAt, dueAt, effortMinutes: b.effortMinutes,
          dependsOn: b.dependsOn, participantIds: b.participantIds ? [...new Set(b.participantIds)] : undefined, blockedReason: b.blockedReason,
          requiresApproval: b.requiresApproval, approverId: b.approverId,
        },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.update', entityType: 'task', entityId: id, changes: b, ip: a.ip });
      const added = (b.participantIds ?? []).filter((u) => !t.participantIds.includes(u) && u !== a.userId);
      if (added.length) await this.notif.notify(tx, { orgId: a.orgId, userIds: added, kind: 'tarefa', title: `Você foi incluído na tarefa: ${t.title}`, link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:part:${added.join(',')}:${Date.now()}` });
      return y;
    });
  }

  /** Delegação/substituição (11.02): quem pode redistribuir e histórico de transferências via auditoria. */
  reassign(a: OrgContext, id: string, b: { assigneeId: string; reason?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      if (![t.assigneeId, t.createdById].includes(a.userId) && !can(a.permissions, 'tarefas', 'approve')) throw new ForbiddenException('Sem autorização para redistribuir esta tarefa');
      if (!OPEN.includes(t.status as TaskStatus)) throw new ConflictException('Tarefa encerrada');
      if (b.assigneeId === t.assigneeId) throw new BadRequestException('A tarefa já está com essa pessoa');
      if (t.requiresApproval && t.approverId === b.assigneeId) throw new BadRequestException('O aprovador não pode ser o responsável');
      await assertMembers(tx, [b.assigneeId]);
      await this.assertAudience(tx, a, [b.assigneeId], t);
      const y = await tx.task.update({ where: { id }, data: { assigneeId: b.assigneeId, accepted: b.assigneeId === a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.reassign', entityType: 'task', entityId: id, changes: { from: t.assigneeId, to: b.assigneeId, reason: b.reason ?? null }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [b.assigneeId, t.assigneeId].filter((u) => u !== a.userId), kind: 'tarefa', title: `Tarefa transferida: ${t.title}`, body: b.reason ?? undefined, link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:reassign:${b.assigneeId}:${Date.now()}` });
      return y;
    });
  }

  accept(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      if (t.assigneeId !== a.userId) throw new ForbiddenException('Apenas o responsável aceita a tarefa');
      const y = await tx.task.update({ where: { id }, data: { accepted: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.accept', entityType: 'task', entityId: id, ip: a.ip });
      return y;
    });
  }

  /** Mudança de estado (arrastar no Kanban) com validação (11.03/11.04/11.08). */
  move(a: OrgContext, id: string, b: { to: TaskStatus; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      const note = b.note?.trim() || null;
      if (t.status === b.to) return t;
      const actor = [t.assigneeId, t.createdById].includes(a.userId) || can(a.permissions, 'tarefas', 'approve');
      if (!actor) throw new ForbiddenException('Apenas responsável, criador ou gestor altera o estado');
      const data: Prisma.TaskUpdateInput = { status: b.to };
      if (b.to === 'em_revisao') {
        if (!t.requiresApproval) throw new ConflictException('Esta tarefa não exige aprovação');
        if (!t.approverId) throw new ConflictException('Defina o aprovador');
        data.approvalStatus = 'pendente';
      }
      if (b.to === 'concluida') await this.assertCanComplete(tx, t);
      if (b.to === 'concluida') Object.assign(data, { completedAt: new Date(), completionNote: note });
      if (b.to === 'cancelada' && !note) throw new BadRequestException('Informe o motivo do cancelamento');
      if (!OPEN.includes(t.status as TaskStatus)) {
        if (!note) throw new BadRequestException('Informe o motivo da reabertura');
        Object.assign(data, { completedAt: null, approvalStatus: t.requiresApproval ? null : t.approvalStatus, approvedAt: null });
      }
      if (t.status === 'em_revisao' && b.to !== 'concluida' && b.to !== 'cancelada' && t.approvalStatus === 'pendente') data.approvalStatus = null;
      const y = await tx.task.update({ where: { id }, data });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.status', entityType: 'task', entityId: id, changes: { from: t.status, to: b.to, note }, ip: a.ip });
      if (b.to === 'em_revisao' && t.approverId !== a.userId) await this.notif.notify(tx, { orgId: a.orgId, userIds: [t.approverId!], kind: 'tarefa', title: `Aprovação pendente: ${t.title}`, link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:review:${Date.now()}` });
      if (b.to === 'concluida') await this.unblockDependents(tx, a, id);
      if (b.to === 'concluida' && t.createdById !== a.userId) await this.notif.notify(tx, { orgId: a.orgId, userIds: [t.createdById], kind: 'tarefa', title: `Tarefa concluída: ${t.title}`, link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:done:${Date.now()}` });
      return y;
    });
  }

  /** Libera etapas seguintes quando todas as predecessoras foram concluídas (workflow). */
  private async unblockDependents(tx: Tx, a: OrgContext, id: string) {
    const deps = await tx.task.findMany({ where: { dependsOn: { has: id }, status: { in: OPEN } } });
    for (const d of deps) {
      const open = await tx.task.count({ where: { id: { in: d.dependsOn }, status: { not: 'concluida' } } });
      if (open || !d.blockedReason?.startsWith('Aguardando')) continue;
      await tx.task.update({ where: { id: d.id }, data: { blockedReason: null } });
      if (d.assigneeId !== a.userId) await this.notif.notify(tx, { orgId: a.orgId, userIds: [d.assigneeId], kind: 'tarefa', title: `Etapa liberada: ${d.title}`, link: `/tarefas/${d.id}`, sourceType: 'task', sourceId: d.id, dedupKey: `task:${d.id}:unblocked` });
    }
  }

  private async assertCanComplete(tx: Tx, t: Task) {
    const pending = await tx.taskChecklistItem.count({ where: { taskId: t.id, critical: true, done: false } });
    if (pending) throw new ConflictException(`${pending} item(ns) crítico(s) do checklist pendente(s)`);
    if (t.dependsOn.length) {
      const open = await tx.task.count({ where: { id: { in: t.dependsOn }, status: { not: 'concluida' } } });
      if (open) throw new ConflictException('Há tarefas predecessoras não concluídas');
    }
    if (t.requiresApproval && t.approvalStatus !== 'aprovada') throw new ConflictException('A tarefa exige aprovação antes da conclusão');
  }

  /** Aprovação de peça (11.08): só o aprovador designado; devolução exige comentário. */
  review(a: OrgContext, id: string, b: { decision: 'aprovar' | 'devolver'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      if (t.status !== 'em_revisao' || t.approvalStatus !== 'pendente') throw new ConflictException('A tarefa não está aguardando aprovação');
      if (t.approverId !== a.userId) throw new ForbiddenException('Apenas o aprovador designado decide');
      const note = b.note?.trim() || null;
      if (b.decision === 'devolver' && !note) throw new BadRequestException('Explique o motivo da devolução');
      const y = await tx.task.update({ where: { id }, data: b.decision === 'aprovar' ? { approvalStatus: 'aprovada', approvedAt: new Date() } : { approvalStatus: 'devolvida', status: 'em_andamento' } });
      if (note) await tx.taskComment.create({ data: { organizationId: a.orgId, taskId: id, authorId: a.userId, body: `[${b.decision === 'aprovar' ? 'Aprovação' : 'Devolução'}] ${note}` } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `task.${b.decision}`, entityType: 'task', entityId: id, changes: { note }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [t.assigneeId], kind: 'tarefa', title: b.decision === 'aprovar' ? `Aprovada: ${t.title}` : `Devolvida: ${t.title}`, body: note ?? undefined, link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:${b.decision}:${Date.now()}` });
      return y;
    });
  }

  // ---------- checklist (11.04) ----------
  addItem(a: OrgContext, id: string, b: { text: string; critical?: boolean; assigneeId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      await this.get(tx, a, id);
      await assertMembers(tx, [b.assigneeId]);
      const pos = await tx.taskChecklistItem.count({ where: { taskId: id } });
      return tx.taskChecklistItem.create({ data: { organizationId: a.orgId, taskId: id, text: b.text, critical: !!b.critical, assigneeId: b.assigneeId, position: pos } });
    });
  }

  updateItem(a: OrgContext, id: string, itemId: string, b: { text?: string; done?: boolean; critical?: boolean; assigneeId?: string | null; position?: number }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      const it = await tx.taskChecklistItem.findFirst({ where: { id: itemId, taskId: id } });
      if (!it) throw new NotFoundException('Item não encontrado');
      if (!OPEN.includes(t.status as TaskStatus)) throw new ConflictException('Tarefa encerrada');
      await assertMembers(tx, [b.assigneeId]);
      const y = await tx.taskChecklistItem.update({ where: { id: itemId }, data: { ...b, ...(b.done !== undefined ? { doneAt: b.done ? new Date() : null, doneById: b.done ? a.userId : null } : {}) } });
      if (b.done !== undefined || b.critical !== undefined) await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.checklist', entityType: 'task', entityId: id, changes: { item: it.text, ...b }, ip: a.ip });
      return y;
    });
  }

  removeItem(a: OrgContext, id: string, itemId: string) {
    return this.db.tenant(a, async (tx) => {
      await this.get(tx, a, id);
      const it = await tx.taskChecklistItem.findFirst({ where: { id: itemId, taskId: id } });
      if (!it) throw new NotFoundException('Item não encontrado');
      if (it.critical) throw new ConflictException('Item crítico não pode ser removido; desmarque-o como crítico antes');
      await tx.taskChecklistItem.delete({ where: { id: itemId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'task.checklist.remove', entityType: 'task', entityId: id, changes: { item: it.text }, ip: a.ip });
      return { ok: true };
    });
  }

  // ---------- comentários e menções (11.05) ----------
  comment(a: OrgContext, id: string, b: { body: string; mentions?: string[] }) {
    return this.db.tenant(a, async (tx) => {
      const t = await this.get(tx, a, id);
      const mentions = [...new Set(b.mentions ?? [])];
      await assertMembers(tx, mentions);
      for (const u of mentions) {
        if (!(await memberCanSee(tx, a.orgId, u, t))) throw new ForbiddenException('Usuário mencionado não tem acesso ao processo/caso desta tarefa');
        const ctxPerm = await tx.membership.findFirst({ where: { userId: u, status: 'ACTIVE' }, select: { role: { select: { permissions: true } } } });
        if (!can(ctxPerm?.role.permissions as never, 'tarefas', 'view')) throw new ForbiddenException('Usuário mencionado não tem acesso ao módulo de tarefas');
      }
      const c = await tx.taskComment.create({ data: { organizationId: a.orgId, taskId: id, authorId: a.userId, body: b.body, mentions } });
      const notifyIds = [...mentions, t.assigneeId, ...t.participantIds].filter((u) => u !== a.userId);
      await this.notif.notify(tx, { orgId: a.orgId, userIds: notifyIds, kind: 'tarefa', title: mentions.length ? `Você foi mencionado em: ${t.title}` : `Novo comentário em: ${t.title}`, body: b.body.slice(0, 200), link: `/tarefas/${id}`, sourceType: 'task', sourceId: id, dedupKey: `task:${id}:comment:${c.id}` });
      return c;
    });
  }

  // ---------- recorrência (11.06) ----------
  listRecurrences(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.taskRecurrence.findMany({ orderBy: { createdAt: 'desc' } }));
  }

  createRecurrence(a: OrgContext, b: { title: string; description?: string | null; assigneeId: string; priority?: string; caseId?: string | null; processId?: string | null; freq: 'diaria' | 'semanal' | 'mensal'; interval?: number; weekday?: number | null; monthDay?: number | null; startDate: string; endDate?: string | null; maxCount?: number | null; businessDaysOnly?: boolean; dueTime?: string; timezone?: string }) {
    if (b.endDate && b.endDate < b.startDate) throw new BadRequestException('Data final anterior à inicial');
    if (b.timezone && !isValidTimeZone(b.timezone)) throw new BadRequestException('Fuso horário inválido');
    return this.db.tenant(a, async (tx) => {
      await assertLinks(tx, a, b);
      await assertMembers(tx, [b.assigneeId]);
      await this.assertAudience(tx, a, [b.assigneeId], b);
      const r = await tx.taskRecurrence.create({
        data: {
          organizationId: a.orgId, title: b.title, description: b.description, assigneeId: b.assigneeId, priority: b.priority ?? 'normal', caseId: b.caseId, processId: b.processId,
          freq: b.freq, interval: b.interval ?? 1, weekday: b.weekday, monthDay: b.monthDay, startDate: new Date(`${b.startDate}T00:00:00Z`), endDate: b.endDate ? new Date(`${b.endDate}T00:00:00Z`) : null,
          maxCount: b.maxCount, businessDaysOnly: b.businessDaysOnly ?? true, dueTime: b.dueTime ?? '18:00', timezone: b.timezone ?? 'America/Sao_Paulo', createdById: a.userId,
        },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'recurrence.create', entityType: 'task_recurrence', entityId: r.id, changes: b, ip: a.ip });
      return r;
    }).then(async (r) => ({ ...r, generated: await this.generate(r.organizationId, r.id) }));
  }

  setRecurrenceActive(a: OrgContext, id: string, active: boolean) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.taskRecurrence.findFirst({ where: { id } });
      if (!r) throw new NotFoundException('Recorrência não encontrada');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: active ? 'recurrence.resume' : 'recurrence.pause', entityType: 'task_recurrence', entityId: id, ip: a.ip });
      return tx.taskRecurrence.update({ where: { id }, data: { active } });
    });
  }

  /**
   * Gera instâncias até hoje + antecedência. Idempotente: (recurrenceId, cycleKey) é único,
   * então repetir a geração (worker, reinício, duas réplicas) não duplica tarefas.
   */
  async generate(orgId: string, recurrenceId?: string, today = todayIso()) {
    return this.db.system(async (tx) => {
      const recs = await tx.taskRecurrence.findMany({ where: { organizationId: orgId, active: true, ...(recurrenceId ? { id: recurrenceId } : {}) } });
      const cal = (await approvedCalendar(tx, orgId)).filter((c) => c.scope === 'nacional_extra');
      let created = 0;
      for (const r of recs) {
        const occ = occurrences({ freq: r.freq as 'diaria', interval: r.interval, weekday: r.weekday, monthDay: r.monthDay, startDate: iso(r.startDate), endDate: r.endDate ? iso(r.endDate) : null, maxCount: r.maxCount, businessDaysOnly: r.businessDaysOnly }, addDays(today, LOOKAHEAD_DAYS), cal);
        const res = await tx.task.createMany({
          data: occ.map((o) => ({
            organizationId: r.organizationId, title: r.title, description: r.description, assigneeId: r.assigneeId, createdById: r.createdById, priority: r.priority,
            caseId: r.caseId, processId: r.processId, dueAt: zonedToUtc(o.date, r.dueTime, r.timezone), recurrenceId: r.id, cycleKey: o.cycleKey, accepted: true,
          })),
          skipDuplicates: true,
        });
        created += res.count;
        const total = await tx.task.count({ where: { recurrenceId: r.id } });
        const finished = (r.maxCount != null && total >= r.maxCount) || (r.endDate != null && iso(r.endDate) < today);
        await tx.taskRecurrence.update({ where: { id: r.id }, data: { generatedCount: total, ...(finished ? { active: false } : {}) } });
      }
      return created;
    });
  }

  // ---------- carga de trabalho (11.09) ----------
  workload(a: OrgContext, f: { teamId?: string }) {
    return this.db.tenant(a, async (tx) => {
      const userIds = f.teamId ? (await tx.teamMember.findMany({ where: { teamId: f.teamId }, select: { userId: true } })).map((m) => m.userId) : null;
      const tasks = await tx.task.findMany({
        where: { AND: [await linkedScope(tx, a), { status: { in: OPEN } }, userIds ? { assigneeId: { in: userIds } } : {}] },
        select: { assigneeId: true, priority: true, dueAt: true, effortMinutes: true, blockedReason: true, status: true },
      });
      const members = await tx.membership.findMany({ where: { status: 'ACTIVE', ...(userIds ? { userId: { in: userIds } } : {}) }, select: { userId: true, user: { select: { name: true } } } });
      const now = new Date(), in7 = new Date(now.getTime() + 7 * 86_400_000);
      const rows = members.map((m) => {
        const mine = tasks.filter((t) => t.assigneeId === m.userId);
        const byPriority = Object.fromEntries(PRIORITIES.map((p) => [p, mine.filter((t) => t.priority === p).length]));
        return {
          userId: m.userId, name: m.user.name, open: mine.length, byPriority,
          overdue: mine.filter((t) => t.dueAt && t.dueAt < now).length,
          dueNext7: mine.filter((t) => t.dueAt && t.dueAt >= now && t.dueAt <= in7).length,
          blocked: mine.filter((t) => t.blockedReason).length,
          inReview: mine.filter((t) => t.status === 'em_revisao').length,
          effortMinutes: mine.reduce((s, t) => s + (t.effortMinutes ?? 0), 0),
          withoutEffort: mine.filter((t) => t.effortMinutes == null).length,
        };
      });
      return { rows, note: 'Quantidade de tarefas não mede qualidade nem produtividade: considere prioridade, esforço previsto, atrasos e bloqueios em conjunto.' };
    });
  }
}

function progress(items: { done: boolean; critical: boolean }[]) {
  const total = items.length, done = items.filter((i) => i.done).length;
  return { total, done, percent: total ? Math.round((done / total) * 100) : null, criticalPending: items.filter((i) => i.critical && !i.done).length };
}
