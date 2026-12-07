import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { formatCNJ, onlyDigits } from '../common/br-docs';
import { DbService } from '../common/db.service';
import { can } from '../common/permissions';
import { parse } from '../common/validation';
import { visibleCases, visibleProcesses } from '../common/visibility';

type Severity = 'critico' | 'urgente' | 'atencao' | 'info';

@Controller()
export class DashboardController {
  constructor(private db: DbService) {}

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
      if (can(a.permissions, 'contatos', 'view')) {
        cards.clientes = { total: await tx.contact.count({ where: { isClient: true, mergedIntoId: null } }), link: '/contatos?isClient=true' };
      }
      return {
        generatedAt: now,
        cards,
        unavailable: [
          { key: 'prazos', label: 'Prazos', phase: 3 },
          { key: 'publicacoes', label: 'Publicações', phase: 3 },
          { key: 'tarefas', label: 'Tarefas', phase: 3 },
          { key: 'agenda', label: 'Compromissos', phase: 3 },
          ...(can(a.permissions, 'financeiro', 'view') ? [{ key: 'financeiro', label: 'Financeiro', phase: 4 }] : []),
        ],
      };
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
      const order: Record<Severity, number> = { critico: 0, urgente: 1, atencao: 2, info: 3 };
      items.sort((x, y) => order[x.severity] - order[y.severity]);
      return { generatedAt: now, items, notCovered: ['Prazos vencidos e fatais (fase 3)', 'Publicações não tratadas (fase 3)', 'Tarefas atrasadas (fase 3)', 'Audiências (fase 3)'] };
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
