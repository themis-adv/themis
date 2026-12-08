import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Event } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks, assertMembers, linkedScope, memberCanSee } from '../common/scope';
import { isValidTimeZone } from '../common/urgency';
import { addDays, iso } from '../deadlines/engine';
import { NotificationsService } from '../notifications/notifications.service';
import { touchPublication } from '../publications/touch';
import { buildIcs, IcsItem } from './ics';

export const EVENT_TYPES = ['audiencia', 'pericia', 'reuniao', 'consulta', 'compromisso'] as const;
export const MODALITIES = ['presencial', 'video', 'telefone'] as const;

export interface EventInput {
  type: (typeof EVENT_TYPES)[number];
  title: string;
  startsAt: string; // ISO com fuso
  endsAt: string;
  timezone?: string;
  allDay?: boolean;
  location?: string | null;
  room?: string | null;
  link?: string | null;
  court?: string | null;
  modality?: (typeof MODALITIES)[number] | null;
  agenda?: string | null;
  caseId?: string | null;
  processId?: string | null;
  contactId?: string | null;
  publicationId?: string | null;
  responsibleId: string;
  participantIds?: string[];
  force?: boolean; // agenda mesmo com conflito (registrado na auditoria)
}

export interface FollowUp { title: string; kind: 'tarefa' | 'prazo' | 'documento'; dueDate?: string | null; assigneeId?: string | null; critical?: boolean }

const MAX_EVENT_HOURS = 24 * 14;

@Injectable()
export class AgendaService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  private async get(tx: Tx, a: OrgContext, id: string) {
    const e = await tx.event.findFirst({ where: { AND: [{ id }, await linkedScope(tx, a)] } });
    if (!e) throw new NotFoundException('Compromisso não encontrado');
    return e;
  }

  private times(b: Pick<EventInput, 'startsAt' | 'endsAt' | 'timezone'>) {
    const s = new Date(b.startsAt), e = new Date(b.endsAt);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) throw new BadRequestException('Data/hora inválida');
    if (e <= s) throw new BadRequestException('O término deve ser posterior ao início');
    if ((e.getTime() - s.getTime()) / 3_600_000 > MAX_EVENT_HOURS) throw new BadRequestException('Duração acima de 14 dias');
    if (b.timezone && !isValidTimeZone(b.timezone)) throw new BadRequestException('Fuso horário inválido');
    return { s, e };
  }

  /** Conflitos (12.01/12.02): compromissos agendados que se sobrepõem para as mesmas pessoas. */
  private async conflicts(tx: Tx, users: string[], s: Date, e: Date, exceptId?: string) {
    return tx.event.findMany({
      where: {
        status: 'agendado', startsAt: { lt: e }, endsAt: { gt: s }, ...(exceptId ? { id: { not: exceptId } } : {}),
        OR: [{ responsibleId: { in: users } }, { participantIds: { hasSome: users } }],
      },
      select: { id: true, title: true, startsAt: true, endsAt: true, responsibleId: true, participantIds: true },
    });
  }

  private async checkPeople(tx: Tx, a: OrgContext, b: Partial<EventInput>, links: { processId?: string | null; caseId?: string | null }) {
    const people = [b.responsibleId, ...(b.participantIds ?? [])].filter((x): x is string => !!x);
    await assertMembers(tx, people);
    for (const u of new Set(people)) if (!(await memberCanSee(tx, a.orgId, u, links))) throw new ForbiddenException('Um dos participantes não tem acesso ao processo/caso vinculado');
  }

  async create(a: OrgContext, b: EventInput) {
    const { s, e } = this.times(b);
    if (b.link && !/^https:\/\//i.test(b.link)) throw new BadRequestException('Link deve usar https');
    return this.db.tenant(a, async (tx) => {
      await assertLinks(tx, a, b);
      await this.checkPeople(tx, a, b, b);
      if (b.contactId && !(await tx.contact.findFirst({ where: { id: b.contactId }, select: { id: true } }))) throw new NotFoundException('Contato não encontrado');
      if (b.publicationId && !(await tx.publication.findFirst({ where: { AND: [{ id: b.publicationId }, await linkedScope(tx, a, { process: true, case: false })] }, select: { id: true } }))) throw new NotFoundException('Publicação não encontrada');
      const users = [...new Set([b.responsibleId, ...(b.participantIds ?? [])])];
      const conf = await this.conflicts(tx, users, s, e);
      if (conf.length && !b.force) throw new ConflictException({ message: 'Conflito de agenda', code: 'CONFLICT', conflicts: conf });
      const ev = await tx.event.create({
        data: {
          organizationId: a.orgId, type: b.type, title: b.title, startsAt: s, endsAt: e, timezone: b.timezone ?? 'America/Sao_Paulo', allDay: !!b.allDay,
          location: b.location, room: b.room, link: b.link, court: b.court, modality: b.modality, agenda: b.agenda, caseId: b.caseId, processId: b.processId, contactId: b.contactId,
          publicationId: b.publicationId, responsibleId: b.responsibleId, participantIds: users.filter((u) => u !== b.responsibleId), source: b.publicationId ? 'publicacao' : 'manual', createdById: a.userId,
        },
      });
      await touchPublication(tx, b.publicationId);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'event.create', entityType: 'event', entityId: ev.id, changes: { type: ev.type, startsAt: ev.startsAt, endsAt: ev.endsAt, source: ev.source, conflictsAcknowledged: conf.map((c) => c.id) }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: users.filter((u) => u !== a.userId), kind: 'agenda', title: `Novo compromisso: ${ev.title}`, body: fmtWhen(ev), link: `/agenda?evento=${ev.id}`, sourceType: 'event', sourceId: ev.id, dedupKey: `event:${ev.id}:create` });
      return { ...ev, conflicts: conf };
    });
  }

  async list(a: OrgContext, f: { from: string; to: string; responsibleId?: string; teamId?: string; type?: string; processId?: string; caseId?: string; contactId?: string; mine?: boolean; includeCancelled?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const from = new Date(f.from), to = new Date(f.to);
      if (to <= from || to.getTime() - from.getTime() > 400 * 86_400_000) throw new BadRequestException('Intervalo inválido (máximo 400 dias)');
      const team = f.teamId ? (await tx.teamMember.findMany({ where: { teamId: f.teamId }, select: { userId: true } })).map((m) => m.userId) : null;
      const people = f.mine ? [a.userId] : f.responsibleId ? [f.responsibleId] : team;
      const scope = await linkedScope(tx, a);
      const events = await tx.event.findMany({
        where: {
          AND: [scope, { startsAt: { lt: to }, endsAt: { gt: from } }, f.includeCancelled ? {} : { status: { not: 'cancelado' } },
            people ? { OR: [{ responsibleId: { in: people } }, { participantIds: { hasSome: people } }] } : {},
            f.type ? { type: f.type } : {}, f.processId ? { processId: f.processId } : {}, f.caseId ? { caseId: f.caseId } : {}, f.contactId ? { contactId: f.contactId } : {}],
        },
        orderBy: { startsAt: 'asc' },
      });
      // prazos e tarefas no mesmo período, como camadas da agenda (só o que o usuário pode ver)
      const fromD = new Date(`${f.from.slice(0, 10)}T00:00:00Z`), toD = new Date(`${f.to.slice(0, 10)}T00:00:00Z`);
      const deadlines = can(a.permissions, 'prazos', 'view') ? await tx.deadline.findMany({
        where: { AND: [scope, { status: { notIn: ['cumprido', 'cancelado'] } }, { OR: [{ validatedDate: { gte: fromD, lte: toD } }, { validatedDate: null, calculatedDate: { gte: fromD, lte: toD } }] }, people ? { OR: [{ responsibleId: { in: people } }, { reviewerId: { in: people } }] } : {}] },
        select: { id: true, title: true, validatedDate: true, calculatedDate: true, internalDate: true, responsibleId: true, status: true },
      }) : [];
      const tasks = can(a.permissions, 'tarefas', 'view') ? await tx.task.findMany({
        where: { AND: [scope, { status: { in: ['a_fazer', 'em_andamento', 'em_revisao'] } }, { dueAt: { gte: from, lt: to } }, people ? { assigneeId: { in: people } } : {}] },
        select: { id: true, title: true, dueAt: true, assigneeId: true, priority: true, status: true },
      }) : [];
      return {
        events,
        deadlines: deadlines.map((d) => ({ ...d, date: iso(d.validatedDate ?? d.calculatedDate!), confirmed: !!d.validatedDate, internalDate: d.internalDate ? iso(d.internalDate) : null })),
        tasks,
      };
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const e = await this.get(tx, a, id);
      const [history, attachments, tasks, contact] = await Promise.all([
        tx.auditLog.findMany({ where: { entityType: 'event', entityId: id }, orderBy: { createdAt: 'asc' }, select: { action: true, actorId: true, createdAt: true, changes: true } }),
        tx.attachment.findMany({ where: { entityType: 'event', entityId: id } }),
        tx.task.findMany({ where: { eventId: id }, select: { id: true, title: true, status: true, dueAt: true } }),
        e.contactId ? tx.contact.findFirst({ where: { id: e.contactId }, select: { id: true, name: true } }) : null,
      ]);
      return { ...e, history, attachments, tasks, contact };
    });
  }

  /** Alteração/redesignação (12.02): registra origem e mudança de pauta; avisa participantes. */
  async update(a: OrgContext, id: string, b: Partial<EventInput> & { reason?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const ev = await this.get(tx, a, id);
      if (ev.status !== 'agendado') throw new ConflictException('Compromisso encerrado ou cancelado');
      const links = { processId: b.processId !== undefined ? b.processId : ev.processId, caseId: b.caseId !== undefined ? b.caseId : ev.caseId };
      await assertLinks(tx, a, b);
      const responsibleId = b.responsibleId ?? ev.responsibleId;
      const participantIds = b.participantIds ?? ev.participantIds;
      await this.checkPeople(tx, a, { responsibleId, participantIds }, links);
      if (b.link && !/^https:\/\//i.test(b.link)) throw new BadRequestException('Link deve usar https');
      const { s, e } = this.times({ startsAt: b.startsAt ?? ev.startsAt.toISOString(), endsAt: b.endsAt ?? ev.endsAt.toISOString(), timezone: b.timezone });
      const moved = s.getTime() !== ev.startsAt.getTime() || e.getTime() !== ev.endsAt.getTime();
      if (moved && !b.reason?.trim()) throw new BadRequestException('Informe o motivo da redesignação');
      const users = [...new Set([responsibleId, ...participantIds])];
      const conf = moved || b.responsibleId || b.participantIds ? await this.conflicts(tx, users, s, e, id) : [];
      if (conf.length && !b.force) throw new ConflictException({ message: 'Conflito de agenda', code: 'CONFLICT', conflicts: conf });
      const { force: _f, reason: _r, ...rest } = b;
      const y = await tx.event.update({ where: { id }, data: { ...rest, startsAt: s, endsAt: e, responsibleId, participantIds: users.filter((u) => u !== responsibleId) } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: moved ? 'event.reschedule' : 'event.update', entityType: 'event', entityId: id, changes: { before: { startsAt: ev.startsAt, endsAt: ev.endsAt, location: ev.location, room: ev.room, link: ev.link }, after: rest, reason: b.reason ?? null, conflictsAcknowledged: conf.map((c) => c.id) }, ip: a.ip });
      if (moved) await this.notif.notify(tx, { orgId: a.orgId, userIds: users.filter((u) => u !== a.userId), kind: 'agenda', title: `Compromisso redesignado: ${y.title}`, body: `${fmtWhen(ev)} → ${fmtWhen(y)}. Motivo: ${b.reason}`, link: `/agenda?evento=${id}`, sourceType: 'event', sourceId: id, dedupKey: `event:${id}:move:${s.getTime()}` });
      return { ...y, conflicts: conf };
    });
  }

  cancel(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const ev = await this.get(tx, a, id);
      if (ev.status !== 'agendado') throw new ConflictException('Compromisso já encerrado ou cancelado');
      const y = await tx.event.update({ where: { id }, data: { status: 'cancelado' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'event.cancel', entityType: 'event', entityId: id, changes: { reason }, ip: a.ip });
      await this.notif.notify(tx, { orgId: a.orgId, userIds: [ev.responsibleId, ...ev.participantIds].filter((u) => u !== a.userId), kind: 'agenda', title: `Compromisso cancelado: ${ev.title}`, body: reason, link: `/agenda?evento=${id}`, sourceType: 'event', sourceId: id, dedupKey: `event:${id}:cancel` });
      return y;
    });
  }

  /**
   * Ata e encaminhamentos (12.06): registra decisões e PROPÕE encaminhamentos.
   * Nada é criado automaticamente: tarefas são geradas só pelos itens que a pessoa confirmar.
   */
  minutes(a: OrgContext, id: string, b: { decisions?: string | null; requestedDocs?: string | null; notes?: string | null; outcome?: 'realizado' | 'redesignado' | 'nao_realizado'; followUps?: FollowUp[] }) {
    return this.db.tenant(a, async (tx) => {
      const ev = await this.get(tx, a, id);
      if (ev.startsAt > new Date()) throw new ConflictException('A ata só pode ser registrada após o início do compromisso');
      await assertMembers(tx, (b.followUps ?? []).map((f) => f.assigneeId));
      const minutes = { decisions: b.decisions ?? null, requestedDocs: b.requestedDocs ?? null, notes: b.notes ?? null, outcome: b.outcome ?? 'realizado', followUps: (b.followUps ?? []).map((f, i) => ({ ...f, index: i, createdTaskId: null })), recordedAt: new Date().toISOString(), recordedById: a.userId, recording: null };
      const y = await tx.event.update({ where: { id }, data: { minutes: minutes as never, status: b.outcome === 'redesignado' ? 'redesignado' : 'realizado' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: ev.minutes ? 'event.minutes.update' : 'event.minutes', entityType: 'event', entityId: id, changes: { outcome: minutes.outcome, followUps: minutes.followUps.length }, ip: a.ip });
      return y;
    });
  }

  /** Cria tarefas a partir dos encaminhamentos CONFIRMADOS pela pessoa. */
  confirmFollowUps(a: OrgContext, id: string, indexes: number[]) {
    return this.db.tenant(a, async (tx) => {
      const ev = await this.get(tx, a, id);
      const m = ev.minutes as { followUps?: (FollowUp & { index: number; createdTaskId: string | null })[] } | null;
      if (!m?.followUps?.length) throw new ConflictException('Não há encaminhamentos registrados');
      const created: string[] = [];
      for (const i of indexes) {
        const f = m.followUps[i];
        if (!f) throw new BadRequestException(`Encaminhamento ${i} inexistente`);
        if (f.createdTaskId) continue;
        const assignee = f.assigneeId ?? ev.responsibleId;
        if (!(await memberCanSee(tx, a.orgId, assignee, ev))) throw new ForbiddenException('Responsável indicado não tem acesso ao processo/caso');
        const t = await tx.task.create({
          data: {
            organizationId: a.orgId, title: f.title, description: `Encaminhamento de: ${ev.title} (${fmtWhen(ev)})${f.kind === 'prazo' ? '\nAtenção: se houver prazo processual, cadastre-o em Prazos para cálculo e validação.' : ''}`,
            caseId: ev.caseId, processId: ev.processId, eventId: ev.id, assigneeId: assignee, createdById: a.userId, priority: f.critical ? 'urgente' : 'normal',
            dueAt: f.dueDate ? new Date(`${f.dueDate}T21:00:00Z`) : null,
          },
        });
        f.createdTaskId = t.id;
        created.push(t.id);
      }
      await tx.event.update({ where: { id }, data: { minutes: m as never } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'event.followups', entityType: 'event', entityId: id, changes: { indexes, created }, ip: a.ip });
      return { created };
    });
  }

  // ---------- feed ICS (exportação; não é sincronização bidirecional) ----------
  async createFeed(a: OrgContext) {
    const token = randomBytes(24).toString('base64url');
    await this.db.tenant(a, async (tx) => {
      await tx.calendarFeed.updateMany({ where: { userId: a.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.calendarFeed.create({ data: { organizationId: a.orgId, userId: a.userId, tokenHash: createHash('sha256').update(token).digest('hex') } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar_feed.create', entityType: 'calendar_feed', ip: a.ip });
    });
    return { url: `${(process.env.PUBLIC_API_URL ?? process.env.APP_URL ?? '').replace(/\/$/, '')}/api/ics/${token}.ics`, token, note: 'Exportação somente-leitura. Alterações no Google/Outlook não voltam para o THEMIS.' };
  }

  feedStatus(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.calendarFeed.findFirst({ where: { userId: a.userId, revokedAt: null }, select: { createdAt: true } }));
  }

  revokeFeed(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      await tx.calendarFeed.updateMany({ where: { userId: a.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar_feed.revoke', entityType: 'calendar_feed', ip: a.ip });
      return { ok: true };
    });
  }

  /** Feed público por token: compromissos do usuário e prazos sob sua responsabilidade. Itens sigilosos sem detalhes. */
  async feed(token: string) {
    const hash = createHash('sha256').update(token).digest('hex');
    const f = await this.db.system((tx) => tx.calendarFeed.findFirst({ where: { tokenHash: hash, revokedAt: null } }));
    if (!f) throw new NotFoundException();
    const active = await this.db.system((tx) => tx.membership.findFirst({ where: { organizationId: f.organizationId, userId: f.userId, status: 'ACTIVE' }, select: { id: true } }));
    if (!active) throw new NotFoundException();
    return this.db.tenant({ orgId: f.organizationId, userId: f.userId }, async (tx) => {
      const since = new Date(Date.now() - 400 * 86_400_000), until = new Date(Date.now() + 400 * 86_400_000);
      const [events, deadlines] = await Promise.all([
        tx.event.findMany({ where: { startsAt: { gte: since, lte: until }, OR: [{ responsibleId: f.userId }, { participantIds: { has: f.userId } }] } }),
        tx.deadline.findMany({ where: { status: { notIn: ['cumprido', 'cancelado'] }, OR: [{ responsibleId: f.userId }, { reviewerId: f.userId }] } }),
      ]);
      const secretIds = new Set((await tx.legalProcess.findMany({ where: { id: { in: [...events, ...deadlines].map((x) => x.processId).filter((x): x is string => !!x) }, secret: true }, select: { id: true } })).map((p) => p.id));
      const app = (process.env.APP_URL ?? '').replace(/\/$/, '');
      const items: IcsItem[] = [
        ...events.map((e): IcsItem => {
          const secret = !!e.processId && secretIds.has(e.processId);
          return { uid: `event-${e.id}@themis`, title: secret ? `${label(e.type)} (sigiloso)` : `${label(e.type)}: ${e.title}`, description: secret ? null : e.agenda, location: secret ? null : [e.location, e.room].filter(Boolean).join(' — ') || null, url: app ? `${app}/agenda?evento=${e.id}` : null, start: e.startsAt, end: e.endsAt, status: e.status === 'cancelado' ? 'CANCELLED' : 'CONFIRMED', updated: e.updatedAt };
        }),
        ...deadlines.map((d): IcsItem => {
          const day = iso(d.validatedDate ?? d.calculatedDate!);
          const secret = !!d.processId && secretIds.has(d.processId);
          return { uid: `deadline-${d.id}@themis`, title: `${d.validatedDate ? 'PRAZO FATAL' : 'Prazo (não validado)'}: ${secret ? 'sigiloso' : d.title}`, start: day, end: addDays(day, 1), allDay: true, url: app ? `${app}/prazos/${d.id}` : null, updated: d.updatedAt };
        }),
      ];
      return buildIcs('THEMIS — minha agenda', items);
    });
  }
}

const LABEL: Record<string, string> = { audiencia: 'Audiência', pericia: 'Perícia', reuniao: 'Reunião', consulta: 'Consulta', compromisso: 'Compromisso' };
const label = (t: string) => LABEL[t] ?? 'Compromisso';
function fmtWhen(e: Pick<Event, 'startsAt' | 'timezone'>) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: e.timezone, dateStyle: 'short', timeStyle: 'short' }).format(e.startsAt);
}
