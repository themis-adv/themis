import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks, linkedScope } from '../common/scope';
import { addMonths, categoryId, DEFAULT_CATEGORIES, ensureDefaults, fromCents, monthStart, splitCents, toCents } from './defaults';
import { parseStatement } from './statement';

export const NATURES = ['operacional', 'honorario', 'custa', 'adiantamento_cliente', 'reembolso'] as const;
export const EXPENSE_CLASSES = ['custo_proprio', 'reembolsavel', 'adiantado_cliente'] as const;
export const METHODS = ['pix', 'boleto', 'cartao', 'transferencia', 'dinheiro', 'outro'] as const;

export interface EntryInput {
  type: 'receita' | 'despesa'; nature?: (typeof NATURES)[number]; expenseClass?: (typeof EXPENSE_CLASSES)[number] | null; description: string;
  contactId?: string | null; caseId?: string | null; processId?: string | null; categoryId: string; accountId?: string | null; costCenterId?: string | null;
  competence: string; dueDate: string; amount: string; installments?: number;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

/**
 * Financeiro (15). Valores em DECIMAL(14,2) e aritmética em centavos inteiros.
 * Previsto (lançamento), realizado (movimentos de pagamento menos estornos) e conciliado
 * (movimento casado com extrato) são grandezas separadas. Movimentos nunca são editados.
 */
@Injectable()
export class FinanceService {
  constructor(private db: DbService, private audit: AuditService) {}

  // ---------------- cadastros (15.01) ----------------

  setup(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      await ensureDefaults(tx, a.orgId, a.userId);
      const [accounts, categories, centers, teams] = await Promise.all([
        tx.finAccount.findMany({ orderBy: { name: 'asc' } }),
        tx.finCategory.findMany({ orderBy: [{ type: 'asc' }, { name: 'asc' }, { version: 'desc' }] }),
        tx.costCenter.findMany({ orderBy: { name: 'asc' } }),
        tx.team.findMany({ select: { id: true, name: true } }),
      ]);
      const used = await tx.finEntry.groupBy({ by: ['categoryId'], _count: true });
      const n = new Map(used.map((u) => [u.categoryId, u._count]));
      return { accounts, categories: categories.map((c) => ({ ...c, entries: n.get(c.id) ?? 0 })), centers, teams };
    });
  }

  createAccount(a: OrgContext, b: { name: string; kind: string; bank?: string | null; agency?: string | null; number?: string | null; openingBalance?: string }) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.finAccount.create({ data: { organizationId: a.orgId, name: b.name, kind: b.kind, bank: b.bank ?? null, agency: b.agency ?? null, number: b.number ?? null, openingBalance: b.openingBalance ?? '0' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.account.create', entityType: 'fin_account', entityId: r.id, changes: b, ip: a.ip });
      return r;
    });
  }

  updateAccount(a: OrgContext, id: string, b: { name?: string; bank?: string | null; agency?: string | null; number?: string | null; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      if (!(await tx.finAccount.findFirst({ where: { id } }))) throw new NotFoundException('Conta não encontrada');
      const r = await tx.finAccount.update({ where: { id }, data: b });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.account.update', entityType: 'fin_account', entityId: id, changes: b, ip: a.ip });
      return r;
    });
  }

  createCategory(a: OrgContext, b: { name: string; type: 'receita' | 'despesa'; parentKey?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      await ensureDefaults(tx, a.orgId, a.userId);
      if (b.parentKey) {
        const p = await tx.finCategory.findFirst({ where: { key: b.parentKey, active: true } });
        if (!p || p.type !== b.type) throw new BadRequestException('Categoria-mãe inexistente ou de outro tipo');
      }
      const r = await tx.finCategory.create({ data: { organizationId: a.orgId, key: randomUUID(), name: b.name, type: b.type, parentKey: b.parentKey ?? null, version: 1, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.category.create', entityType: 'fin_category', entityId: r.id, changes: b, ip: a.ip });
      return r;
    });
  }

  /** Renomear/mover gera nova versão; lançamentos antigos continuam apontando para a versão que usaram. */
  reviseCategory(a: OrgContext, id: string, b: { name: string; parentKey?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.finCategory.findFirst({ where: { id, active: true } });
      if (!c) throw new NotFoundException('Categoria não encontrada (ou não é a versão atual)');
      await tx.finCategory.update({ where: { id }, data: { active: false } });
      const r = await tx.finCategory.create({ data: { organizationId: a.orgId, key: c.key, name: b.name, type: c.type, parentKey: b.parentKey === undefined ? c.parentKey : b.parentKey, version: c.version + 1, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.category.version', entityType: 'fin_category', entityId: r.id, changes: { from: c.name, to: b.name, version: r.version }, ip: a.ip });
      return r;
    });
  }

  /** Só apaga categoria sem lançamentos em nenhuma versão; com lançamentos, só desativa. */
  deleteCategory(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.finCategory.findFirst({ where: { id } });
      if (!c) throw new NotFoundException('Categoria não encontrada');
      const versions = await tx.finCategory.findMany({ where: { key: c.key }, select: { id: true } });
      const used = await tx.finEntry.count({ where: { categoryId: { in: versions.map((v) => v.id) } } });
      if (used) throw new ConflictException(`Categoria com ${used} lançamento(s) não pode ser apagada. Desative-a para novos lançamentos.`);
      if (await tx.finCategory.count({ where: { parentKey: c.key, active: true } })) throw new ConflictException('A categoria tem subcategorias');
      await tx.finCategory.deleteMany({ where: { key: c.key } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.category.delete', entityType: 'fin_category', entityId: id, changes: { name: c.name }, ip: a.ip });
      return { ok: true };
    });
  }

  deactivateCategory(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.finCategory.findFirst({ where: { id } });
      if (!c) throw new NotFoundException('Categoria não encontrada');
      await tx.finCategory.updateMany({ where: { key: c.key }, data: { active: false } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.category.deactivate', entityType: 'fin_category', entityId: id, ip: a.ip });
      return { ok: true };
    });
  }

  createCenter(a: OrgContext, b: { name: string; teamId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      if (b.teamId && !(await tx.team.findFirst({ where: { id: b.teamId } }))) throw new NotFoundException('Equipe não encontrada');
      return tx.costCenter.create({ data: { organizationId: a.orgId, name: b.name, teamId: b.teamId ?? null } });
    });
  }

  updateCenter(a: OrgContext, id: string, b: { name?: string; teamId?: string | null; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      if (!(await tx.costCenter.findFirst({ where: { id } }))) throw new NotFoundException('Centro de custo não encontrado');
      return tx.costCenter.update({ where: { id }, data: b });
    });
  }

  // ---------------- lançamentos (15.02 / 15.05 / 15.06) ----------------

  private async scope(tx: Tx, a: OrgContext) {
    return (await linkedScope(tx, a)) as Prisma.FinEntryWhereInput;
  }

  async getEntry(tx: Tx, a: OrgContext, id: string) {
    const e = await tx.finEntry.findFirst({ where: { AND: [{ id }, await this.scope(tx, a)] } });
    if (!e) throw new NotFoundException('Lançamento não encontrado');
    return e;
  }

  /** Valor realizado = pagamentos − estornos (em centavos). */
  async paidCents(tx: Tx, entryId: string) {
    const g = await tx.finMovement.groupBy({ by: ['kind'], where: { entryId }, _sum: { amount: true } });
    const s = (k: string) => toCents(g.find((x) => x.kind === k)?._sum.amount?.toFixed(2) ?? '0');
    return s('pagamento') - s('estorno');
  }

  /** Recalcula a situação a partir dos movimentos (nunca a partir de um campo editável). */
  async recompute(tx: Tx, entryId: string) {
    const e = await tx.finEntry.findUniqueOrThrow({ where: { id: entryId } });
    if (e.status === 'cancelado') return e.status;
    const paid = await this.paidCents(tx, entryId);
    const amount = toCents(e.amount.toFixed(2));
    const status = paid >= amount ? 'realizado' : paid > 0 ? 'parcial' : 'previsto';
    if (status !== e.status) await tx.finEntry.update({ where: { id: entryId }, data: { status } });
    // Reembolso recebido marca a despesa de origem como reembolsada (15.05).
    if (e.nature === 'reembolso' && e.originKey?.startsWith('reimburse:')) {
      const src = e.originKey.split(':')[1];
      await tx.finEntry.updateMany({ where: { id: src }, data: { reimburseStatus: status === 'realizado' ? 'reembolsado' : 'faturado' } });
    }
    if (e.invoiceId) await tx.invoice.updateMany({ where: { id: e.invoiceId, status: { in: ['emitida', 'paga'] } }, data: { status: status === 'realizado' ? 'paga' : 'emitida' } });
    return status;
  }

  async entries(a: OrgContext, q: { type?: string; status?: string; overdue?: boolean; contactId?: string; caseId?: string; processId?: string; contractId?: string; categoryKey?: string; nature?: string; accountId?: string; costCenterId?: string; from?: string; to?: string; competence?: string; reimbursable?: boolean; q?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const and: Prisma.FinEntryWhereInput[] = [await this.scope(tx, a)];
      for (const k of ['type', 'contactId', 'caseId', 'processId', 'contractId', 'nature', 'accountId', 'costCenterId'] as const) if (q[k]) and.push({ [k]: q[k] });
      if (q.status === 'aberto') and.push({ status: { in: ['previsto', 'parcial'] } });
      else if (q.status) and.push({ status: q.status });
      if (q.overdue) and.push({ status: { in: ['previsto', 'parcial'] }, dueDate: { lt: new Date(today()) } });
      if (q.from) and.push({ dueDate: { gte: new Date(q.from) } });
      if (q.to) and.push({ dueDate: { lte: new Date(q.to) } });
      if (q.competence) and.push({ competence: new Date(`${q.competence}-01`) });
      if (q.reimbursable) and.push({ expenseClass: { in: ['reembolsavel', 'adiantado_cliente'] }, reimburseStatus: 'pendente', status: { not: 'cancelado' } });
      if (q.categoryKey) {
        const ids = (await tx.finCategory.findMany({ where: { key: q.categoryKey }, select: { id: true } })).map((c) => c.id);
        and.push({ categoryId: { in: ids } });
      }
      if (q.q) and.push({ description: { contains: q.q, mode: 'insensitive' } });
      const where = { AND: and };
      const [rows, total, sum] = await Promise.all([
        tx.finEntry.findMany({ where, orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { movements: { select: { kind: true, amount: true } } } }),
        tx.finEntry.count({ where }),
        tx.finEntry.aggregate({ where: { AND: [...and, { status: { not: 'cancelado' } }] }, _sum: { amount: true } }),
      ]);
      const [cats, contacts, charges] = await Promise.all([
        tx.finCategory.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.categoryId))] } }, select: { id: true, name: true, version: true } }),
        tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
        tx.charge.findMany({ where: { entryId: { in: rows.map((r) => r.id) }, status: { in: ['criando', 'pendente', 'vencida'] } }, select: { entryId: true, id: true, status: true, method: true } }),
      ]);
      const td = today();
      return {
        rows: rows.map(({ movements, ...e }) => {
          const paid = movements.reduce((s, m) => s + (m.kind === 'pagamento' ? 1 : m.kind === 'estorno' ? -1 : 0) * toCents(m.amount.toFixed(2)), 0);
          return {
            ...e, paid: fromCents(paid), remaining: fromCents(Math.max(0, toCents(e.amount.toFixed(2)) - paid)), overdue: ['previsto', 'parcial'].includes(e.status) && iso(e.dueDate) < td,
            category: cats.find((c) => c.id === e.categoryId), contactName: contacts.find((c) => c.id === e.contactId)?.name ?? null, charge: charges.find((c) => c.entryId === e.id) ?? null,
          };
        }),
        total, page: q.page, pageSize: q.pageSize, sum: sum._sum.amount?.toFixed(2) ?? '0.00',
      };
    });
  }

  entryDetail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const e = await this.getEntry(tx, a, id);
      const [movements, category, account, center, contact, charges, sends, attachments, group] = await Promise.all([
        tx.finMovement.findMany({ where: { entryId: id }, orderBy: { createdAt: 'asc' } }),
        tx.finCategory.findFirst({ where: { id: e.categoryId } }),
        e.accountId ? tx.finAccount.findFirst({ where: { id: e.accountId } }) : null,
        e.costCenterId ? tx.costCenter.findFirst({ where: { id: e.costCenterId } }) : null,
        e.contactId ? tx.contact.findFirst({ where: { id: e.contactId }, select: { id: true, name: true, email: true, document: true, billingOptOut: true } }) : null,
        tx.charge.findMany({ where: { entryId: id }, orderBy: { createdAt: 'desc' } }),
        tx.dunningSend.findMany({ where: { entryId: id }, orderBy: { sentAt: 'desc' } }),
        tx.attachment.findMany({ where: { entityType: 'fin_entry', entityId: id }, orderBy: { createdAt: 'desc' } }),
        e.groupId ? tx.finEntry.findMany({ where: { groupId: e.groupId }, orderBy: { installment: 'asc' }, select: { id: true, installment: true, installments: true, dueDate: true, amount: true, status: true } }) : [],
      ]);
      const paid = await this.paidCents(tx, id);
      return { ...e, movements, category, account, center, contact, charges, sends, attachments, group, paid: fromCents(paid), remaining: fromCents(Math.max(0, toCents(e.amount.toFixed(2)) - paid)), canSettle: can(a.permissions, 'financeiro', 'approve') };
    });
  }

  private async assertEntryRefs(tx: Tx, a: OrgContext, b: Partial<EntryInput>) {
    await assertLinks(tx, a, { processId: b.processId, caseId: b.caseId });
    if (b.contactId && !(await tx.contact.findFirst({ where: { id: b.contactId } }))) throw new NotFoundException('Contato não encontrado');
    if (b.accountId && !(await tx.finAccount.findFirst({ where: { id: b.accountId, active: true } }))) throw new NotFoundException('Conta não encontrada ou inativa');
    if (b.costCenterId && !(await tx.costCenter.findFirst({ where: { id: b.costCenterId, active: true } }))) throw new NotFoundException('Centro de custo não encontrado');
    if (b.categoryId) {
      const c = await tx.finCategory.findFirst({ where: { id: b.categoryId } });
      if (!c || !c.active) throw new BadRequestException('Categoria inexistente ou desativada (use a versão atual)');
      if (b.type && c.type !== b.type) throw new BadRequestException(`A categoria "${c.name}" é de ${c.type}`);
    }
    if (b.nature === 'adiantamento_cliente' && b.type !== 'receita') throw new BadRequestException('Adiantamento de cliente é uma entrada');
    if (b.expenseClass && (b.type !== 'despesa' || b.nature !== 'custa')) throw new BadRequestException('Classificação de reembolso só se aplica a custas (despesa)');
    if (b.expenseClass && b.expenseClass !== 'custo_proprio' && !b.contactId) throw new BadRequestException('Custas reembolsáveis ou adiantadas precisam do cliente');
  }

  createEntry(a: OrgContext, b: EntryInput) {
    return this.db.tenant(a, async (tx) => {
      const nature = b.nature ?? 'operacional';
      await this.assertEntryRefs(tx, a, { ...b, nature });
      const n = b.installments ?? 1;
      const groupId = n > 1 ? randomUUID() : null;
      const parts = splitCents(toCents(b.amount), n);
      const out = [];
      for (let i = 0; i < n; i++) {
        const due = addMonths(b.dueDate, i);
        out.push(await tx.finEntry.create({ data: {
          organizationId: a.orgId, type: b.type, nature, expenseClass: b.expenseClass ?? null, reimburseStatus: b.expenseClass && b.expenseClass !== 'custo_proprio' ? 'pendente' : null,
          description: n > 1 ? `${b.description} (${i + 1}/${n})` : b.description, contactId: b.contactId ?? null, caseId: b.caseId ?? null, processId: b.processId ?? null,
          categoryId: b.categoryId, accountId: b.accountId ?? null, costCenterId: b.costCenterId ?? null,
          competence: new Date(n > 1 ? monthStart(due) : `${b.competence}-01`), dueDate: new Date(due), amount: fromCents(parts[i]),
          installment: n > 1 ? i + 1 : null, installments: n > 1 ? n : null, groupId, createdById: a.userId,
        } }));
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.entry.create', entityType: 'fin_entry', entityId: out[0].id, changes: { type: b.type, amount: b.amount, installments: n }, ip: a.ip });
      return n > 1 ? { groupId, entries: out } : out[0];
    });
  }

  updateEntry(a: OrgContext, id: string, b: Partial<EntryInput>) {
    return this.db.tenant(a, async (tx) => {
      const e = await this.getEntry(tx, a, id);
      if (e.status === 'cancelado') throw new ConflictException('Lançamento cancelado');
      const hasMov = await tx.finMovement.count({ where: { entryId: id } });
      if (hasMov && (b.amount !== undefined || b.type !== undefined)) throw new ConflictException('Lançamento com pagamentos não muda de valor ou tipo. Estorne ou cancele e lance de novo.');
      if (await tx.charge.count({ where: { entryId: id, status: { in: ['criando', 'pendente', 'vencida'] } } }) && (b.amount !== undefined || b.dueDate !== undefined)) throw new ConflictException('Há cobrança ativa no provedor: cancele-a antes de alterar valor ou vencimento');
      await this.assertEntryRefs(tx, a, { ...b, type: b.type ?? (e.type as EntryInput['type']), nature: b.nature ?? (e.nature as EntryInput['nature']) });
      const r = await tx.finEntry.update({ where: { id }, data: {
        description: b.description, contactId: b.contactId, caseId: b.caseId, processId: b.processId, categoryId: b.categoryId, accountId: b.accountId, costCenterId: b.costCenterId,
        competence: b.competence ? new Date(`${b.competence}-01`) : undefined, dueDate: b.dueDate ? new Date(b.dueDate) : undefined, amount: b.amount,
      } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.entry.update', entityType: 'fin_entry', entityId: id, changes: { before: { amount: e.amount, dueDate: e.dueDate, categoryId: e.categoryId }, after: b }, ip: a.ip });
      if (b.amount !== undefined) await this.recompute(tx, id);
      return r;
    });
  }

  /** Cancelamento ≠ estorno: só sem valor realizado e sem cobrança ativa. */
  cancelEntry(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const e = await this.getEntry(tx, a, id);
      if (e.status === 'cancelado') return e;
      if ((await this.paidCents(tx, id)) > 0) throw new ConflictException('Há valor pago: estorne os pagamentos antes de cancelar');
      if (await tx.charge.count({ where: { entryId: id, status: { in: ['criando', 'pendente', 'vencida'] } } })) throw new ConflictException('Cancele antes a cobrança no provedor');
      const r = await tx.finEntry.update({ where: { id }, data: { status: 'cancelado', canceledAt: new Date(), cancelReason: reason } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.entry.cancel', entityType: 'fin_entry', entityId: id, changes: { reason }, ip: a.ip });
      return r;
    });
  }

  /** Baixa manual autorizada (15.06). Excedente vira crédito do cliente, não pagamento a maior. */
  settle(a: OrgContext, id: string, b: { amount: string; occurredAt: string; accountId?: string | null; method: string; note?: string | null }) {
    if (!can(a.permissions, 'financeiro', 'approve')) throw new ForbiddenException('Baixa manual exige permissão de aprovação no financeiro');
    return this.db.tenant(a, async (tx) => {
      const e = await this.getEntry(tx, a, id);
      if (e.status === 'cancelado') throw new ConflictException('Lançamento cancelado');
      // Evita cobrança em dobro: com cobrança ativa, quem dá baixa é o provedor (ou cancela-se a cobrança antes).
      if (await tx.charge.count({ where: { entryId: id, status: { in: ['criando', 'pendente', 'vencida'] } } })) throw new ConflictException('Há cobrança ativa no provedor para este lançamento: a baixa vem pelo provedor. Para receber por fora, cancele a cobrança antes.');
      if (b.occurredAt > today()) throw new BadRequestException('Data de pagamento no futuro');
      if (b.accountId && !(await tx.finAccount.findFirst({ where: { id: b.accountId } }))) throw new NotFoundException('Conta não encontrada');
      const remaining = toCents(e.amount.toFixed(2)) - (await this.paidCents(tx, id));
      const value = toCents(b.amount);
      if (value <= 0) throw new BadRequestException('Valor inválido');
      if (remaining <= 0) throw new ConflictException('Lançamento já quitado');
      const pay = Math.min(value, remaining);
      const base = { organizationId: a.orgId, occurredAt: new Date(b.occurredAt), accountId: b.accountId ?? e.accountId, method: b.method, source: 'manual', contactId: e.contactId, note: b.note ?? null, createdById: a.userId };
      const m = await tx.finMovement.create({ data: { ...base, entryId: id, kind: 'pagamento', amount: fromCents(pay) } });
      let credit = null;
      if (value > remaining) {
        if (e.type !== 'receita' || !e.contactId) throw new BadRequestException('Valor acima do saldo devedor');
        credit = await tx.finMovement.create({ data: { ...base, entryId: null, kind: 'credito', amount: fromCents(value - remaining), note: `Excedente do pagamento de "${e.description}"` } });
      }
      const status = await this.recompute(tx, id);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.entry.settle', entityType: 'fin_entry', entityId: id, changes: { amount: fromCents(pay), credit: credit ? credit.amount : null, method: b.method, occurredAt: b.occurredAt }, ip: a.ip });
      return { movement: m, credit, status };
    });
  }

  /** Estorno de pagamento manual: novo movimento, o original fica. Pagamentos do provedor se estornam no provedor. */
  reverse(a: OrgContext, movementId: string, b: { reason: string; occurredAt?: string }) {
    if (!can(a.permissions, 'financeiro', 'approve')) throw new ForbiddenException('Estorno exige permissão de aprovação no financeiro');
    return this.db.tenant(a, async (tx) => {
      const m = await tx.finMovement.findFirst({ where: { id: movementId } });
      if (!m || m.kind !== 'pagamento' || !m.entryId) throw new NotFoundException('Pagamento não encontrado');
      await this.getEntry(tx, a, m.entryId);
      if (m.source !== 'manual') throw new ConflictException('Pagamento recebido pelo provedor: solicite o estorno pela cobrança (o provedor confirma).');
      if (await tx.finMovement.findFirst({ where: { reversesId: m.id } })) throw new ConflictException('Pagamento já estornado');
      const r = await tx.finMovement.create({ data: { organizationId: a.orgId, entryId: m.entryId, kind: 'estorno', amount: m.amount, occurredAt: new Date(b.occurredAt ?? today()), accountId: m.accountId, method: m.method, source: 'manual', contactId: m.contactId, reversesId: m.id, note: b.reason, createdById: a.userId } });
      const status = await this.recompute(tx, m.entryId);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.movement.reverse', entityType: 'fin_entry', entityId: m.entryId, changes: { movementId, amount: m.amount, reason: b.reason }, ip: a.ip });
      return { movement: r, status };
    });
  }

  /** Custas reembolsáveis/adiantadas viram conta a receber do cliente (sem virar receita operacional). */
  reimburse(a: OrgContext, b: { entryIds: string[]; dueDate: string }) {
    return this.db.tenant(a, async (tx) => {
      const created = [];
      const cat = await categoryId(tx, a.orgId, a.userId, 'reembolso_despesas');
      for (const id of b.entryIds) {
        const e = await this.getEntry(tx, a, id);
        if (e.nature !== 'custa' || e.expenseClass !== 'reembolsavel' || e.reimburseStatus !== 'pendente') throw new ConflictException(`"${e.description}" não é custa reembolsável pendente`);
        const r = await tx.finEntry.createMany({ skipDuplicates: true, data: [{
          organizationId: a.orgId, type: 'receita', nature: 'reembolso', description: `Reembolso: ${e.description}`, contactId: e.contactId, caseId: e.caseId, processId: e.processId,
          categoryId: cat, accountId: e.accountId, competence: e.competence, dueDate: new Date(b.dueDate), amount: e.amount, origin: 'reembolso', originKey: `reimburse:${e.id}`, createdById: a.userId,
        }] });
        if (r.count) {
          await tx.finEntry.update({ where: { id }, data: { reimburseStatus: 'faturado' } });
          created.push(id);
        }
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.reimburse', entityType: 'fin_entry', changes: { entryIds: created }, ip: a.ip });
      return { created: created.length };
    });
  }

  movements(a: OrgContext, q: { accountId?: string; from?: string; to?: string; reconciled?: boolean; kind?: string }) {
    return this.db.tenant(a, async (tx) => {
      const scopeIds = (await tx.finEntry.findMany({ where: await this.scope(tx, a), select: { id: true } })).map((e) => e.id);
      const where: Prisma.FinMovementWhereInput = {
        OR: [{ entryId: null }, { entryId: { in: scopeIds } }],
        ...(q.accountId ? { accountId: q.accountId } : {}), ...(q.kind ? { kind: q.kind } : {}),
        ...(q.reconciled !== undefined ? { reconciledAt: q.reconciled ? { not: null } : null } : {}),
        ...(q.from || q.to ? { occurredAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
      };
      const rows = await tx.finMovement.findMany({ where, orderBy: { occurredAt: 'desc' }, take: 500, include: { entry: { select: { id: true, description: true, type: true } } } });
      return { rows };
    });
  }

  // ---------------- honorários (15.03) ----------------

  fees(a: OrgContext, q: { contactId?: string; caseId?: string; successStatus?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.feeAgreement.findMany({ where: { AND: [(await linkedScope(tx, a)) as Prisma.FeeAgreementWhereInput, { ...(q.contactId ? { contactId: q.contactId } : {}), ...(q.caseId ? { caseId: q.caseId } : {}), ...(q.successStatus ? { successStatus: q.successStatus } : {}) }] }, orderBy: { createdAt: 'desc' } });
      const contacts = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, name: true } });
      return rows.map((r) => ({ ...r, contactName: contacts.find((c) => c.id === r.contactId)?.name ?? null }));
    });
  }

  createFee(a: OrgContext, b: { contactId: string; caseId?: string | null; processId?: string | null; modality: string; description: string; totalAmount?: string | null; installments?: number | null; firstDueDate?: string | null; successPercent?: string | null; successTrigger?: string | null; hourlyRate?: string | null; financialResponsible?: string | null; generate?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      await assertLinks(tx, a, { caseId: b.caseId, processId: b.processId });
      if (!(await tx.contact.findFirst({ where: { id: b.contactId } }))) throw new NotFoundException('Contato não encontrado');
      if (b.modality === 'exito' && (!b.successPercent || !b.successTrigger)) throw new BadRequestException('Êxito: informe percentual e evento');
      if ((b.modality === 'fixo' || b.modality === 'parcelado') && !b.totalAmount) throw new BadRequestException('Informe o valor');
      if (b.modality === 'hora' && !b.hourlyRate) throw new BadRequestException('Informe o valor da hora');
      const fee = await tx.feeAgreement.create({ data: {
        organizationId: a.orgId, contactId: b.contactId, caseId: b.caseId ?? null, processId: b.processId ?? null, modality: b.modality, description: b.description,
        totalAmount: b.totalAmount ?? null, installments: b.installments ?? null, firstDueDate: b.firstDueDate ? new Date(b.firstDueDate) : null,
        successPercent: b.successPercent ?? null, successTrigger: b.successTrigger ?? null, successStatus: b.modality === 'exito' ? 'aguardando' : null, hourlyRate: b.hourlyRate ?? null,
        financialResponsible: b.financialResponsible ?? null, createdById: a.userId,
      } });
      let created = 0;
      if (b.generate && b.totalAmount && (b.modality === 'fixo' || b.modality === 'parcelado')) {
        const n = b.modality === 'fixo' ? 1 : b.installments ?? 1;
        const first = b.firstDueDate ?? today();
        const cat = await categoryId(tx, a.orgId, a.userId, 'honorarios');
        const parts = splitCents(toCents(b.totalAmount), n);
        for (let i = 0; i < n; i++) {
          const due = addMonths(first, i);
          const r = await tx.finEntry.createMany({ skipDuplicates: true, data: [{ organizationId: a.orgId, type: 'receita', nature: 'honorario', description: `${b.description} (${i + 1}/${n})`, contactId: b.contactId, caseId: b.caseId ?? null, processId: b.processId ?? null, feeAgreementId: fee.id, categoryId: cat, competence: new Date(monthStart(due)), dueDate: new Date(due), amount: fromCents(parts[i]), installment: i + 1, installments: n, groupId: fee.id, origin: 'honorarios', originKey: `fee:${fee.id}:parcela:${i + 1}`, createdById: a.userId }] });
          created += r.count;
        }
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.fee.create', entityType: 'fee', entityId: fee.id, changes: { modality: b.modality, created }, ip: a.ip });
      return { ...fee, created };
    });
  }

  /** Êxito só vira conta a receber com confirmação humana do evento (15.03). Reprocessar não duplica. */
  confirmSuccess(a: OrgContext, id: string, b: { baseAmount: string; evidence: string; dueDate: string; documentId?: string | null }) {
    if (!can(a.permissions, 'financeiro', 'approve')) throw new ForbiddenException('Confirmar êxito exige permissão de aprovação no financeiro');
    return this.db.tenant(a, async (tx) => {
      const f = await tx.feeAgreement.findFirst({ where: { AND: [{ id }, (await linkedScope(tx, a)) as Prisma.FeeAgreementWhereInput] } });
      if (!f) throw new NotFoundException('Acordo de honorários não encontrado');
      if (!f.successPercent) throw new ConflictException('Acordo sem cláusula de êxito');
      if (f.successStatus !== 'aguardando') throw new ConflictException('Êxito já confirmado');
      const amount = fromCents(Math.round((toCents(b.baseAmount) * Number(f.successPercent)) / 100));
      if (toCents(amount) <= 0) throw new BadRequestException('Valor-base inválido');
      const cat = await categoryId(tx, a.orgId, a.userId, 'honorarios_exito');
      await tx.finEntry.createMany({ skipDuplicates: true, data: [{ organizationId: a.orgId, type: 'receita', nature: 'honorario', description: `Honorários de êxito — ${f.description}`, contactId: f.contactId, caseId: f.caseId, processId: f.processId, contractId: f.contractId, feeAgreementId: f.id, categoryId: cat, competence: new Date(monthStart(b.dueDate)), dueDate: new Date(b.dueDate), amount, origin: 'exito', originKey: `fee:${f.id}:exito`, createdById: a.userId }] });
      await tx.feeAgreement.update({ where: { id }, data: { successStatus: 'faturado', successBaseAmount: b.baseAmount, successConfirmedById: a.userId, successConfirmedAt: new Date(), successEvidence: b.evidence } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.fee.success', entityType: 'fee', entityId: id, changes: { baseAmount: b.baseAmount, percent: f.successPercent, amount, evidence: b.evidence, documentId: b.documentId ?? null }, ip: a.ip });
      return { amount };
    });
  }

  // ---------------- conciliação e relatórios (15.11) ----------------

  async importStatement(a: OrgContext, accountId: string, f: { originalname: string; buffer: Buffer } | undefined) {
    if (!f?.buffer?.length) throw new BadRequestException('Arquivo ausente');
    const lines = parseStatement(f.originalname, decode(f.buffer));
    if (!lines.length) throw new BadRequestException('Nenhuma transação encontrada (aceitos: OFX ou CSV data;descrição;valor)');
    return this.db.tenant(a, async (tx) => {
      if (!(await tx.finAccount.findFirst({ where: { id: accountId } }))) throw new NotFoundException('Conta não encontrada');
      const batchId = randomUUID();
      const seen = new Map<string, number>();
      const data = lines.map((l) => {
        const base = l.fitId ? `fit:${l.fitId}` : `${l.date}|${l.amount}|${l.description}`;
        const k = seen.get(base) ?? 0;
        seen.set(base, k + 1);
        return { organizationId: a.orgId, accountId, batchId, date: new Date(l.date), amount: l.amount, description: l.description.slice(0, 300), fitId: l.fitId ?? null, dedupHash: createHash('sha256').update(`${base}#${k}`).digest('hex') };
      });
      const r = await tx.statementLine.createMany({ data, skipDuplicates: true });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.statement.import', entityType: 'fin_account', entityId: accountId, changes: { file: f.originalname, lines: lines.length, imported: r.count }, ip: a.ip });
      return { lines: lines.length, imported: r.count, duplicates: lines.length - r.count, batchId };
    });
  }

  statement(a: OrgContext, accountId: string, q: { status?: string }) {
    return this.db.tenant(a, async (tx) => {
      const lines = await tx.statementLine.findMany({ where: { accountId, ...(q.status ? { status: q.status } : {}) }, orderBy: { date: 'desc' }, take: 300 });
      const pending = lines.filter((l) => l.status === 'pendente');
      const suggestions: Record<string, unknown[]> = {};
      for (const l of pending.slice(0, 100)) {
        const cents = toCents(l.amount.toFixed(2));
        const from = new Date(l.date.getTime() - 5 * 86_400_000);
        const to = new Date(l.date.getTime() + 5 * 86_400_000);
        const movs = await tx.finMovement.findMany({ where: { reconciledAt: null, amount: fromCents(Math.abs(cents)), occurredAt: { gte: from, lte: to }, OR: [{ accountId }, { accountId: null }] }, include: { entry: { select: { type: true, description: true } } }, take: 5 });
        const fit = movs.filter((m) => {
          const inflow = (m.kind === 'pagamento' && m.entry?.type === 'receita') || (m.kind === 'estorno' && m.entry?.type === 'despesa') || m.kind === 'credito';
          return cents > 0 ? inflow : !inflow;
        });
        const open = await tx.finEntry.findMany({ where: { status: 'previsto', type: cents > 0 ? 'receita' : 'despesa', amount: fromCents(Math.abs(cents)), dueDate: { gte: new Date(l.date.getTime() - 30 * 86_400_000), lte: new Date(l.date.getTime() + 30 * 86_400_000) } }, select: { id: true, description: true, dueDate: true }, take: 5 });
        suggestions[l.id] = [...fit.map((m) => ({ kind: 'movimento', id: m.id, description: m.entry?.description ?? m.note, occurredAt: m.occurredAt })), ...open.map((e) => ({ kind: 'lancamento', id: e.id, description: e.description, dueDate: e.dueDate }))];
      }
      return { lines, suggestions };
    });
  }

  /** Concilia linha do extrato com movimento existente, ou registra o pagamento de um lançamento e concilia. Tudo auditado. */
  reconcile(a: OrgContext, lineId: string, b: { movementId?: string | null; entryId?: string | null; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const l = await tx.statementLine.findFirst({ where: { id: lineId } });
      if (!l) throw new NotFoundException('Linha não encontrada');
      if (l.status !== 'pendente') throw new ConflictException('Linha já conciliada ou ignorada');
      const cents = Math.abs(toCents(l.amount.toFixed(2)));
      let movementId = b.movementId ?? null;
      if (!movementId && b.entryId) {
        if (!can(a.permissions, 'financeiro', 'approve')) throw new ForbiddenException('Registrar pagamento exige permissão de aprovação');
        const e = await this.getEntry(tx, a, b.entryId);
        if ((l.amount.toNumber() > 0) !== (e.type === 'receita')) throw new BadRequestException('Sentido do extrato não confere com o tipo do lançamento');
        const remaining = toCents(e.amount.toFixed(2)) - (await this.paidCents(tx, e.id));
        if (cents > remaining) throw new ConflictException('Valor do extrato maior que o saldo do lançamento');
        const m = await tx.finMovement.create({ data: { organizationId: a.orgId, entryId: e.id, kind: 'pagamento', amount: fromCents(cents), occurredAt: l.date, accountId: l.accountId, method: 'transferencia', source: 'manual', contactId: e.contactId, note: `Conciliação com extrato: ${l.description}`, createdById: a.userId } });
        await this.recompute(tx, e.id);
        movementId = m.id;
      }
      if (!movementId) throw new BadRequestException('Informe o movimento ou o lançamento');
      const m = await tx.finMovement.findFirst({ where: { id: movementId } });
      if (!m) throw new NotFoundException('Movimento não encontrado');
      if (m.reconciledAt) throw new ConflictException('Movimento já conciliado');
      if (toCents(m.amount.toFixed(2)) !== cents) throw new ConflictException('Valores diferentes: ajuste antes de conciliar');
      await tx.finMovement.update({ where: { id: m.id }, data: { reconciledAt: new Date(), reconciledById: a.userId, accountId: m.accountId ?? l.accountId } });
      await tx.statementLine.update({ where: { id: lineId }, data: { status: 'conciliado', movementId: m.id, reconciledById: a.userId, reconciledAt: new Date(), note: b.note ?? null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.reconcile', entityType: 'statement_line', entityId: lineId, changes: { movementId: m.id, created: !b.movementId, note: b.note ?? null }, ip: a.ip });
      return { ok: true, movementId: m.id };
    });
  }

  ignoreLine(a: OrgContext, lineId: string, note: string) {
    return this.db.tenant(a, async (tx) => {
      const l = await tx.statementLine.findFirst({ where: { id: lineId, status: 'pendente' } });
      if (!l) throw new NotFoundException('Linha pendente não encontrada');
      await tx.statementLine.update({ where: { id: lineId }, data: { status: 'ignorado', note, reconciledById: a.userId, reconciledAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.statement.ignore', entityType: 'statement_line', entityId: lineId, changes: { note }, ip: a.ip });
      return { ok: true };
    });
  }

  undoReconcile(a: OrgContext, lineId: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const l = await tx.statementLine.findFirst({ where: { id: lineId } });
      if (!l || l.status === 'pendente') throw new NotFoundException('Linha conciliada não encontrada');
      if (l.movementId) await tx.finMovement.update({ where: { id: l.movementId }, data: { reconciledAt: null, reconciledById: null } });
      await tx.statementLine.update({ where: { id: lineId }, data: { status: 'pendente', movementId: null, reconciledById: null, reconciledAt: null, note: null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.reconcile.undo', entityType: 'statement_line', entityId: lineId, changes: { movementId: l.movementId, reason }, ip: a.ip });
      return { ok: true };
    });
  }

  /** Painel mensal: competência ≠ caixa realizado ≠ previsão; adiantamentos fora da receita operacional. */
  summary(a: OrgContext, month: string) {
    return this.db.tenant(a, async (tx) => {
      const start = new Date(`${month}-01`);
      const end = new Date(`${addMonths(`${month}-01`, 1)}`);
      const scope = await this.scope(tx, a);
      const cats = await tx.finCategory.findMany({ select: { id: true, name: true, key: true } });
      const comp = await tx.finEntry.groupBy({ by: ['type', 'nature', 'expenseClass', 'categoryId'], where: { AND: [scope, { competence: start, status: { not: 'cancelado' } }] }, _sum: { amount: true } });
      const sumC = (f: (r: (typeof comp)[number]) => boolean) => comp.filter(f).reduce((s, r) => s + toCents(r._sum.amount?.toFixed(2) ?? '0'), 0);
      const scopedIds = (await tx.finEntry.findMany({ where: scope, select: { id: true } })).map((e) => e.id);
      const movs = await tx.finMovement.findMany({ where: { occurredAt: { gte: start, lt: end }, OR: [{ entryId: { in: scopedIds } }, { entryId: null }] }, include: { entry: { select: { type: true, nature: true } } } });
      let cashIn = 0, cashOut = 0, advances = 0, reconciled = 0;
      for (const m of movs) {
        const c = toCents(m.amount.toFixed(2));
        const sign = m.kind === 'estorno' ? -1 : 1;
        const inflow = m.kind === 'credito' || m.entry?.type === 'receita';
        if (m.entry?.nature === 'adiantamento_cliente' || m.kind === 'credito') advances += sign * c;
        else if (inflow) cashIn += sign * c; else cashOut += sign * c;
        if (m.reconciledAt) reconciled++;
      }
      const open = await tx.finEntry.findMany({ where: { AND: [scope, { status: { in: ['previsto', 'parcial'] }, dueDate: { gte: start, lt: end } }] }, include: { movements: { select: { kind: true, amount: true } } } });
      const remaining = (e: (typeof open)[number]) => toCents(e.amount.toFixed(2)) - e.movements.reduce((s, m) => s + (m.kind === 'pagamento' ? 1 : m.kind === 'estorno' ? -1 : 0) * toCents(m.amount.toFixed(2)), 0);
      const overdue = await tx.finEntry.findMany({ where: { AND: [scope, { type: 'receita', status: { in: ['previsto', 'parcial'] }, dueDate: { lt: new Date(today()) } }] }, include: { movements: { select: { kind: true, amount: true } } } });
      const byCategory = Object.values(comp.reduce<Record<string, { categoryId: string; name: string; type: string; amount: number }>>((acc, r) => {
        const k = r.categoryId;
        acc[k] ??= { categoryId: k, name: cats.find((c) => c.id === k)?.name ?? '—', type: r.type, amount: 0 };
        acc[k].amount += toCents(r._sum.amount?.toFixed(2) ?? '0');
        return acc;
      }, {})).map((x) => ({ ...x, amount: fromCents(x.amount) }));
      const operating = sumC((r) => r.type === 'receita' && !['adiantamento_cliente', 'reembolso'].includes(r.nature));
      // Custas reembolsáveis ou pagas com adiantamento do cliente não são despesa do escritório.
      const officeExp = sumC((r) => r.type === 'despesa' && (!r.expenseClass || r.expenseClass === 'custo_proprio'));
      return {
        month,
        competence: { revenue: fromCents(operating), reimbursements: fromCents(sumC((r) => r.nature === 'reembolso')), advances: fromCents(sumC((r) => r.nature === 'adiantamento_cliente')), expenses: fromCents(officeExp), clientCosts: fromCents(sumC((r) => r.type === 'despesa' && !!r.expenseClass && r.expenseClass !== 'custo_proprio')), result: fromCents(operating - officeExp) },
        cash: { in: fromCents(cashIn), out: fromCents(cashOut), net: fromCents(cashIn - cashOut), clientFunds: fromCents(advances), movements: movs.length, reconciled },
        forecast: { receivable: fromCents(open.filter((e) => e.type === 'receita').reduce((s, e) => s + remaining(e), 0)), payable: fromCents(open.filter((e) => e.type === 'despesa').reduce((s, e) => s + remaining(e), 0)) },
        overdue: { count: overdue.length, amount: fromCents(overdue.reduce((s, e) => s + remaining(e as never), 0)) },
        byCategory,
        notes: ['Competência: lançamentos do mês, pelo mês de referência.', 'Caixa: pagamentos menos estornos efetivamente registrados no mês.', 'Adiantamentos e créditos de clientes ficam fora da receita operacional.'],
      };
    });
  }

  async exportCsv(a: OrgContext, q: { from: string; to: string }) {
    const rows = await this.db.tenant(a, async (tx) => tx.finEntry.findMany({ where: { AND: [await this.scope(tx, a), { dueDate: { gte: new Date(q.from), lte: new Date(q.to) } }] }, orderBy: { dueDate: 'asc' } }));
    const cats = await this.db.tenant(a, (tx) => tx.finCategory.findMany({ select: { id: true, name: true } }));
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
    const head = ['vencimento', 'competencia', 'tipo', 'natureza', 'descricao', 'categoria', 'valor', 'situacao'];
    const body = rows.map((r) => [iso(r.dueDate), iso(r.competence).slice(0, 7), r.type, r.nature, r.description, cats.find((c) => c.id === r.categoryId)?.name, r.amount.toFixed(2).replace('.', ','), r.status].map(esc).join(';'));
    return '﻿' + [head.join(';'), ...body].join('\r\n');
  }
}

function decode(b: Buffer) {
  const u = b.toString('utf8');
  return u.includes('�') ? b.toString('latin1') : u;
}

export { DEFAULT_CATEGORIES };
