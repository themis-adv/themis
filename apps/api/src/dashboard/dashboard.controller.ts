import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { formatCNJ, onlyDigits } from '../common/br-docs';
import { DbService } from '../common/db.service';
import { can } from '../common/permissions';
import { parse } from '../common/validation';
import { visibleCases, visibleProcesses } from '../common/visibility';
import { linkedScope } from '../common/scope';
import { DeadlinesService } from '../deadlines/deadlines.service';
import { DocumentsService } from '../documents/documents.service';

const DEADLINE_SEV: Record<string, Severity> = { vencido: 'critico', critico: 'critico', urgente: 'urgente', atencao: 'atencao' };
const TASK_OPEN = { notIn: ['concluida', 'cancelada'] };
const PUB_OPEN = { notIn: ['tratada'] };

type Severity = 'critico' | 'urgente' | 'atencao' | 'info';

@Controller()
export class DashboardController {
  constructor(private db: DbService, private deadlines: DeadlinesService, private documents: DocumentsService) {}

  /** Dashboard por papel (02.01): cards só aparecem com permissão; números vêm de consultas reais. */
  @Get('dashboard') @Perm('dashboard', 'view')
  dashboard(@Auth() a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const now = new Date();
      const in7 = new Date(now.getTime() + 7 * 86_400_000);
      const cards: Record<string, unknown> = {};
      if (can(a.permissions, 'processos', 'view')) {
        const w = await visibleProcesses(tx, a);
        const [ativos, meus, falhas, monitorados] = await Promise.all([
          tx.legalProcess.count({ where: { AND: [w, { status: 'ativo' }] } }),
          tx.legalProcess.count({ where: { AND: [w, { status: 'ativo', responsibleId: a.userId }] } }),
          tx.legalProcess.count({ where: { AND: [w, { monitoring: 'falha' }] } }),
          tx.legalProcess.count({ where: { AND: [w, { monitoring: 'ativo' }] } }),
        ]);
        cards.processos = { ativos, meus, monitorados, falhasMonitoramento: falhas, link: '/processos?status=ativo' };
      }
      if (can(a.permissions, 'casos', 'view')) {
        const w = await visibleCases(tx, a);
        const groups = await tx.case.groupBy({ by: ['status'], where: w, _count: true });
        cards.casos = { porStatus: Object.fromEntries(groups.map((g) => [g.status, g._count])), meus: await tx.case.count({ where: { AND: [w, { responsibleId: a.userId, status: { notIn: ['concluido', 'arquivado'] } }] } }), link: '/casos' };
      }
      if (can(a.permissions, 'crm', 'view')) {
        const [abertos, atendimentos7d] = await Promise.all([
          tx.lead.count({ where: { stage: { notIn: ['contratado', 'perdido'] } } }),
          tx.attendance.count({ where: { scheduledAt: { gte: now, lte: in7 }, status: 'agendado' } }),
        ]);
        cards.crm = { leadsAbertos: abertos, atendimentosProximos7d: atendimentos7d, link: '/crm' };
      }
      if (can(a.permissions, 'prazos', 'view')) {
        const open = await this.deadlines.openViews(tx, a);
        const by = (u: string) => open.filter((x) => x.urgency === u).length;
        cards.prazos = {
          vencidos: by('vencido'), criticos: by('critico'), urgentes: by('urgente'), atencao: by('atencao'),
          naoValidados: open.filter((x) => !x.confirmed).length, recalcular: open.filter((x) => x.needsRecalc).length,
          meus: open.filter((x) => x.responsibleId === a.userId).length, link: '/prazos',
        };
      }
      if (can(a.permissions, 'publicacoes', 'view')) {
        const w = await linkedScope(tx, a, { process: true, case: false });
        const [naoLidas, naoTratadas, vinculoPendente] = await Promise.all([
          tx.publication.count({ where: { AND: [w, { readAt: null, relation: { not: 'duplicada' } }] } }),
          tx.publication.count({ where: { AND: [w, { status: PUB_OPEN, relation: { not: 'duplicada' } }] } }),
          tx.publication.count({ where: { AND: [w, { processId: null, status: PUB_OPEN }] } }),
        ]);
        cards.publicacoes = { naoLidas, naoTratadas, vinculoPendente, link: '/publicacoes' };
      }
      if (can(a.permissions, 'tarefas', 'view')) {
        const w = await linkedScope(tx, a);
        const [minhas, atrasadas, emRevisao] = await Promise.all([
          tx.task.count({ where: { AND: [w, { assigneeId: a.userId, status: TASK_OPEN }] } }),
          tx.task.count({ where: { AND: [w, { assigneeId: a.userId, status: TASK_OPEN, dueAt: { lt: now } }] } }),
          tx.task.count({ where: { AND: [w, { approverId: a.userId, status: 'em_revisao' }] } }),
        ]);
        cards.tarefas = { minhas, atrasadas, aguardandoMinhaRevisao: emRevisao, link: '/tarefas?view=minhas' };
      }
      if (can(a.permissions, 'agenda', 'view')) {
        const w = await linkedScope(tx, a);
        const [proximos7d, audiencias7d] = await Promise.all([
          tx.event.count({ where: { AND: [w, { status: 'agendado', startsAt: { gte: now, lte: in7 } }] } }),
          tx.event.count({ where: { AND: [w, { status: 'agendado', type: 'audiencia', startsAt: { gte: now, lte: in7 } }] } }),
        ]);
        cards.agenda = { proximos7d, audiencias7d, link: '/agenda' };
      }
      if (can(a.permissions, 'contatos', 'view')) {
        cards.clientes = { total: await tx.contact.count({ where: { isClient: true, mergedIntoId: null } }), link: '/contatos?isClient=true' };
      }
      if (can(a.permissions, 'documentos', 'view')) {
        const w = await this.documents.scope(tx, a);
        const [minutasEmRevisao, enviadosPeloCliente] = await Promise.all([
          tx.document.count({ where: { AND: [w, { kind: 'minuta', reviewStatus: 'em_revisao', status: 'ativo' }] } }),
          tx.document.count({ where: { AND: [w, { source: 'cliente', status: 'ativo', createdAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }] } }),
        ]);
        cards.documentos = { minutasEmRevisao, enviadosPeloCliente7d: enviadosPeloCliente, link: '/documentos' };
      }
      if (can(a.permissions, 'contratos', 'view')) {
        const w = (await linkedScope(tx, a)) as object;
        const groups = await tx.contract.groupBy({ by: ['status'], where: w, _count: true });
        cards.contratos = { porStatus: Object.fromEntries(groups.map((g) => [g.status, g._count])), link: '/contratos' };
      }
      if (can(a.permissions, 'financeiro', 'view')) {
        const w = (await linkedScope(tx, a)) as object;
        const open = { status: { in: ['previsto', 'parcial'] } };
        const today = new Date(now.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }));
        const in30 = new Date(today.getTime() + 30 * 86_400_000);
        const sum = async (where: object) => (await tx.finEntry.aggregate({ where: { AND: [w, open, where] }, _sum: { amount: true }, _count: true }));
        const [recVencido, rec30, pag7] = await Promise.all([
          sum({ type: 'receita', dueDate: { lt: today } }),
          sum({ type: 'receita', dueDate: { gte: today, lte: in30 } }),
          sum({ type: 'despesa', dueDate: { lte: new Date(today.getTime() + 7 * 86_400_000) } }),
        ]);
        const money = (x: { _sum: { amount: unknown }; _count: number }) => ({ total: x._sum.amount ? String(x._sum.amount) : '0.00', count: x._count });
        cards.financeiro = { receberVencido: money(recVencido), receber30d: money(rec30), pagar7d: money(pag7), link: '/financeiro' };
      }
      if (can(a.permissions, 'timesheet', 'approve')) {
        const all = ['admin', 'gestor', 'financeiro'].includes(a.roleKey ?? '');
        const team = all ? null : (await tx.teamMember.findMany({ where: { teamId: { in: a.teamIds } }, select: { userId: true } })).map((m) => m.userId);
        cards.timesheet = { aguardandoAprovacao: await tx.timeEntry.count({ where: { status: 'enviado', userId: team ? { in: team, not: a.userId } : { not: a.userId } } }), link: '/financeiro/horas?status=enviado' };
      }
      return { generatedAt: now, cards, unavailable: [] };
    });
  }

  /** Central de urgências (02.02): cada item tem gravidade, motivo e ação — não só cor. */
  @Get('urgencies') @Perm('dashboard', 'view')
  urgencies(@Auth() a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const now = new Date();
      const items: { severity: Severity; kind: string; title: string; reason: string; action: string; link: string; at?: Date | null }[] = [];
      if (can(a.permissions, 'processos', 'view')) {
        const failed = await tx.legalProcess.findMany({ where: { AND: [await visibleProcesses(tx, a), { monitoring: 'falha' }] }, take: 50 });
        for (const p of failed) {
          items.push({
            severity: 'urgente', kind: 'integracao', title: `Monitoramento falhou: ${p.cnj ? formatCNJ(p.cnj) : p.nonCnjNumber}`,
            reason: `${p.monitoringReason ?? 'Falha de integração'}. Última captura válida: ${p.lastSyncOkAt ? p.lastSyncOkAt.toLocaleString('pt-BR') : 'nunca'}. Movimentações recentes podem não estar no sistema.`,
            action: 'Conferir no tribunal ou reparar a integração', link: `/processos/${p.id}`, at: p.lastSyncAt,
          });
        }
      }
      if (can(a.permissions, 'crm', 'view')) {
        const [soon, overdueLeads] = await Promise.all([
          tx.attendance.findMany({ where: { status: 'agendado', scheduledAt: { gte: now, lte: new Date(now.getTime() + 86_400_000) }, professionalId: a.userId }, orderBy: { scheduledAt: 'asc' } }),
          tx.lead.findMany({ where: { stage: { notIn: ['contratado', 'perdido'] }, nextActionAt: { lt: now }, ownerId: a.userId }, orderBy: { nextActionAt: 'asc' }, take: 50 }),
        ]);
        for (const at of soon) items.push({ severity: 'atencao', kind: 'atendimento', title: 'Atendimento nas próximas 24h', reason: `Agendado para ${at.scheduledAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (${at.modality})`, action: 'Preparar atendimento', link: `/crm/atendimentos?id=${at.id}`, at: at.scheduledAt });
        for (const l of overdueLeads) items.push({ severity: 'urgente', kind: 'lead', title: `Próxima ação atrasada: ${l.name}`, reason: l.nextAction ?? 'Sem descrição', action: 'Retomar contato', link: `/crm/leads/${l.id}`, at: l.nextActionAt });
      }
      if (can(a.permissions, 'contatos', 'view')) {
        const rows: { id: string; name: string; d: number }[] = await tx.$queryRaw`
          SELECT id::text, name, (make_date(extract(year from now())::int, extract(month from "birthDate")::int, LEAST(extract(day from "birthDate")::int, 28)) - current_date) AS d
          FROM "Contact" WHERE "birthdayReminder" AND "birthDate" IS NOT NULL AND "mergedIntoId" IS NULL`;
        for (const r of rows.filter((x) => x.d >= 0 && x.d <= 7)) {
          items.push({ severity: 'info', kind: 'aniversario', title: `Aniversário: ${r.name}`, reason: r.d === 0 ? 'Hoje' : `Em ${r.d} dia(s)`, action: 'Ver contato', link: `/contatos/${r.id}` });
        }
      }
      if (can(a.permissions, 'prazos', 'view')) {
        for (const x of await this.deadlines.openViews(tx, a)) {
          const sev = x.urgency ? DEADLINE_SEV[x.urgency] : undefined;
          if (!sev && !x.needsRecalc) continue;
          const date = x.effectiveDate ? `${x.effectiveDate.slice(8, 10)}/${x.effectiveDate.slice(5, 7)}/${x.effectiveDate.slice(0, 4)}` : '—';
          items.push({
            severity: x.needsRecalc ? 'critico' : sev!, kind: 'prazo', title: `${x.urgency === 'vencido' ? 'Prazo vencido' : 'Prazo'}: ${x.title}`,
            reason: x.needsRecalc ? 'Calendário mudou após o cálculo — recalcular e revalidar.' : `Data fatal ${date}${x.confirmed ? '' : ' (calculada, ainda não validada por pessoa)'}; ${x.businessDaysLeft} dia(s) útil(eis).`,
            action: x.needsRecalc ? 'Recalcular' : x.confirmed ? 'Abrir prazo' : 'Validar data', link: `/prazos/${x.id}`,
          });
        }
      }
      if (can(a.permissions, 'publicacoes', 'view')) {
        const pubs = await tx.publication.findMany({ where: { AND: [await linkedScope(tx, a, { process: true, case: false }), { status: PUB_OPEN, relation: { not: 'duplicada' }, OR: [{ assigneeId: a.userId }, { assigneeId: null }] }] }, orderBy: { availableAt: 'asc' }, take: 30 });
        for (const p of pubs) {
          items.push({ severity: p.risk === 'alto' ? 'urgente' : 'atencao', kind: 'publicacao', title: `Publicação não tratada${p.risk === 'alto' ? ' (termos de risco)' : ''}`, reason: `Disponibilizada em ${p.availableAt.toISOString().slice(0, 10).split('-').reverse().join('/')}${p.processId ? '' : '; sem processo vinculado'}`, action: 'Tratar publicação', link: `/publicacoes/${p.id}`, at: p.availableAt });
        }
      }
      if (can(a.permissions, 'tarefas', 'view')) {
        const late = await tx.task.findMany({ where: { AND: [await linkedScope(tx, a), { assigneeId: a.userId, status: TASK_OPEN, dueAt: { lt: now } }] }, orderBy: { dueAt: 'asc' }, take: 30 });
        for (const t of late) items.push({ severity: t.priority === 'alta' || t.priority === 'urgente' ? 'urgente' : 'atencao', kind: 'tarefa', title: `Tarefa atrasada: ${t.title}`, reason: `Vencia em ${t.dueAt!.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, action: 'Abrir tarefa', link: `/tarefas/${t.id}`, at: t.dueAt });
      }
      if (can(a.permissions, 'agenda', 'view')) {
        const soonEv = await tx.event.findMany({ where: { AND: [await linkedScope(tx, a), { status: 'agendado', type: 'audiencia', startsAt: { gte: now, lte: new Date(now.getTime() + 2 * 86_400_000) } }] }, orderBy: { startsAt: 'asc' }, take: 20 });
        for (const e of soonEv) items.push({ severity: 'urgente', kind: 'audiencia', title: `Audiência: ${e.title}`, reason: `Em ${e.startsAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}${e.location ? ` — ${e.location}` : ''}`, action: 'Preparar audiência', link: `/agenda?id=${e.id}`, at: e.startsAt });
      }
      const order: Record<Severity, number> = { critico: 0, urgente: 1, atencao: 2, info: 3 };
      items.sort((x, y) => order[x.severity] - order[y.severity]);
      return { generatedAt: now, items, notCovered: [] as string[] };
    });
  }

  /** Busca global (02.03): só retorna o que o usuário pode acessar. */
  @Get('search') @Perm('dashboard', 'view')
  search(@Auth() a: OrgContext, @Query() q: unknown) {
    const { q: term } = parse(z.object({ q: z.string().trim().min(2).max(100) }), q);
    const digits = onlyDigits(term);
    return this.db.tenant(a, async (tx) => {
      const results: { type: string; id: string; title: string; subtitle?: string; link: string }[] = [];
      if (can(a.permissions, 'contatos', 'view')) {
        const rows = await tx.contact.findMany({ where: { mergedIntoId: null, OR: [{ name: { contains: term, mode: 'insensitive' } }, { email: { contains: term, mode: 'insensitive' } }, ...(digits.length >= 5 ? [{ document: { startsWith: digits } }] : [])] }, take: 8 });
        results.push(...rows.map((c) => ({ type: 'contato', id: c.id, title: c.name, subtitle: c.isClient ? 'Cliente' : 'Contato', link: `/contatos/${c.id}` })));
      }
      if (can(a.permissions, 'processos', 'view')) {
        const rows = await tx.legalProcess.findMany({ where: { AND: [await visibleProcesses(tx, a), { OR: [...(digits.length >= 4 ? [{ cnj: { contains: digits } }] : []), { nonCnjNumber: { contains: term, mode: 'insensitive' } }, { className: { contains: term, mode: 'insensitive' } }] }] }, take: 8 });
        results.push(...rows.map((p) => ({ type: 'processo', id: p.id, title: p.cnj ? formatCNJ(p.cnj) : p.nonCnjNumber!, subtitle: [p.court, p.className].filter(Boolean).join(' · '), link: `/processos/${p.id}` })));
      }
      if (can(a.permissions, 'casos', 'view')) {
        const rows = await tx.case.findMany({ where: { AND: [await visibleCases(tx, a), { OR: [{ title: { contains: term, mode: 'insensitive' } }, ...(/^\d+$/.test(term) ? [{ number: Number(term) }] : [])] }] }, take: 8 });
        results.push(...rows.map((c) => ({ type: 'caso', id: c.id, title: `#${c.number} ${c.title}`, subtitle: c.status, link: `/casos/${c.id}` })));
      }
      if (can(a.permissions, 'crm', 'view')) {
        const rows = await tx.lead.findMany({ where: { OR: [{ name: { contains: term, mode: 'insensitive' } }, { email: { contains: term, mode: 'insensitive' } }] }, take: 5 });
        results.push(...rows.map((l) => ({ type: 'lead', id: l.id, title: l.name, subtitle: `Lead · ${l.stage}`, link: `/crm/leads/${l.id}` })));
      }
      return { results };
    });
  }
}
