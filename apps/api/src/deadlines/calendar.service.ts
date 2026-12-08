import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CalendarEntry } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { NotificationsService } from '../notifications/notifications.service';
import { iso, movableSuggestions, nationalHolidays, toDate } from './engine';

export interface EntryInput {
  scope: 'tribunal' | 'comarca' | 'nacional_extra';
  court?: string | null;
  locality?: string | null;
  startDate: string;
  endDate: string;
  kind: 'feriado' | 'suspensao_prazos' | 'expediente_encerrado' | 'calendario_conferido';
  description: string;
  source: string;
}

const d = (s: string) => new Date(`${s}T00:00:00Z`);

/**
 * Calendário forense do escritório (10.03). Entradas nascem "pendente"; só "aprovado" entra no cálculo.
 * Entrada aprovada não é editada nem apagada: revoga-se e cadastra-se outra (histórico preservado).
 */
@Injectable()
export class CalendarService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  private check(e: EntryInput) {
    toDate(e.startDate); toDate(e.endDate);
    if (e.endDate < e.startDate) throw new BadRequestException('Data final anterior à inicial');
    if (e.scope !== 'nacional_extra' && !e.court?.trim()) throw new BadRequestException('Informe o tribunal');
    if (e.scope === 'comarca' && !e.locality?.trim()) throw new BadRequestException('Informe a comarca');
    if (e.kind === 'calendario_conferido' && e.scope !== 'tribunal') throw new BadRequestException('"Calendário conferido" vale para o tribunal inteiro');
    const days = (d(e.endDate).getTime() - d(e.startDate).getTime()) / 86_400_000;
    if (e.kind !== 'calendario_conferido' && days > 120) throw new BadRequestException('Período acima de 120 dias: divida em entradas menores');
  }

  list(a: OrgContext, f: { court?: string; year?: number; status?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.calendarEntry.findMany({
        where: {
          ...(f.court ? { OR: [{ court: { equals: f.court, mode: 'insensitive' } }, { scope: 'nacional_extra' }] } : {}),
          ...(f.status ? { status: f.status } : {}),
          ...(f.year ? { startDate: { lte: d(`${f.year}-12-31`) }, endDate: { gte: d(`${f.year}-01-01`) } } : {}),
        },
        orderBy: [{ startDate: 'asc' }],
      });
      const national = f.year ? [...nationalHolidays(f.year)].map(([date, description]) => ({ date, description })).sort((x, y) => x.date.localeCompare(y.date)) : [];
      return { rows: rows.map(fmt), national };
    });
  }

  create(a: OrgContext, e: EntryInput) {
    this.check(e);
    return this.db.tenant(a, async (tx) => {
      const row = await tx.calendarEntry.create({ data: { ...base(a, e), status: 'pendente' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.create', entityType: 'calendar_entry', entityId: row.id, changes: e, ip: a.ip });
      return fmt(row);
    });
  }

  /** Importação em lote (CSV: inicio;fim;tipo;descricao) — tudo entra como pendente. */
  import(a: OrgContext, b: { scope: EntryInput['scope']; court?: string | null; locality?: string | null; source: string; csv: string }) {
    const lines = b.csv.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const errors: { line: number; message: string }[] = [];
    const items: EntryInput[] = [];
    lines.forEach((l, i) => {
      const [s, e, k, ...desc] = l.split(/[;\t]/).map((x) => x.trim());
      const conv = (x: string) => (/^\d{2}\/\d{2}\/\d{4}$/.test(x) ? `${x.slice(6)}-${x.slice(3, 5)}-${x.slice(0, 2)}` : x);
      const kind = ({ feriado: 'feriado', suspensao: 'suspensao_prazos', suspensao_prazos: 'suspensao_prazos', expediente: 'expediente_encerrado', expediente_encerrado: 'expediente_encerrado' } as const)[(k ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '') as 'feriado'];
      const item = { scope: b.scope, court: b.court, locality: b.locality, startDate: conv(s ?? ''), endDate: conv(e || s || ''), kind, description: desc.join(' ').trim(), source: b.source } as EntryInput;
      try {
        if (/^inicio|^data/i.test(s ?? '')) return;
        if (!kind) throw new Error('tipo deve ser feriado, suspensao ou expediente');
        if (!item.description) throw new Error('descrição obrigatória');
        this.check(item);
        items.push(item);
      } catch (err) {
        errors.push({ line: i + 1, message: (err as Error).message });
      }
    });
    if (errors.length) throw new BadRequestException({ message: 'Arquivo com erros; nada foi importado', issues: errors.map((x) => ({ path: `linha ${x.line}`, message: x.message })) });
    if (items.length > 500) throw new BadRequestException('Máximo de 500 linhas por importação');
    return this.db.tenant(a, async (tx) => {
      await tx.calendarEntry.createMany({ data: items.map((e) => ({ ...base(a, e), status: 'pendente' })) });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.import', entityType: 'calendar_entry', changes: { count: items.length, court: b.court, source: b.source }, ip: a.ip });
      return { imported: items.length };
    });
  }

  /** Sugere datas móveis usuais (Carnaval, Corpus Christi…) como PENDENTES, para conferência com o ato oficial. */
  suggest(a: OrgContext, b: { court: string; year: number }) {
    return this.db.tenant(a, async (tx) => {
      const existing = await tx.calendarEntry.findMany({ where: { court: { equals: b.court, mode: 'insensitive' }, startDate: { gte: d(`${b.year}-01-01`), lte: d(`${b.year}-12-31`) } }, select: { startDate: true } });
      const have = new Set(existing.map((x) => iso(x.startDate)));
      const items = movableSuggestions(b.year).filter((s) => !have.has(s.date));
      await tx.calendarEntry.createMany({
        data: items.map((s) => ({ organizationId: a.orgId, scope: 'tribunal', court: b.court.toUpperCase(), startDate: d(s.date), endDate: d(s.date), kind: s.description.includes('verificar') ? 'expediente_encerrado' : 'feriado', description: s.description, source: 'Sugestão automática por data móvel — confirmar no ato oficial do tribunal antes de aprovar', status: 'pendente', createdById: a.userId })),
      });
      return { created: items.length };
    });
  }

  update(a: OrgContext, id: string, e: EntryInput) {
    this.check(e);
    return this.db.tenant(a, async (tx) => {
      const x = await this.one(tx, id);
      if (x.status !== 'pendente') throw new ConflictException('Entrada aprovada ou revogada não é editada: revogue e cadastre outra');
      const row = await tx.calendarEntry.update({ where: { id }, data: base(a, e) });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.update', entityType: 'calendar_entry', entityId: id, changes: { before: fmt(x), after: e }, ip: a.ip });
      return fmt(row);
    });
  }

  remove(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.one(tx, id);
      if (x.status !== 'pendente') throw new ConflictException('Só entradas pendentes podem ser excluídas; aprovadas são revogadas');
      await tx.calendarEntry.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.delete', entityType: 'calendar_entry', entityId: id, changes: fmt(x), ip: a.ip });
      return { ok: true };
    });
  }

  approve(a: OrgContext, ids: string[]) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.calendarEntry.findMany({ where: { id: { in: ids }, status: 'pendente' } });
      if (!rows.length) throw new NotFoundException('Nenhuma entrada pendente selecionada');
      await tx.calendarEntry.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'aprovado', approvedById: a.userId, approvedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.approve', entityType: 'calendar_entry', changes: { ids: rows.map((r) => r.id) }, ip: a.ip });
      const flagged = await this.flagImpacted(tx, a, rows, 'aprovação');
      return { approved: rows.length, deadlinesFlagged: flagged };
    });
  }

  revoke(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.one(tx, id);
      if (x.status !== 'aprovado') throw new ConflictException('Só entradas aprovadas podem ser revogadas');
      await tx.calendarEntry.update({ where: { id }, data: { status: 'revogado' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'calendar.revoke', entityType: 'calendar_entry', entityId: id, changes: { reason }, ip: a.ip });
      return { deadlinesFlagged: await this.flagImpacted(tx, a, [x], 'revogação') };
    });
  }

  private async one(tx: Tx, id: string) {
    const x = await tx.calendarEntry.findFirst({ where: { id } });
    if (!x) throw new NotFoundException('Entrada não encontrada');
    return x;
  }

  /** Reavalia prazos abertos possivelmente afetados (10.03): marca para recálculo e avisa responsáveis. */
  private async flagImpacted(tx: Tx, a: OrgContext, entries: CalendarEntry[], what: string) {
    let n = 0;
    for (const e of entries) {
      const courtFilter = e.scope === 'nacional_extra' ? {} : { court: { equals: e.court ?? '', mode: 'insensitive' as const } };
      const hit = await tx.deadline.findMany({
        where: {
          status: { notIn: ['protocolado', 'cumprido', 'cancelado'] }, ...courtFilter,
          eventDate: { lte: e.endDate },
          ...(e.kind === 'calendario_conferido' ? { calcStatus: 'provisorio' } : { calculatedDate: { gte: e.startDate } }),
        },
        select: { id: true, title: true, responsibleId: true, reviewerId: true },
      });
      if (!hit.length) continue;
      const reason = `Calendário alterado (${what}): ${e.description} — ${iso(e.startDate).split('-').reverse().join('/')}`;
      await tx.deadline.updateMany({ where: { id: { in: hit.map((h) => h.id) } }, data: { needsRecalc: true, recalcReason: reason } });
      for (const h of hit) {
        await this.notif.notify(tx, { orgId: a.orgId, userIds: [h.responsibleId, h.reviewerId].filter((u): u is string => !!u), kind: 'prazo', title: `Recalcular prazo: ${h.title}`, body: reason, link: `/prazos/${h.id}`, sourceType: 'deadline', sourceId: h.id, dedupKey: `deadline:${h.id}:cal:${e.id}:${what}` });
      }
      n += hit.length;
    }
    return n;
  }
}

function base(a: OrgContext, e: EntryInput) {
  return {
    organizationId: a.orgId, scope: e.scope, court: e.scope === 'nacional_extra' ? null : e.court!.trim().toUpperCase(), locality: e.scope === 'comarca' ? e.locality!.trim() : null,
    startDate: d(e.startDate), endDate: d(e.endDate), kind: e.kind, description: e.description.trim(), source: e.source.trim(), createdById: a.userId,
  };
}

const fmt = (r: CalendarEntry) => ({ ...r, startDate: iso(r.startDate), endDate: iso(r.endDate) });
