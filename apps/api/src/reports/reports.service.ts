import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getFile, putFile, removeFile } from '../attachments/storage';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { formatCNJ } from '../common/br-docs';
import { DbService } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { can, Module } from '../common/permissions';
import { linkedScope, memberContext } from '../common/scope';
import { visibleProcesses } from '../common/visibility';
import { fromCents, toCents } from '../finance/defaults';
import { FinanceService } from '../finance/finance.service';

export const REPORTS = {
  processos: { title: 'Carteira de processos', module: 'processos' as Module },
  tarefas: { title: 'Tarefas e SLA', module: 'tarefas' as Module },
  crm: { title: 'Atendimentos e funil comercial', module: 'crm' as Module },
  financeiro: { title: 'Financeiro: projetado × recebido', module: 'financeiro' as Module },
  exito: { title: 'Êxito e encerramentos', module: 'processos' as Module },
} as const;
export type ReportKey = keyof typeof REPORTS;
export type ReportParams = { from: string; to: string; responsibleId?: string; status?: string; area?: string; court?: string; basis?: 'criados' | 'encerrados' | 'ativos' };
type Col = { key: string; label: string };
export type Report = { key: ReportKey; title: string; period: { from: string; to: string }; summary: { label: string; value: string | number }[]; groups: { title: string; rows: { label: string; value: string | number; extra?: string }[] }[]; columns: Col[]; rows: Record<string, string | number | null>[]; notes: string[] };

const EXPORT_HOURS = 24;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const br = (s: string | null) => (s ? s.split('-').reverse().join('/') : '');
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 1000) / 10}%` : '—');
const count = <T>(xs: T[], key: (x: T) => string | null | undefined) => Object.entries(xs.reduce<Record<string, number>>((m, x) => { const k = key(x) || '(não informado)'; m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
const monthsBetween = (from: string, to: string) => { const out: string[] = []; let d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); const end = new Date(`${to.slice(0, 7)}-01T00:00:00Z`); while (d <= end && out.length < 24) { out.push(d.toISOString().slice(0, 7)); d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)); } return out; };

/** Relatórios gerenciais (18): números com definição explícita, exportação com registro e links temporários. */
@Injectable()
export class ReportsService {
  private readonly log = new Logger('Relatórios');
  constructor(private db: DbService, private audit: AuditService, private fin: FinanceService, private mail: MailService) {}

  private check(a: OrgContext, key: ReportKey) {
    if (!can(a.permissions, REPORTS[key].module, 'view')) throw new ForbiddenException(`Sem acesso ao módulo de origem deste relatório`);
  }

  async run(a: OrgContext, key: ReportKey, p: ReportParams): Promise<Report> {
    this.check(a, key);
    if (p.from > p.to) throw new BadRequestException('Período inválido');
    const base = { key, title: REPORTS[key].title, period: { from: p.from, to: p.to } };
    const from = new Date(`${p.from}T00:00:00-03:00`), to = new Date(`${p.to}T23:59:59.999-03:00`);
    const names = await this.db.tenant(a, (tx) => tx.membership.findMany({ where: { organizationId: a.orgId }, select: { userId: true, user: { select: { name: true } } } }));
    const who = (id: string | null | undefined) => names.find((m) => m.userId === id)?.user.name ?? '—';

    if (key === 'processos' || key === 'exito') {
      return this.db.tenant(a, async (tx) => {
        const basis = key === 'exito' ? 'encerrados' : p.basis ?? 'ativos';
        const where = {
          AND: [await visibleProcesses(tx, a), p.responsibleId ? { responsibleId: p.responsibleId } : {}, p.area ? { area: p.area } : {}, p.court ? { court: p.court } : {}, p.status ? { status: p.status } : {},
            basis === 'criados' ? { createdAt: { gte: from, lte: to } } : basis === 'encerrados' ? { closedAt: { gte: from, lte: to } } : { createdAt: { lte: to }, OR: [{ closedAt: null }, { closedAt: { gt: to } }] }],
        };
        // uma linha por processo (id único): nenhum processo é contado duas vezes
        const rows = await tx.legalProcess.findMany({ where, orderBy: { createdAt: 'asc' }, select: { id: true, cnj: true, nonCnjNumber: true, className: true, area: true, court: true, phase: true, status: true, responsibleId: true, claimValueCents: true, createdAt: true, closedAt: true, outcome: true } });
        const claim = rows.reduce((s, r) => s + Number(r.claimValueCents ?? 0n), 0);
        if (key === 'processos') {
          return { ...base,
            summary: [{ label: basis === 'criados' ? 'Processos cadastrados no período' : basis === 'encerrados' ? 'Processos encerrados no período' : 'Processos ativos ao fim do período', value: rows.length }, { label: 'Soma do valor da causa', value: fromCents(claim) }],
            groups: [{ title: 'Por situação', rows: count(rows, (r) => r.status) }, { title: 'Por área', rows: count(rows, (r) => r.area) }, { title: 'Por tribunal', rows: count(rows, (r) => r.court) }, { title: 'Por fase', rows: count(rows, (r) => r.phase) }, { title: 'Por responsável', rows: count(rows, (r) => who(r.responsibleId)) }],
            columns: [{ key: 'numero', label: 'Número' }, { key: 'classe', label: 'Classe' }, { key: 'area', label: 'Área' }, { key: 'tribunal', label: 'Tribunal' }, { key: 'fase', label: 'Fase' }, { key: 'situacao', label: 'Situação' }, { key: 'responsavel', label: 'Responsável' }, { key: 'valorCausa', label: 'Valor da causa' }, { key: 'cadastro', label: 'Cadastro' }, { key: 'encerramento', label: 'Encerramento' }],
            rows: rows.map((r) => ({ numero: r.cnj ? formatCNJ(r.cnj) : r.nonCnjNumber, classe: r.className, area: r.area, tribunal: r.court, fase: r.phase, situacao: r.status, responsavel: who(r.responsibleId), valorCausa: r.claimValueCents != null ? fromCents(Number(r.claimValueCents)) : null, cadastro: day(r.createdAt), encerramento: day(r.closedAt) })),
            notes: [`Corte: ${basis === 'ativos' ? 'cadastrados até o fim do período e não encerrados até essa data' : basis === 'criados' ? 'data de cadastro no THEMIS' : 'data de encerramento interno'}.`, 'Cada processo aparece uma vez, mesmo que vinculado a mais de um caso ou parte.', 'Respeita a visibilidade do usuário (segredo, equipe, privados).'],
          };
        }
        // êxito: resultado econômico ≠ honorários recebidos
        const honor = await tx.finEntry.findMany({ where: { AND: [await linkedScope(tx, a), { processId: { in: rows.map((r) => r.id) }, type: 'receita', nature: 'honorario' }] }, select: { processId: true, movements: { select: { kind: true, amount: true } } } });
        const received = (pid: string) => honor.filter((e) => e.processId === pid).reduce((s, e) => s + e.movements.reduce((t, m) => t + (m.kind === 'pagamento' ? 1 : m.kind === 'estorno' ? -1 : 0) * toCents(m.amount.toFixed(2)), 0), 0);
        const o = (r: (typeof rows)[number]) => (r.outcome ?? {}) as { outcome?: string; success?: string; amountCents?: number | null; decidedAt?: string };
        const byArea = Object.entries(rows.reduce<Record<string, Record<string, number>>>((m, r) => { const k = r.area || '(não informado)'; m[k] ??= {}; const s = o(r).success ?? 'nao_informado'; m[k][s] = (m[k][s] ?? 0) + 1; return m; }, {}));
        const success = rows.filter((r) => ['exito', 'parcial'].includes(o(r).success ?? '')).length;
        return { ...base,
          summary: [{ label: 'Encerrados no período', value: rows.length }, { label: 'Com êxito total ou parcial', value: `${success} (${pct(success, rows.filter((r) => o(r).success !== 'nao_aplicavel').length)})` }, { label: 'Resultado econômico informado no encerramento', value: fromCents(rows.reduce((s, r) => s + (o(r).amountCents ?? 0), 0)) }, { label: 'Honorários efetivamente recebidos destes processos', value: fromCents(rows.reduce((s, r) => s + received(r.id), 0)) }],
          groups: [{ title: 'Por resultado', rows: count(rows, (r) => o(r).outcome) }, { title: 'Por categoria de êxito', rows: count(rows, (r) => o(r).success) }, ...byArea.map(([area, m]) => ({ title: `Área: ${area}`, rows: Object.entries(m).map(([label, value]) => ({ label, value })) }))],
          columns: [{ key: 'numero', label: 'Número' }, { key: 'area', label: 'Área' }, { key: 'resultado', label: 'Resultado' }, { key: 'exito', label: 'Êxito' }, { key: 'decisao', label: 'Data da decisão' }, { key: 'valorEconomico', label: 'Resultado econômico' }, { key: 'honorariosRecebidos', label: 'Honorários recebidos' }, { key: 'responsavel', label: 'Responsável' }],
          rows: rows.map((r) => ({ numero: r.cnj ? formatCNJ(r.cnj) : r.nonCnjNumber, area: r.area, resultado: o(r).outcome ?? null, exito: o(r).success ?? null, decisao: o(r).decidedAt ?? null, valorEconomico: o(r).amountCents != null ? fromCents(o(r).amountCents!) : null, honorariosRecebidos: fromCents(received(r.id)), responsavel: who(r.responsibleId) })),
          notes: ['"Resultado econômico" é o valor informado no encerramento (ganho/condenação/acordo); não é receita do escritório nem sucumbência.', '"Honorários recebidos" soma pagamentos menos estornos de lançamentos de honorários vinculados ao processo.', 'A classificação interna não substitui a leitura da decisão.'],
        };
      });
    }

    if (key === 'tarefas') {
      return this.db.tenant(a, async (tx) => {
        const scope = await linkedScope(tx, a);
        const t = await tx.task.findMany({ where: { AND: [scope, p.responsibleId ? { assigneeId: p.responsibleId } : {}, { OR: [{ createdAt: { gte: from, lte: to } }, { completedAt: { gte: from, lte: to } }, { status: { in: ['a_fazer', 'em_andamento', 'em_revisao'] }, createdAt: { lte: to } }] }] }, select: { id: true, title: true, status: true, assigneeId: true, dueAt: true, createdAt: true, completedAt: true, approvalStatus: true, blockedReason: true, dependsOn: true, priority: true } });
        const teams = await tx.team.findMany({ select: { name: true, members: { select: { userId: true } } } });
        const done = t.filter((x) => x.status === 'concluida' && x.completedAt && x.completedAt >= from && x.completedAt <= to);
        const open = t.filter((x) => ['a_fazer', 'em_andamento', 'em_revisao'].includes(x.status));
        const late = open.filter((x) => x.dueAt && x.dueAt < (to < new Date() ? to : new Date()));
        const onTime = done.filter((x) => !x.dueAt || x.completedAt! <= x.dueAt).length;
        const avgH = done.length ? Math.round(done.reduce((s, x) => s + (x.completedAt!.getTime() - x.createdAt.getTime()), 0) / done.length / 3_600_000) : 0;
        return { ...base,
          summary: [{ label: 'Pendentes', value: open.filter((x) => x.status !== 'em_revisao').length }, { label: 'Em revisão', value: open.filter((x) => x.status === 'em_revisao').length }, { label: 'Concluídas no período', value: done.length }, { label: 'Concluídas no prazo', value: `${onTime} (${pct(onTime, done.length)})` }, { label: 'Atrasadas (abertas)', value: late.length }, { label: 'Tempo médio até concluir', value: `${avgH} h` }, { label: 'Devolvidas na aprovação (qualidade)', value: t.filter((x) => x.approvalStatus === 'devolvida').length }, { label: 'Bloqueadas', value: open.filter((x) => x.blockedReason).length }, { label: 'Com dependências', value: open.filter((x) => x.dependsOn.length).length }],
          groups: [
            { title: 'Por responsável (concluídas / abertas / atrasadas)', rows: [...new Set(t.map((x) => x.assigneeId))].map((u) => ({ label: who(u), value: done.filter((x) => x.assigneeId === u).length, extra: `${open.filter((x) => x.assigneeId === u).length} abertas, ${late.filter((x) => x.assigneeId === u).length} atrasadas` })) },
            { title: 'Por equipe (concluídas)', rows: teams.map((tm) => ({ label: tm.name, value: done.filter((x) => tm.members.some((m) => m.userId === x.assigneeId)).length })) },
          ],
          columns: [{ key: 'titulo', label: 'Tarefa' }, { key: 'responsavel', label: 'Responsável' }, { key: 'situacao', label: 'Situação' }, { key: 'prioridade', label: 'Prioridade' }, { key: 'prazo', label: 'Prazo' }, { key: 'concluida', label: 'Concluída em' }, { key: 'bloqueio', label: 'Bloqueio' }],
          rows: t.map((x) => ({ titulo: x.title, responsavel: who(x.assigneeId), situacao: x.status, prioridade: x.priority, prazo: day(x.dueAt), concluida: day(x.completedAt), bloqueio: x.blockedReason })),
          notes: ['Volume (quantidade concluída) e qualidade (devoluções na aprovação) são medidos separadamente.', 'Atraso: tarefa aberta com prazo anterior ao fim do período (ou a hoje).'],
        };
      });
    }

    if (key === 'crm') {
      return this.db.tenant(a, async (tx) => {
        const leads = await tx.lead.findMany({ where: { createdAt: { gte: from, lte: to }, ...(p.responsibleId ? { ownerId: p.responsibleId } : {}) }, select: { source: true, stage: true, lostReason: true, area: true } });
        const [att, props] = await Promise.all([
          tx.attendance.findMany({ where: { scheduledAt: { gte: from, lte: to } }, select: { status: true, paid: true, caseId: true } }),
          tx.proposal.findMany({ where: { createdAt: { gte: from, lte: to } }, select: { status: true, amountCents: true } }),
        ]);
        const reached = (st: string[]) => leads.filter((l) => st.includes(l.stage)).length;
        const bySource = [...new Set(leads.map((l) => l.source))].map((s) => { const x = leads.filter((l) => l.source === s); const won = x.filter((l) => l.stage === 'contratado').length; return { label: s, value: x.length, extra: `${won} contratados (${pct(won, x.length)})` }; });
        return { ...base,
          summary: [{ label: 'Leads no período', value: leads.length }, { label: 'Chegaram à consulta ou além', value: reached(['consulta', 'proposta', 'contratado']) }, { label: 'Chegaram à proposta ou além', value: reached(['proposta', 'contratado']) }, { label: 'Contratados', value: `${reached(['contratado'])} (${pct(reached(['contratado']), leads.length)})` }, { label: 'Perdidos', value: reached(['perdido']) }, { label: 'Atendimentos realizados', value: att.filter((x) => x.status === 'realizado').length }, { label: 'Atendimentos que viraram caso', value: att.filter((x) => x.caseId).length }, { label: 'Propostas enviadas / aceitas', value: `${props.filter((x) => x.status !== 'rascunho').length} / ${props.filter((x) => x.status === 'aceita').length}` }],
          groups: [{ title: 'Funil por origem', rows: bySource }, { title: 'Etapa atual', rows: count(leads, (l) => l.stage) }, { title: 'Motivos de perda', rows: count(leads.filter((l) => l.stage === 'perdido'), (l) => l.lostReason) }, { title: 'Área', rows: count(leads, (l) => l.area) }],
          columns: [{ key: 'origem', label: 'Origem' }, { key: 'leads', label: 'Leads' }, { key: 'contratados', label: 'Contratados' }],
          rows: bySource.map((s) => ({ origem: s.label, leads: s.value, contratados: leads.filter((l) => l.source === s.label && l.stage === 'contratado').length })),
          notes: [`${leads.filter((l) => !l.area).length} lead(s) sem área informada: a análise por área é parcial.`, 'Leads ainda abertos podem converter depois do período; a taxa é do momento da consulta.', 'Captação deve observar o Código de Ética da OAB (sem mercantilização).'],
        };
      });
    }

    // financeiro: reaproveita o resumo mensal (mesmas regras, sem dupla contagem)
    const months = monthsBetween(p.from, p.to);
    const per = [] as Awaited<ReturnType<FinanceService['summary']>>[];
    for (const m of months) per.push(await this.fin.summary(a, m));
    const byCase = await this.db.tenant(a, async (tx) => {
      const ex = await tx.finEntry.groupBy({ by: ['caseId'], where: { AND: [await linkedScope(tx, a), { type: 'despesa', status: { not: 'cancelado' }, dueDate: { gte: from, lte: to }, caseId: { not: null } }] }, _sum: { amount: true } });
      const cases = await tx.case.findMany({ where: { id: { in: ex.map((e) => e.caseId!) } }, select: { id: true, number: true, title: true } });
      return ex.map((e) => { const c = cases.find((x) => x.id === e.caseId); return { label: c ? `#${c.number} ${c.title}` : '—', value: e._sum.amount?.toFixed(2) ?? '0.00' }; }).sort((x, y) => Number(y.value) - Number(x.value));
    });
    const sum = (f: (s: (typeof per)[number]) => string) => fromCents(per.reduce((t, s) => t + toCents(f(s)), 0));
    return { ...base,
      summary: [{ label: 'Receita projetada (competência)', value: sum((s) => s.competence.revenue) }, { label: 'Recebido (caixa)', value: sum((s) => s.cash.in) }, { label: 'Despesas do escritório', value: sum((s) => s.competence.expenses) }, { label: 'Em atraso (hoje)', value: per.at(-1)?.overdue.amount ?? '0.00' }, { label: 'Recursos de clientes (adiantamentos/créditos)', value: sum((s) => s.cash.clientFunds) }],
      groups: [{ title: 'Despesas por caso', rows: byCase }],
      columns: [{ key: 'mes', label: 'Mês' }, { key: 'projetado', label: 'Receita projetada' }, { key: 'recebido', label: 'Recebido' }, { key: 'despesas', label: 'Despesas' }, { key: 'resultado', label: 'Resultado (competência)' }, { key: 'aReceber', label: 'A receber no mês' }],
      rows: per.map((s) => ({ mes: s.month, projetado: s.competence.revenue, recebido: s.cash.in, despesas: s.competence.expenses, resultado: s.competence.result, aReceber: s.forecast.receivable })),
      notes: ['Projetado = lançamentos de receita pela competência; recebido = pagamentos menos estornos no mês (caixa). São visões diferentes e não se somam.', 'Adiantamentos e custas reembolsáveis ficam fora da receita e da despesa do escritório.'],
    };
  }

  // ---------------- exportação (18.06) ----------------

  async render(r: Report, format: 'csv' | 'xlsx' | 'pdf', org: string): Promise<Buffer> {
    const cell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    if (format === 'csv') return Buffer.from('﻿' + [r.columns.map((c) => cell(c.label)).join(';'), ...r.rows.map((x) => r.columns.map((c) => cell(x[c.key])).join(';'))].join('\r\n'), 'utf8');
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const s = wb.addWorksheet('Resumo');
      s.addRow([r.title]).font = { bold: true, size: 14 };
      s.addRow([`Período: ${br(r.period.from)} a ${br(r.period.to)} — ${org}`]);
      s.addRow([]);
      for (const x of r.summary) s.addRow([x.label, x.value]);
      for (const g of r.groups) { s.addRow([]); s.addRow([g.title]).font = { bold: true }; for (const x of g.rows) s.addRow([x.label, x.value, x.extra ?? '']); }
      s.addRow([]); for (const n of r.notes) s.addRow([n]);
      s.getColumn(1).width = 50; s.getColumn(2).width = 20;
      const d = wb.addWorksheet('Dados');
      d.addRow(r.columns.map((c) => c.label)).font = { bold: true };
      for (const x of r.rows) d.addRow(r.columns.map((c) => { const v = x[c.key]; return typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v; }));
      d.columns.forEach((c) => { c.width = 22; });
      return Buffer.from(await wb.xlsx.writeBuffer());
    }
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 40, info: { Title: r.title, Producer: 'THEMIS' } });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
      doc.font('Helvetica-Bold').fontSize(15).text(r.title).font('Helvetica').fontSize(9).text(`${org} — período ${br(r.period.from)} a ${br(r.period.to)} — gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`).moveDown();
      doc.fontSize(10); for (const x of r.summary) doc.text(`${x.label}: ${x.value}`);
      for (const g of r.groups) { doc.moveDown(0.6).font('Helvetica-Bold').text(g.title).font('Helvetica'); for (const x of g.rows.slice(0, 30)) doc.text(`  ${x.label}: ${x.value}${x.extra ? ` (${x.extra})` : ''}`); }
      doc.moveDown().font('Helvetica-Bold').text(`Dados (${r.rows.length} linha(s)${r.rows.length > 300 ? ', primeiras 300 — use XLSX/CSV para o restante' : ''})`).font('Helvetica').fontSize(8);
      for (const x of r.rows.slice(0, 300)) doc.text(r.columns.map((c) => `${c.label}: ${x[c.key] ?? '—'}`).join(' | '));
      doc.moveDown().fontSize(8).font('Helvetica-Oblique'); for (const n of r.notes) doc.text(n);
      doc.end();
    });
  }

  /** Gera o arquivo, guarda por 24 h e registra quem exportou o quê. Exige permissão de exportar. */
  async export(a: OrgContext, key: ReportKey, p: ReportParams, format: 'csv' | 'xlsx' | 'pdf') {
    if (!can(a.permissions, 'relatorios', 'export')) throw new ForbiddenException('Sem permissão para exportar relatórios');
    const r = await this.run(a, key, p);
    const org = await this.db.tenant(a, (tx) => tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } }));
    const buf = await this.render(r, format, org.name);
    const f = await putFile(a.orgId, buf);
    return this.db.tenant(a, async (tx) => {
      const x = await tx.exportFile.create({ data: { organizationId: a.orgId, kind: 'relatorio', report: key, params: p, format, status: 'pronto', storageKey: f.key, size: buf.length, sha256: f.sha256, expiresAt: new Date(Date.now() + EXPORT_HOURS * 3_600_000), createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'report.exported', entityType: 'export', entityId: x.id, changes: { report: key, format, params: p, rows: r.rows.length }, ip: a.ip });
      return { id: x.id, format, expiresAt: x.expiresAt, size: x.size, rows: r.rows.length };
    });
  }

  exports(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.exportFile.findMany({ where: { ...(a.roleKey === 'admin' ? {} : { createdById: a.userId }), kind: 'relatorio' }, orderBy: { createdAt: 'desc' }, take: 50, omit: { storageKey: true } }));
  }

  /** Download autenticado: só quem gerou (ou o administrador), dentro da validade. */
  async download(a: OrgContext, id: string) {
    const x = await this.db.tenant(a, async (tx) => {
      const x = await tx.exportFile.findFirst({ where: { id, ...(a.roleKey === 'admin' ? {} : { createdById: a.userId }) } });
      if (!x || x.status !== 'pronto' || !x.storageKey) throw new NotFoundException('Arquivo não encontrado');
      if (x.expiresAt < new Date()) throw new NotFoundException('Link expirado: gere a exportação novamente');
      await tx.exportFile.update({ where: { id }, data: { downloads: { increment: 1 } } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'export.downloaded', entityType: 'export', entityId: id, changes: { kind: x.kind, report: x.report }, ip: a.ip });
      return x;
    });
    const mime = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf', zip: 'application/zip' }[x.format] ?? 'application/octet-stream';
    return { filename: `themis-${x.report ?? x.kind}-${day(x.createdAt)}.${x.format}`, mime, data: await getFile(x.storageKey!) };
  }

  /** Limpeza: arquivos vencidos deixam de existir (registro fica). Worker diário. */
  async cleanupExports() {
    const due = await this.db.system((tx) => tx.exportFile.findMany({ where: { status: 'pronto', expiresAt: { lt: new Date() } }, select: { id: true, storageKey: true }, take: 1000 }));
    for (const x of due) {
      if (x.storageKey) await removeFile(x.storageKey).catch((e) => this.log.warn(`remover ${x.id}: ${(e as Error).message}`));
      await this.db.system((tx) => tx.exportFile.update({ where: { id: x.id }, data: { status: 'expirado', storageKey: null } }));
    }
    return due.length;
  }

  // ---------------- agendamento ----------------

  schedules(a: OrgContext) { return this.db.tenant(a, (tx) => tx.reportSchedule.findMany({ orderBy: { createdAt: 'desc' } })); }

  saveSchedule(a: OrgContext, id: string | null, b: { name: string; report: ReportKey; format: 'csv' | 'xlsx' | 'pdf'; frequency: 'semanal' | 'mensal'; recipientIds: string[]; params: Omit<ReportParams, 'from' | 'to'>; active?: boolean }) {
    if (!can(a.permissions, 'relatorios', 'export')) throw new ForbiddenException('Sem permissão para exportar relatórios');
    this.check(a, b.report);
    return this.db.tenant(a, async (tx) => {
      // destinatário precisa ter acesso ao módulo de origem: o relatório nunca vai para quem não poderia vê-lo
      for (const u of b.recipientIds) {
        const ctx = await memberContext(tx, a.orgId, u);
        if (!ctx || !can(ctx.permissions, REPORTS[b.report].module, 'view') || !can(ctx.permissions, 'relatorios', 'view')) throw new BadRequestException('Destinatário sem acesso a este relatório');
      }
      const data = { name: b.name, report: b.report, format: b.format, frequency: b.frequency, recipientIds: b.recipientIds, params: b.params, active: b.active ?? true };
      const x = id
        ? await tx.reportSchedule.update({ where: { id: (await tx.reportSchedule.findFirstOrThrow({ where: { id } })).id }, data })
        : await tx.reportSchedule.create({ data: { ...data, organizationId: a.orgId, createdById: a.userId, nextRunAt: nextRun(b.frequency) } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'report.schedule_saved', entityType: 'report_schedule', entityId: x.id, changes: data, ip: a.ip });
      return x;
    });
  }

  removeSchedule(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.reportSchedule.deleteMany({ where: { id } });
      if (!r.count) throw new NotFoundException('Agendamento não encontrado');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'report.schedule_removed', entityType: 'report_schedule', entityId: id, changes: {}, ip: a.ip });
      return { ok: true };
    });
  }

  /**
   * Worker: gera cada relatório vencido COM A VISÃO DE QUEM AGENDOU e envia aos destinatários só o link
   * autenticado (o arquivo nunca vai anexado ao e-mail). Cada destinatário recebe a própria cópia.
   */
  async runDue(now = new Date()) {
    const due = await this.db.system((tx) => tx.reportSchedule.findMany({ where: { active: true, nextRunAt: { lte: now } }, take: 50 }));
    let sent = 0;
    for (const s of due) {
      try {
        const period = periodFor(s.frequency, now);
        const recipients = await this.db.system((tx) => tx.membership.findMany({ where: { organizationId: s.organizationId, userId: { in: s.recipientIds }, status: 'ACTIVE' }, select: { userId: true, user: { select: { email: true } } } }));
        for (const r of recipients) {
          const ctx = await this.db.system((tx) => memberContext(tx, s.organizationId, r.userId));
          if (!ctx || !can(ctx.permissions, 'relatorios', 'view')) continue;
          // gera com as permissões do destinatário, para ele nunca ver mais do que já veria na tela
          const out = await this.export({ ...ctx, permissions: { ...ctx.permissions, relatorios: [...new Set([...(ctx.permissions.relatorios ?? []), 'export'])] } as OrgContext['permissions'] }, s.report as ReportKey, { ...(s.params as object), ...period }, s.format as 'csv');
          await this.mail.send(r.user.email, `THEMIS: ${REPORTS[s.report as ReportKey]?.title ?? s.report} (${br(period.from)} a ${br(period.to)})`,
            `O relatório agendado "${s.name}" está pronto.\n\nBaixe em (requer login; válido por ${EXPORT_HOURS} h):\n${(process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/relatorios/exportacoes/${out.id}\n`);
          sent++;
        }
        await this.db.system((tx) => tx.reportSchedule.update({ where: { id: s.id }, data: { lastRunAt: now, lastError: null, nextRunAt: nextRun(s.frequency, now) } }));
      } catch (e) {
        this.log.warn(`agendamento ${s.id}: ${(e as Error).message}`);
        await this.db.system((tx) => tx.reportSchedule.update({ where: { id: s.id }, data: { lastError: (e as Error).message.slice(0, 300), nextRunAt: nextRun(s.frequency, now) } }));
      }
    }
    return sent;
  }
}

function nextRun(f: string, from = new Date()) {
  const d = new Date(from);
  if (f === 'semanal') { d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); } else { d.setUTCMonth(d.getUTCMonth() + 1, 1); }
  d.setUTCHours(10, 0, 0, 0); // 07:00 em Brasília
  return d;
}

/** Semanal: os 7 dias anteriores. Mensal: o mês anterior completo. */
function periodFor(f: string, now: Date) {
  if (f === 'semanal') { const to = new Date(now.getTime() - 86_400_000); const from = new Date(to.getTime() - 6 * 86_400_000); return { from: day(from)!, to: day(to)! }; }
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)), last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  return { from: day(first)!, to: day(last)! };
}
