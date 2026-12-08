import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Deadline, Prisma } from '@prisma/client';
import { AuditService, toJsonValue } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks, assertMembers, linkedScope } from '../common/scope';
import { rulesOf, todayIso, urgencyLevel } from '../common/urgency';
import { touchPublication } from '../publications/touch';
import { NotificationsService } from '../notifications/notifications.service';
import { businessDaysUntil, calculateDeadline, CalendarDay, DeadlineInput, DeadlineResult, EventType, internalDate, iso, Procedure } from './engine';
import { emit } from '../common/events';

export const DEADLINE_STATUS = ['aberto', 'em_minuta', 'em_revisao', 'aprovado', 'protocolado', 'cumprido', 'cancelado'] as const;
const CLOSED = ['cumprido', 'cancelado'];
const d = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00Z`) : null);
const json = (v: unknown) => toJsonValue(v) as Prisma.InputJsonValue;
const ds = (x: Date | null | undefined) => (x ? iso(x) : null);

export interface CalcParams {
  procedure: Procedure;
  eventType: EventType;
  eventDate: string;
  days: number;
  doubled?: boolean;
  doubledReason?: string | null;
  court?: string | null;
  locality?: string | null;
  criminalUrgent?: boolean;
}

export interface CreateDeadline extends CalcParams {
  title: string;
  processId?: string | null;
  caseId?: string | null;
  publicationId?: string | null;
  legalBasis?: string | null;
  suggestedDate?: string | null;
  responsibleId: string;
  reviewerId?: string | null;
  requireReview?: boolean;
  internalDaysBefore?: number;
}

/** Campos cuja alteração muda o cálculo: geram nova versão e anulam a validação humana (10.09). */
const CRITICAL: (keyof CalcParams)[] = ['procedure', 'eventType', 'eventDate', 'days', 'doubled', 'doubledReason', 'court', 'locality', 'criminalUrgent'];

/** Calendário aprovado do escritório. orgId é obrigatório: o filtro explícito protege também os fluxos em modo sistema (workers). */
export async function approvedCalendar(tx: Tx, orgId: string): Promise<CalendarDay[]> {
  const rows = await tx.calendarEntry.findMany({ where: { organizationId: orgId, status: 'aprovado' }, orderBy: { startDate: 'asc' } });
  return rows.map((r) => ({ scope: r.scope, court: r.court, locality: r.locality, startDate: iso(r.startDate), endDate: iso(r.endDate), kind: r.kind, description: r.description, source: r.source }));
}

@Injectable()
export class DeadlinesService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  private calc(cal: CalendarDay[], p: CalcParams): DeadlineResult {
    try {
      return calculateDeadline({ ...(p as DeadlineInput), calendar: cal });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  preview(a: OrgContext, p: CalcParams) {
    return this.db.tenant(a, async (tx) => this.calc(await approvedCalendar(tx, a.orgId), p));
  }

  /** Data fatal efetiva = validada por pessoa; sem validação, a calculada é só referência. */
  private view(x: Deadline, rules: ReturnType<typeof rulesOf>, cal: CalendarDay[], today: string) {
    const eff = ds(x.validatedDate) ?? ds(x.calculatedDate);
    const left = eff ? businessDaysUntil(today, eff, cal, x.court) : null;
    const internalLeft = x.internalDate ? businessDaysUntil(today, iso(x.internalDate), cal, x.court) : null;
    const open = !CLOSED.includes(x.status) && x.status !== 'protocolado';
    return {
      ...x,
      eventDate: ds(x.eventDate), suggestedDate: ds(x.suggestedDate), calculatedDate: ds(x.calculatedDate), validatedDate: ds(x.validatedDate), internalDate: ds(x.internalDate),
      effectiveDate: eff,
      confirmed: !!x.validatedDate,
      businessDaysLeft: left,
      internalDaysLeft: internalLeft,
      urgency: open && left != null ? urgencyLevel(left, rules) : null,
      internalUrgency: open && internalLeft != null ? urgencyLevel(internalLeft, rules) : null,
    };
  }

  /**
   * Alertas graduados (10.06): ao entrar em atenção, urgente, crítico ou vencido, responsável e revisor recebem
   * uma notificação por nível (deduplicada por data efetiva — se a data mudar, o ciclo recomeça).
   * Executado pelo worker em modo sistema; o filtro por escritório é explícito.
   */
  async runAlerts(orgId: string, today = todayIso()) {
    return this.db.system(async (tx) => {
      const org = await tx.organization.findUnique({ where: { id: orgId }, select: { urgencyRules: true } });
      const rules = rulesOf(org?.urgencyRules);
      const cal = await approvedCalendar(tx, orgId);
      const rows = await tx.deadline.findMany({ where: { organizationId: orgId, status: { notIn: [...CLOSED, 'protocolado'] } } });
      const TEXT: Record<string, string> = { vencido: 'Prazo vencido', critico: 'Prazo crítico', urgente: 'Prazo urgente', atencao: 'Prazo se aproximando' };
      let sent = 0;
      for (const x of rows) {
        const v = this.view(x, rules, cal, today);
        if (!v.urgency || !TEXT[v.urgency] || !v.effectiveDate) continue;
        const when = v.effectiveDate.split('-').reverse().join('/');
        await this.notif.notify(tx, {
          orgId, userIds: [x.responsibleId, x.reviewerId].filter((u): u is string => !!u), kind: 'prazo',
          title: `${TEXT[v.urgency]}: ${x.title}`,
          body: `${v.urgency === 'vencido' ? 'Venceu em' : 'Vence em'} ${when}${v.confirmed ? '' : ' (data calculada, ainda não validada)'}${v.businessDaysLeft != null && v.businessDaysLeft >= 0 ? ` — ${v.businessDaysLeft} dia(s) útil(eis)` : ''}.`,
          link: `/prazos/${x.id}`, sourceType: 'deadline', sourceId: x.id, dedupKey: `deadline:${x.id}:alert:${v.urgency}:${v.effectiveDate}`,
        });
        sent++;
      }
      return { checked: rows.length, alerted: sent };
    });
  }

  /** Prazos abertos visíveis ao usuário, com urgência — usado pelo painel (02.01/02.02). */
  async openViews(tx: Tx, a: OrgContext) {
    const c = await this.ctx(tx, a.orgId);
    const rows = await tx.deadline.findMany({ where: { AND: [await linkedScope(tx, a), { status: { notIn: [...CLOSED, 'protocolado'] } }] }, take: 500 });
    return rows.map((x) => this.view(x, c.rules, c.cal, c.today));
  }

  private async ctx(tx: Tx, orgId: string) {
    const org = await tx.organization.findUnique({ where: { id: orgId }, select: { urgencyRules: true } });
    return { rules: rulesOf(org?.urgencyRules), cal: await approvedCalendar(tx, orgId), today: todayIso() };
  }

  private async get(tx: Tx, a: OrgContext, id: string) {
    const x = await tx.deadline.findFirst({ where: { AND: [{ id }, await linkedScope(tx, a)] } });
    if (!x) throw new NotFoundException('Prazo não encontrado');
    return x;
  }

  private async snapshot(tx: Tx, a: OrgContext, x: Deadline, reason: string) {
    await tx.deadlineVersion.create({ data: { organizationId: a.orgId, deadlineId: x.id, version: x.version, snapshot: json(x), reason, createdById: a.userId } });
  }

  async list(a: OrgContext, f: { status?: string; open?: boolean; responsibleId?: string; processId?: string; caseId?: string; mine?: boolean; needsRecalc?: boolean; from?: string; to?: string; q?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.ctx(tx, a.orgId);
      const where: Prisma.DeadlineWhereInput = {
        AND: [
          await linkedScope(tx, a),
          f.status ? { status: f.status } : {},
          f.open ? { status: { notIn: [...CLOSED, 'protocolado'] } } : {},
          f.responsibleId ? { responsibleId: f.responsibleId } : {},
          f.mine ? { OR: [{ responsibleId: a.userId }, { reviewerId: a.userId }] } : {},
          f.processId ? { processId: f.processId } : {},
          f.caseId ? { caseId: f.caseId } : {},
          f.needsRecalc ? { needsRecalc: true } : {},
          f.from ? { OR: [{ validatedDate: { gte: d(f.from)! } }, { validatedDate: null, calculatedDate: { gte: d(f.from)! } }] } : {},
          f.to ? { OR: [{ validatedDate: { lte: d(f.to)! } }, { validatedDate: null, calculatedDate: { lte: d(f.to)! } }] } : {},
          f.q ? { title: { contains: f.q, mode: 'insensitive' } } : {},
        ],
      };
      const [total, rows] = await Promise.all([
        tx.deadline.count({ where }),
        tx.deadline.findMany({ where, orderBy: [{ validatedDate: { sort: 'asc', nulls: 'last' } }, { calculatedDate: 'asc' }], skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
      ]);
      const pids = [...new Set(rows.map((r) => r.processId).filter(Boolean))] as string[];
      const procs = pids.length ? await tx.legalProcess.findMany({ where: { id: { in: pids } }, select: { id: true, cnj: true, nonCnjNumber: true, court: true } }) : [];
      const pm = new Map(procs.map((p) => [p.id, p]));
      return { total, rows: rows.map((r) => ({ ...this.view(r, c.rules, c.cal, c.today), process: r.processId ? pm.get(r.processId) ?? null : null })) };
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      const c = await this.ctx(tx, a.orgId);
      const [versions, process, publication, tasks] = await Promise.all([
        tx.deadlineVersion.findMany({ where: { deadlineId: id }, orderBy: { version: 'desc' } }),
        x.processId ? tx.legalProcess.findFirst({ where: { id: x.processId }, select: { id: true, cnj: true, nonCnjNumber: true, court: true, organ: true } }) : null,
        x.publicationId ? tx.publication.findFirst({ where: { id: x.publicationId }, select: { id: true, availableAt: true, court: true, kind: true } }) : null,
        tx.task.findMany({ where: { deadlineId: id }, select: { id: true, title: true, status: true, dueAt: true, assigneeId: true } }),
      ]);
      return { ...this.view(x, c.rules, c.cal, c.today), versions, process, publication, tasks };
    });
  }

  create(a: OrgContext, b: CreateDeadline) {
    return this.db.tenant(a, async (tx) => {
      await assertLinks(tx, a, b);
      await assertMembers(tx, [b.responsibleId, b.reviewerId]);
      if (b.reviewerId && b.reviewerId === b.responsibleId) throw new BadRequestException('Revisor deve ser diferente do responsável');
      let court = b.court ?? null;
      if (!court && b.processId) court = (await tx.legalProcess.findFirst({ where: { id: b.processId }, select: { court: true } }))?.court ?? null;
      if (b.publicationId && !(await tx.publication.findFirst({ where: { id: b.publicationId }, select: { id: true } }))) throw new NotFoundException('Publicação não encontrada');
      const cal = await approvedCalendar(tx, a.orgId);
      const params: CalcParams = { procedure: b.procedure, eventType: b.eventType, eventDate: b.eventDate, days: b.days, doubled: b.doubled, doubledReason: b.doubledReason, court, locality: b.locality, criminalUrgent: b.criminalUrgent };
      const r = this.calc(cal, params);
      const internal = b.internalDaysBefore ? internalDate(r.finalDate, b.internalDaysBefore, cal, court) : null;
      const x = await tx.deadline.create({
        data: {
          organizationId: a.orgId, processId: b.processId, caseId: b.caseId, publicationId: b.publicationId, title: b.title,
          procedure: b.procedure, eventType: b.eventType, eventDate: d(b.eventDate)!, days: b.days, doubled: !!b.doubled, doubledReason: b.doubledReason,
          court, locality: b.locality, legalBasis: b.legalBasis, suggestedDate: d(b.suggestedDate),
          calculatedDate: d(r.finalDate), calcStatus: r.status, calculation: json(r), internalDate: d(internal),
          requireReview: b.requireReview ?? true, responsibleId: b.responsibleId, reviewerId: b.reviewerId, createdById: a.userId,
        },
      });
      await emit(tx, a.orgId, 'prazo.criado', { type: 'deadline', id: x.id }, { processId: x.processId, responsibleId: x.responsibleId });
      await touchPublication(tx, b.publicationId);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'deadline.create', entityType: 'deadline', entityId: x.id, changes: { title: x.title, calculatedDate: r.finalDate, calcStatus: r.status, engine: r.engineVersion }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [b.responsibleId, b.reviewerId].filter((u): u is string => !!u && u !== a.userId), kind: 'prazo', title: `Novo prazo: ${x.title}`, body: `Vencimento calculado ${r.finalDate.split('-').reverse().join('/')} (${r.status}) — aguarda validação`, link: `/prazos/${x.id}`, sourceType: 'deadline', sourceId: x.id, dedupKey: `deadline:${x.id}:create` });
      return x;
    });
  }

  /** Confirmação humana da data fatal (10.01/10.04). Divergir do cálculo exige justificativa. */
  validate(a: OrgContext, id: string, b: { date: string; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      this.assertActor(a, x, 'validar');
      if (CLOSED.includes(x.status)) throw new ConflictException('Prazo encerrado; reabra para alterar');
      if (x.needsRecalc) throw new ConflictException('Há alteração de calendário pendente: recalcule antes de validar');
      const calc = ds(x.calculatedDate);
      if (calc !== b.date && !b.note?.trim()) throw new BadRequestException('Data diferente da calculada exige justificativa');
      if (calc && b.date > calc && !b.note?.trim()) throw new BadRequestException('Data posterior à calculada exige justificativa');
      await this.snapshot(tx, a, x, 'validação da data fatal');
      const y = await tx.deadline.update({ where: { id }, data: { validatedDate: d(b.date), validatedById: a.userId, validatedAt: new Date(), validationNote: b.note ?? null, version: { increment: 1 } } });
      await emit(tx, a.orgId, 'prazo.validado', { type: 'deadline', id }, { date: b.date, responsibleId: y.responsibleId });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'deadline.validate', entityType: 'deadline', entityId: id, changes: { date: b.date, calculated: calc, note: b.note ?? null }, ip: a.ip });
      return y;
    });
  }

  private assertActor(a: OrgContext, x: Deadline, what: string) {
    if (x.responsibleId !== a.userId && x.reviewerId !== a.userId && !can(a.permissions, 'prazos', 'approve')) throw new ForbiddenException(`Apenas responsável, revisor ou quem tem aprovação pode ${what}`);
  }

  /** Alteração: campos críticos recalculam, geram nova versão com motivo e anulam a validação (10.09). */
  update(a: OrgContext, id: string, b: Partial<CreateDeadline> & { reason: string }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      if (CLOSED.includes(x.status)) throw new ConflictException('Prazo encerrado; reabra para alterar');
      await assertLinks(tx, a, b);
      await assertMembers(tx, [b.responsibleId, b.reviewerId]);
      const prevInput = ((x.calculation as { input?: CalcParams })?.input ?? {}) as Partial<CalcParams>;
      const cur: CalcParams = {
        procedure: x.procedure as Procedure, eventType: x.eventType as EventType, eventDate: iso(x.eventDate), days: x.days, doubled: x.doubled, doubledReason: x.doubledReason,
        court: x.court, locality: x.locality, criminalUrgent: !!prevInput.criminalUrgent,
      };
      const next = { ...cur, ...Object.fromEntries(CRITICAL.filter((k) => b[k] !== undefined).map((k) => [k, b[k]])) } as CalcParams;
      const critical = CRITICAL.some((k) => (next[k] ?? null) !== (cur[k] ?? null));
      const data: Prisma.DeadlineUpdateInput = {
        title: b.title, legalBasis: b.legalBasis, responsibleId: b.responsibleId, reviewerId: b.reviewerId, requireReview: b.requireReview,
        processId: b.processId, caseId: b.caseId, suggestedDate: b.suggestedDate !== undefined ? d(b.suggestedDate) : undefined, version: { increment: 1 },
      };
      const resp = b.responsibleId ?? x.responsibleId, rev = b.reviewerId !== undefined ? b.reviewerId : x.reviewerId;
      if (rev && rev === resp) throw new BadRequestException('Revisor deve ser diferente do responsável');
      let r: DeadlineResult | null = null;
      if (critical || b.internalDaysBefore !== undefined) {
        const cal = await approvedCalendar(tx, a.orgId);
        r = this.calc(cal, next);
        Object.assign(data, {
          procedure: next.procedure, eventType: next.eventType, eventDate: d(next.eventDate), days: next.days, doubled: !!next.doubled, doubledReason: next.doubledReason ?? null,
          court: next.court ?? null, locality: next.locality ?? null,
          calculatedDate: d(r.finalDate), calcStatus: r.status, calculation: json(r), needsRecalc: false, recalcReason: null,
          internalDate: b.internalDaysBefore ? d(internalDate(r.finalDate, b.internalDaysBefore, cal, next.court)) : b.internalDaysBefore === 0 ? null : undefined,
        });
        if (critical) Object.assign(data, { validatedDate: null, validatedById: null, validatedAt: null, validationNote: null, ...(['em_revisao', 'aprovado'].includes(x.status) ? { status: 'em_minuta', reviewedAt: null, reviewedById: null } : {}) });
      }
      await this.snapshot(tx, a, x, b.reason);
      const y = await tx.deadline.update({ where: { id }, data });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: critical ? 'deadline.recalculate' : 'deadline.update', entityType: 'deadline', entityId: id, changes: { reason: b.reason, from: ds(x.calculatedDate), to: r?.finalDate ?? ds(x.calculatedDate), critical }, ip: a.ip });
      if (critical) {
        await this.notif.notify(tx, { orgId: a.orgId, userIds: [y.responsibleId, y.reviewerId].filter((u): u is string => !!u && u !== a.userId), kind: 'prazo', title: `Prazo recalculado: ${y.title}`, body: `${ds(x.calculatedDate)?.split('-').reverse().join('/')} → ${r!.finalDate.split('-').reverse().join('/')}. Motivo: ${b.reason}. Nova validação necessária.`, link: `/prazos/${id}`, sourceType: 'deadline', sourceId: id, dedupKey: `deadline:${id}:v${y.version}` });
      }
      return y;
    });
  }

  /** Recalcula com o calendário aprovado atual (após mudança no calendário). */
  async recalc(a: OrgContext, id: string, reason?: string) {
    const x = await this.db.tenant(a, (tx) => this.get(tx, a, id));
    const input = ((x.calculation as { input?: CalcParams })?.input ?? {}) as Partial<CalcParams>;
    return this.db.tenant(a, async (tx) => {
      const cal = await approvedCalendar(tx, a.orgId);
      const params: CalcParams = { procedure: x.procedure as Procedure, eventType: x.eventType as EventType, eventDate: iso(x.eventDate), days: x.days, doubled: x.doubled, doubledReason: x.doubledReason, court: x.court, locality: x.locality, criminalUrgent: !!input.criminalUrgent };
      const r = this.calc(cal, params);
      const changed = r.finalDate !== ds(x.calculatedDate);
      await this.snapshot(tx, a, x, reason ?? x.recalcReason ?? 'recálculo com calendário atualizado');
      const y = await tx.deadline.update({
        where: { id },
        data: {
          calculatedDate: d(r.finalDate), calcStatus: r.status, calculation: json(r), needsRecalc: false, recalcReason: null, version: { increment: 1 },
          ...(changed ? { validatedDate: null, validatedById: null, validatedAt: null, validationNote: null } : {}),
        },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'deadline.recalculate', entityType: 'deadline', entityId: id, changes: { from: ds(x.calculatedDate), to: r.finalDate, status: r.status, reason: reason ?? x.recalcReason }, ip: a.ip });
      if (changed) await this.notif.notify(tx, { orgId: a.orgId, userIds: [y.responsibleId, y.reviewerId].filter((u): u is string => !!u && u !== a.userId), kind: 'prazo', title: `Vencimento alterado: ${y.title}`, body: `Novo vencimento calculado ${r.finalDate.split('-').reverse().join('/')}; a validação anterior foi anulada.`, link: `/prazos/${id}`, sourceType: 'deadline', sourceId: id, dedupKey: `deadline:${id}:v${y.version}` });
      return { ...y, changed };
    });
  }

  /** Etapas: minuta → revisão → aprovado → protocolado → cumprido (10.05/10.07/10.08). */
  transition(a: OrgContext, id: string, b: { action: 'iniciar' | 'pronto' | 'aprovar' | 'rejeitar' | 'cancelar' | 'reabrir' | 'cumprir'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      const note = b.note?.trim() || null;
      let data: Prisma.DeadlineUpdateInput;
      switch (b.action) {
        case 'iniciar':
          if (x.status !== 'aberto') throw new ConflictException('Só prazos abertos podem iniciar minuta');
          data = { status: 'em_minuta' };
          break;
        case 'pronto':
          if (!['aberto', 'em_minuta'].includes(x.status)) throw new ConflictException('Etapa inválida');
          if (x.responsibleId !== a.userId && !can(a.permissions, 'prazos', 'approve')) throw new ForbiddenException('Apenas o responsável marca a peça como pronta');
          data = x.requireReview ? { status: 'em_revisao', readyAt: new Date() } : { status: 'aprovado', readyAt: new Date() };
          break;
        case 'aprovar':
        case 'rejeitar':
          if (x.status !== 'em_revisao') throw new ConflictException('O prazo não está em revisão');
          if (x.reviewerId ? x.reviewerId !== a.userId : !can(a.permissions, 'prazos', 'approve')) throw new ForbiddenException('Apenas o revisor designado pode revisar');
          if (a.userId === x.responsibleId) throw new ForbiddenException('Dupla revisão: o responsável não pode revisar o próprio prazo');
          if (b.action === 'rejeitar' && !note) throw new BadRequestException('Informe o motivo da devolução');
          data = b.action === 'aprovar' ? { status: 'aprovado', reviewedAt: new Date(), reviewedById: a.userId, reviewNote: note } : { status: 'em_minuta', reviewedAt: new Date(), reviewedById: a.userId, reviewNote: note };
          break;
        case 'cumprir':
          if (x.status !== 'protocolado') throw new ConflictException('Registre o protocolo antes de marcar como cumprido (ou cancele com motivo, se não houver ato a praticar)');
          data = { status: 'cumprido' };
          break;
        case 'cancelar':
          if (CLOSED.includes(x.status)) throw new ConflictException('Prazo já encerrado');
          if (!note) throw new BadRequestException('Informe o motivo do cancelamento');
          data = { status: 'cancelado' };
          break;
        case 'reabrir':
          if (!CLOSED.includes(x.status) && x.status !== 'protocolado') throw new ConflictException('Só prazos encerrados podem ser reabertos');
          if (!note) throw new BadRequestException('Informe o motivo da reabertura');
          data = { status: 'aberto', reviewedAt: null, reviewedById: null };
          break;
      }
      await this.snapshot(tx, a, x, `${b.action}${note ? `: ${note}` : ''}`);
      const y = await tx.deadline.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `deadline.${b.action}`, entityType: 'deadline', entityId: id, changes: { from: x.status, to: y.status, note }, ip: a.ip });
      const who = b.action === 'pronto' && x.reviewerId ? [x.reviewerId] : ['aprovar', 'rejeitar'].includes(b.action) ? [x.responsibleId] : [];
      if (who.length) await this.notif.notify(tx, { orgId: a.orgId, userIds: who.filter((u) => u !== a.userId), kind: 'prazo', title: b.action === 'pronto' ? `Peça pronta para revisão: ${x.title}` : b.action === 'aprovar' ? `Peça aprovada: ${x.title}` : `Peça devolvida: ${x.title}`, body: note ?? undefined, link: `/prazos/${id}`, sourceType: 'deadline', sourceId: id, dedupKey: `deadline:${id}:v${y.version}` });
      return y;
    });
  }

  /**
   * Protocolo externo (10.08): a pessoa informa data/hora, canal e comprovante. O THEMIS não protocola
   * em tribunal — apenas registra o que foi feito fora dele.
   */
  protocol(a: OrgContext, id: string, b: { at: string; channel: string; protocolNumber?: string | null; notes?: string | null; receiptAttachmentId?: string | null; noReceiptReason?: string | null; markDone?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      this.assertActor(a, x, 'registrar protocolo');
      const okStatus = x.requireReview ? ['aprovado'] : ['aberto', 'em_minuta', 'aprovado'];
      if (!okStatus.includes(x.status)) throw new ConflictException(x.requireReview ? 'Este prazo exige revisão aprovada antes do protocolo' : 'Etapa inválida para protocolo');
      if (!x.validatedDate) throw new ConflictException('Valide a data fatal antes de registrar o protocolo');
      if (b.receiptAttachmentId) {
        const att = await tx.attachment.findFirst({ where: { id: b.receiptAttachmentId, entityType: 'deadline', entityId: id } });
        if (!att) throw new BadRequestException('Comprovante não encontrado entre os anexos deste prazo');
      } else if (!b.noReceiptReason?.trim()) throw new BadRequestException('Anexe o comprovante ou justifique a ausência');
      const at = new Date(b.at);
      if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Data/hora do protocolo inválida ou no futuro');
      const protocol = { at: at.toISOString(), channel: b.channel, protocolNumber: b.protocolNumber ?? null, notes: b.notes ?? null, receiptAttachmentId: b.receiptAttachmentId ?? null, noReceiptReason: b.noReceiptReason ?? null, registeredById: a.userId, registeredAt: new Date().toISOString(), performedBy: 'externo' };
      const late = x.validatedDate && iso(at) > iso(x.validatedDate);
      await this.snapshot(tx, a, x, 'registro de protocolo');
      const y = await tx.deadline.update({ where: { id }, data: { protocol, status: b.markDone ? 'cumprido' : 'protocolado', version: { increment: 1 } } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'deadline.protocol', entityType: 'deadline', entityId: id, changes: { ...protocol, late }, ip: a.ip });
      return { ...y, late };
    });
  }
}
