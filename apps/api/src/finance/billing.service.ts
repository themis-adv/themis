import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { nextNumber } from '../cases/cases.service';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { can } from '../common/permissions';
import { dateShort, escapeHtml, fmtAddress, fmtCpfCnpj, money, toPdf } from '../documents/render';
import { AsaasBilling, AsaasPayment, chargeStatus } from '../providers/asaas';
import { ProvidersService } from '../providers/providers.service';
import { categoryId, fromCents, monthStart, toCents } from './defaults';
import { FinanceService } from './finance.service';
import { emit } from '../common/events';

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const BILLING: Record<string, AsaasBilling> = { boleto: 'BOLETO', pix: 'PIX', cartao: 'CREDIT_CARD', indefinido: 'UNDEFINED' };
const METHOD_OF: Record<string, string> = { BOLETO: 'boleto', PIX: 'pix', CREDIT_CARD: 'cartao', UNDEFINED: 'outro' };

export interface InvoiceInput {
  contactId: string; caseId?: string | null; dueDate: string; timeEntryIds?: string[]; expenseIds?: string[];
  items?: { description: string; quantity: string; unitPrice: string }[]; discount?: string; taxes?: { name: string; rate: string; withheld: boolean }[]; notes?: string | null;
}

/**
 * Cobrança (15.07–15.10). Cobrança real só via provedor (Asaas); o pagamento entra quando o provedor
 * confirma (webhook autenticado ou consulta), nunca por simulação. Uma cobrança ativa por lançamento.
 */
@Injectable()
export class BillingService {
  private readonly log = new Logger('Cobranca');
  constructor(private db: DbService, private audit: AuditService, private fin: FinanceService, private providers: ProvidersService, private mail: MailService) {}

  // ---------------- faturas / demonstrativos (15.10) ----------------

  invoices(a: OrgContext, q: { contactId?: string; status?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.invoice.findMany({ where: { ...(q.contactId ? { contactId: q.contactId } : {}), ...(q.status ? { status: q.status } : {}) }, orderBy: { number: 'desc' }, take: 200 });
      const contacts = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, name: true } });
      return rows.map((r) => ({ ...r, contactName: contacts.find((c) => c.id === r.contactId)?.name ?? null }));
    });
  }

  invoice(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id } });
      if (!inv) throw new NotFoundException('Fatura não encontrada');
      const contact = await tx.contact.findFirst({ where: { id: inv.contactId }, select: { id: true, name: true, document: true, email: true } });
      const entry = inv.entryId ? await this.fin.entryDetail(a, inv.entryId).catch(() => null) : null;
      return { ...inv, contact, entry };
    });
  }

  createInvoice(a: OrgContext, b: InvoiceInput) {
    return this.db.tenant(a, async (tx) => {
      const contact = await tx.contact.findFirst({ where: { id: b.contactId } });
      if (!contact) throw new NotFoundException('Contato não encontrado');
      const items: { kind: string; refId: string | null; description: string; quantity: string; unitPrice: string; amount: string }[] = [];
      if (b.timeEntryIds?.length) {
        const te = await tx.timeEntry.findMany({ where: { id: { in: b.timeEntryIds } } });
        if (te.length !== new Set(b.timeEntryIds).size) throw new NotFoundException('Lançamento de horas não encontrado');
        for (const t of te) {
          if (t.status !== 'aprovado' || !t.billable || t.invoiceId) throw new ConflictException('Só horas faturáveis, aprovadas e ainda não faturadas entram na fatura');
          if (!t.rate) throw new UnprocessableEntityException(`Hora sem tarifa: "${t.description}"`);
          if (t.contactId && t.contactId !== b.contactId) throw new BadRequestException('Horas de outro cliente');
          const hours = (t.minutes ?? 0) / 60;
          const cents = Math.round(hours * toCents(t.rate.toFixed(2)));
          items.push({ kind: 'horas', refId: t.id, description: `${t.startedAt.toISOString().slice(0, 10).split('-').reverse().join('/')} — ${t.description}`, quantity: hours.toFixed(2), unitPrice: t.rate.toFixed(2), amount: fromCents(cents) });
        }
      }
      if (b.expenseIds?.length) {
        for (const id of b.expenseIds) {
          const e = await this.fin.getEntry(tx, a, id);
          if (e.nature !== 'custa' || e.expenseClass !== 'reembolsavel' || e.reimburseStatus !== 'pendente' || e.contactId !== b.contactId) throw new ConflictException(`"${e.description}" não é custa reembolsável pendente deste cliente`);
          items.push({ kind: 'despesa', refId: e.id, description: `Reembolso: ${e.description}`, quantity: '1', unitPrice: e.amount.toFixed(2), amount: e.amount.toFixed(2) });
        }
      }
      for (const it of b.items ?? []) {
        const cents = Math.round(Number(it.quantity) * toCents(it.unitPrice));
        items.push({ kind: 'servico', refId: null, description: it.description, quantity: it.quantity, unitPrice: it.unitPrice, amount: fromCents(cents) });
      }
      if (!items.length) throw new BadRequestException('A fatura precisa de ao menos um item');
      const subtotal = items.reduce((s, i) => s + toCents(i.amount), 0);
      const discount = toCents(b.discount ?? '0');
      if (discount < 0 || discount > subtotal) throw new BadRequestException('Desconto inválido');
      const base = subtotal - discount;
      // Tributos parametrizáveis: retidos reduzem o valor a receber; os demais são só informativos.
      const taxes = (b.taxes ?? []).map((t) => ({ ...t, amount: fromCents(Math.round((base * Number(t.rate)) / 100)) }));
      const withheld = taxes.filter((t) => t.withheld).reduce((s, t) => s + toCents(t.amount), 0);
      const total = base - withheld;
      if (total <= 0) throw new BadRequestException('Total da fatura deve ser positivo');
      const org = await tx.organization.findFirst({ where: { id: a.orgId }, select: { name: true, legalName: true, cnpj: true, address: true, documentFooter: true } });
      const inv = await tx.invoice.create({ data: {
        organizationId: a.orgId, number: await nextNumber(tx, a.orgId, 'invoice'), contactId: b.contactId, caseId: b.caseId ?? null, issueDate: new Date(today()), dueDate: new Date(b.dueDate),
        items: items as unknown as Prisma.InputJsonValue, subtotal: fromCents(subtotal), discount: fromCents(discount), taxes: taxes as unknown as Prisma.InputJsonValue, total: fromCents(total),
        notes: b.notes ?? null, orgSnapshot: org as unknown as Prisma.InputJsonValue, createdById: a.userId,
      } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.invoice.create', entityType: 'invoice', entityId: inv.id, changes: { number: inv.number, total: inv.total }, ip: a.ip });
      return inv;
    });
  }

  /** Emissão: cria a conta a receber e trava os itens (horas faturadas, despesas reembolsadas). */
  issueInvoice(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id } });
      if (!inv) throw new NotFoundException('Fatura não encontrada');
      if (inv.status !== 'rascunho') throw new ConflictException('Fatura já emitida ou cancelada');
      const items = inv.items as unknown as { kind: string; refId: string | null }[];
      const timeIds = items.filter((i) => i.kind === 'horas').map((i) => i.refId!);
      const expIds = items.filter((i) => i.kind === 'despesa').map((i) => i.refId!);
      const t = await tx.timeEntry.updateMany({ where: { id: { in: timeIds }, status: 'aprovado', invoiceId: null }, data: { status: 'faturado', invoiceId: id } });
      if (t.count !== timeIds.length) throw new ConflictException('Algumas horas já foram faturadas ou mudaram de situação; refaça a fatura');
      const e = await tx.finEntry.updateMany({ where: { id: { in: expIds }, reimburseStatus: 'pendente' }, data: { reimburseStatus: 'faturado' } });
      if (e.count !== expIds.length) throw new ConflictException('Algumas despesas já foram reembolsadas; refaça a fatura');
      const hasFees = items.some((i) => i.kind !== 'despesa');
      const cat = await categoryId(tx, a.orgId, a.userId, hasFees ? (timeIds.length ? 'honorarios_hora' : 'honorarios') : 'reembolso_despesas');
      const entry = await tx.finEntry.create({ data: {
        organizationId: a.orgId, type: 'receita', nature: hasFees ? 'honorario' : 'reembolso', description: `Fatura nº ${inv.number}`, contactId: inv.contactId, caseId: inv.caseId, categoryId: cat,
        competence: new Date(monthStart(today())), dueDate: inv.dueDate, amount: inv.total, invoiceId: id, origin: 'fatura', originKey: `invoice:${id}`, createdById: a.userId,
      } });
      await tx.invoice.update({ where: { id }, data: { status: 'emitida', issuedAt: new Date(), issueDate: new Date(today()), entryId: entry.id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.invoice.issue', entityType: 'invoice', entityId: id, changes: { entryId: entry.id, total: inv.total }, ip: a.ip });
      return { status: 'emitida', entryId: entry.id };
    });
  }

  cancelInvoice(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const inv = await tx.invoice.findFirst({ where: { id } });
      if (!inv) throw new NotFoundException('Fatura não encontrada');
      if (inv.status === 'cancelada') return { status: 'cancelada' };
      if (inv.status === 'paga') throw new ConflictException('Fatura paga: estorne o pagamento antes');
      if (inv.entryId) await this.fin.cancelEntry(a, inv.entryId, `Fatura cancelada: ${reason}`).catch((e) => { throw e; });
      await tx.timeEntry.updateMany({ where: { invoiceId: id }, data: { status: 'aprovado', invoiceId: null } });
      const items = inv.items as unknown as { kind: string; refId: string | null }[];
      await tx.finEntry.updateMany({ where: { id: { in: items.filter((i) => i.kind === 'despesa').map((i) => i.refId!) } }, data: { reimburseStatus: 'pendente' } });
      await tx.invoice.update({ where: { id }, data: { status: 'cancelada', canceledAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.invoice.cancel', entityType: 'invoice', entityId: id, changes: { reason }, ip: a.ip });
      return { status: 'cancelada' };
    });
  }

  async invoicePdf(a: OrgContext, id: string) {
    const inv = await this.invoice(a, id);
    const org = (inv.orgSnapshot ?? {}) as { name?: string; legalName?: string; cnpj?: string; address?: unknown; documentFooter?: string };
    const e = escapeHtml;
    const items = inv.items as unknown as { description: string; quantity: string; unitPrice: string; amount: string }[];
    const taxes = inv.taxes as unknown as { name: string; rate: string; amount: string; withheld: boolean }[];
    const html = [
      `<h1>${inv.status === 'rascunho' ? 'RASCUNHO — ' : ''}Fatura / demonstrativo nº ${inv.number}</h1>`,
      `<p><strong>${e(org.legalName ?? org.name ?? '')}</strong>${org.cnpj ? ` — CNPJ ${fmtCpfCnpj(org.cnpj)}` : ''}<br>${e(fmtAddress(org.address))}</p>`,
      `<p><strong>Cliente:</strong> ${e(inv.contact?.name ?? '')}${inv.contact?.document ? ` — ${fmtCpfCnpj(inv.contact.document)}` : ''}<br><strong>Emissão:</strong> ${dateShort(inv.issueDate.toISOString())} · <strong>Vencimento:</strong> ${dateShort(inv.dueDate.toISOString())}</p>`,
      '<h2>Itens</h2><ul>', ...items.map((i) => `<li>${e(i.description)} — ${i.quantity} × ${money(i.unitPrice)} = <strong>${money(i.amount)}</strong></li>`), '</ul>',
      `<p>Subtotal: ${money(inv.subtotal.toFixed(2))}${Number(inv.discount) ? `<br>Desconto: −${money(inv.discount.toFixed(2))}` : ''}</p>`,
      ...(taxes.length ? ['<p>', ...taxes.map((t) => `${e(t.name)} (${t.rate}%): ${t.withheld ? '−' : ''}${money(t.amount)}${t.withheld ? ' (retido)' : ' (informativo)'}<br>`), '</p>'] : []),
      `<h2>Total a pagar: ${money(inv.total.toFixed(2))}</h2>`,
      inv.notes ? `<p>${e(inv.notes)}</p>` : '',
      '<p><em>Este demonstrativo não substitui nota fiscal nem escrituração contábil. Tributos são parâmetros informados pelo escritório e devem ser revisados por profissional de contabilidade.</em></p>',
    ].join('');
    return { filename: `fatura-${inv.number}.pdf`, mime: 'application/pdf', data: await toPdf(html, { title: `Fatura ${inv.number}`, header: org.name, footer: org.documentFooter }) };
  }

  // ---------------- cobranças no Asaas (15.07 / 15.08) ----------------

  async createCharge(a: OrgContext, entryId: string, b: { method: 'boleto' | 'pix' | 'cartao' | 'indefinido'; dueDate?: string | null }) {
    const prep = await this.db.tenant(a, async (tx) => {
      const e = await this.fin.getEntry(tx, a, entryId);
      if (e.type !== 'receita' || e.status === 'cancelado' || e.status === 'realizado') throw new ConflictException('Só contas a receber em aberto podem ser cobradas');
      if (!e.contactId) throw new UnprocessableEntityException('Lançamento sem cliente');
      const contact = await tx.contact.findFirst({ where: { id: e.contactId } });
      if (!contact?.document) throw new UnprocessableEntityException('O cliente precisa de CPF/CNPJ cadastrado para emitir cobrança');
      const remaining = toCents(e.amount.toFixed(2)) - (await this.fin.paidCents(tx, entryId));
      const due = b.dueDate ?? e.dueDate.toISOString().slice(0, 10);
      if (due < today()) throw new BadRequestException('Vencimento da cobrança no passado: informe nova data');
      const cred = await this.providers.active(tx, a.orgId, 'asaas');
      let charge;
      try {
        charge = await tx.charge.create({ data: { organizationId: a.orgId, entryId, provider: 'asaas', credentialId: cred.id, method: b.method, amount: fromCents(remaining), dueDate: new Date(due), createdById: a.userId } });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw new ConflictException('Já existe cobrança ativa para este lançamento');
        throw err;
      }
      return { e, contact, cred, charge, remaining, due };
    });
    const client = this.providers.asaas(prep.cred);
    try {
      const customer = (await client.findCustomer(prep.contact.id, prep.contact.document)) ?? (await client.createCustomer({ name: prep.contact.name, cpfCnpj: prep.contact.document!, email: prep.contact.email, mobilePhone: prep.contact.phone?.replace(/\D/g, '') || null, externalReference: prep.contact.id }));
      const p = await client.createPayment({ customer, billingType: BILLING[b.method], value: prep.remaining / 100, dueDate: prep.due, description: prep.e.description.slice(0, 500), externalReference: prep.charge.id });
      let pix: string | null = null;
      if (b.method === 'pix') pix = (await client.pixQrCode(p.id).catch(() => null))?.payload ?? null;
      return this.db.tenant(a, async (tx) => {
        const r = await tx.charge.update({ where: { id: prep.charge.id }, data: { externalId: p.id, customerId: customer, status: chargeStatus(p), providerStatus: p.status, invoiceUrl: p.invoiceUrl ?? null, bankSlipUrl: p.bankSlipUrl ?? null, pixPayload: pix } });
        await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.charge.create', entityType: 'fin_entry', entityId: entryId, changes: { chargeId: r.id, externalId: p.id, method: b.method, amount: r.amount }, ip: a.ip });
        return r;
      });
    } catch (e) {
      await this.db.tenant(a, (tx) => tx.charge.update({ where: { id: prep.charge.id }, data: { status: 'erro', error: (e as Error).message.slice(0, 500) } }));
      throw new BadGatewayException(`Cobrança não emitida: ${(e as Error).message}`);
    }
  }

  private async chargeCtx(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.charge.findFirst({ where: { id } });
      if (!c) throw new NotFoundException('Cobrança não encontrada');
      await this.fin.getEntry(tx, a, c.entryId);
      if (!c.externalId) throw new ConflictException('Cobrança sem identificador no provedor');
      // Após rotação de chave usa-se a credencial ativa (mesma conta Asaas, chave nova).
      return { c, cred: await this.providers.active(tx, a.orgId, 'asaas') };
    });
  }

  async refreshCharge(a: OrgContext, id: string) {
    const { c, cred } = await this.chargeCtx(a, id);
    const p = await this.providers.asaas(cred).getPayment(c.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    return this.applyPayment(c.organizationId, c.id, p, null);
  }

  async cancelCharge(a: OrgContext, id: string, reason: string) {
    const { c, cred } = await this.chargeCtx(a, id);
    const client = this.providers.asaas(cred);
    const p = await client.getPayment(c.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    if (chargeStatus(p) !== 'pendente' && chargeStatus(p) !== 'vencida') {
      await this.applyPayment(c.organizationId, c.id, p, null);
      throw new ConflictException(`A cobrança está "${p.status}" no Asaas; nada foi cancelado.`);
    }
    await client.deletePayment(c.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    return this.db.tenant(a, async (tx) => {
      await tx.charge.update({ where: { id }, data: { status: 'cancelada', providerStatus: 'DELETED' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.charge.cancel', entityType: 'fin_entry', entityId: c.entryId, changes: { chargeId: id, reason }, ip: a.ip });
      return { status: 'cancelada' };
    });
  }

  /** Estorno pelo provedor: o THEMIS só registra o estorno quando o Asaas confirma. */
  async refundCharge(a: OrgContext, id: string, reason: string) {
    if (!can(a.permissions, 'financeiro', 'approve')) throw new ForbiddenException('Estorno exige permissão de aprovação no financeiro');
    const { c, cred } = await this.chargeCtx(a, id);
    if (c.status !== 'recebida') throw new ConflictException('Só cobranças recebidas podem ser estornadas');
    const p = await this.providers.asaas(cred).refund(c.externalId!, undefined, reason).catch((e) => { throw new BadGatewayException((e as Error).message); });
    await this.db.tenant(a, (tx) => this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.charge.refund_requested', entityType: 'fin_entry', entityId: c.entryId, changes: { chargeId: id, reason, providerStatus: p.status }, ip: a.ip }));
    return this.applyPayment(c.organizationId, c.id, p, null);
  }

  /** Webhook do Asaas: consulta a cobrança na API (autoridade) e aplica. Evento de cobrança desconhecida é ignorado. */
  async applyAsaasEvent(orgId: string, type: string, paymentId: string | null, _eventId: string) {
    if (!paymentId || !type.startsWith('PAYMENT_')) return { ignored: true };
    const c = await this.db.system((tx) => tx.charge.findFirst({ where: { organizationId: orgId, provider: 'asaas', externalId: paymentId } }));
    if (!c) return { ignored: true, reason: 'cobrança não emitida pelo THEMIS' };
    const cred = await this.db.system((tx) => this.providers.active(tx, orgId, 'asaas'));
    const p = await this.providers.asaas(cred).getPayment(paymentId);
    return this.applyPayment(orgId, c.id, p, type);
  }

  /** Aplicação idempotente: movimentos têm externalId único (pagamento e estorno uma vez cada). */
  async applyPayment(orgId: string, chargeId: string, p: AsaasPayment, event: string | null) {
    return this.db.system(async (tx) => {
      const c = await tx.charge.findFirst({ where: { id: chargeId, organizationId: orgId } });
      if (!c) throw new NotFoundException('Cobrança não encontrada');
      const st = chargeStatus(p);
      await tx.charge.update({ where: { id: c.id }, data: { status: st, providerStatus: p.status, invoiceUrl: p.invoiceUrl ?? c.invoiceUrl, bankSlipUrl: p.bankSlipUrl ?? c.bankSlipUrl } });
      const e = await tx.finEntry.findFirst({ where: { id: c.entryId, organizationId: orgId } });
      if (!e) return { status: st };
      let created = 0;
      const paidDate = p.clientPaymentDate ?? p.paymentDate ?? p.confirmedDate ?? today();
      if (st === 'recebida' || st === 'estornada') {
        const r = await tx.finMovement.createMany({ skipDuplicates: true, data: [{ organizationId: orgId, entryId: e.id, kind: 'pagamento', amount: p.value.toFixed(2), occurredAt: new Date(paidDate.slice(0, 10)), accountId: e.accountId, method: METHOD_OF[p.billingType] ?? 'outro', source: 'asaas', externalId: `${p.id}:pagamento`, contactId: e.contactId, note: `Asaas ${p.status}${p.netValue != null ? ` — líquido ${p.netValue.toFixed(2)}` : ''}` }] });
        created += r.count;
      }
      if (st === 'estornada') {
        const refunded = p.refunds?.reduce((s, x) => s + x.value, 0) || p.value;
        const pay = await tx.finMovement.findFirst({ where: { organizationId: orgId, source: 'asaas', externalId: `${p.id}:pagamento` } });
        const r = await tx.finMovement.createMany({ skipDuplicates: true, data: [{ organizationId: orgId, entryId: e.id, kind: 'estorno', amount: refunded.toFixed(2), occurredAt: new Date(today()), accountId: e.accountId, method: METHOD_OF[p.billingType] ?? 'outro', source: 'asaas', externalId: `${p.id}:estorno`, contactId: e.contactId, reversesId: pay?.id ?? null, note: `Asaas ${p.status}` }] });
        created += r.count;
      }
      const status = await this.fin.recompute(tx, e.id);
      if (created && st === 'recebida') await emit(tx, orgId, 'pagamento.recebido', { type: 'fin_entry', id: e.id }, { chargeId, contactId: e.contactId, amount: p.value.toFixed(2) });
      if (created && st === 'estornada') await emit(tx, orgId, 'pagamento.estornado', { type: 'fin_entry', id: e.id }, { chargeId, contactId: e.contactId });
      if (created) await this.audit.log(tx, { orgId, actorId: null, action: 'fin.charge.provider_update', entityType: 'fin_entry', entityId: e.id, changes: { chargeId, paymentId: p.id, providerStatus: p.status, event }, ip: null });
      return { status: st, entryStatus: status, movements: created };
    });
  }

  // ---------------- régua de cobrança (15.09) ----------------

  rules(a: OrgContext) { return this.db.tenant(a, (tx) => tx.dunningRule.findMany({ orderBy: { createdAt: 'asc' } })); }

  saveRule(a: OrgContext, id: string | null, b: { name: string; offsets: number[]; subject: string; body: string; minIntervalDays: number; maxPerEntry: number; active: boolean }) {
    const offsets = [...new Set(b.offsets)].sort((x, y) => x - y);
    return this.db.tenant(a, async (tx) => {
      const data = { name: b.name, offsets, subject: b.subject, body: b.body, minIntervalDays: b.minIntervalDays, maxPerEntry: b.maxPerEntry, active: b.active, channel: 'email' };
      if (id && !(await tx.dunningRule.findFirst({ where: { id } }))) throw new NotFoundException('Régua não encontrada');
      const r = id ? await tx.dunningRule.update({ where: { id }, data }) : await tx.dunningRule.create({ data: { organizationId: a.orgId, ...data } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'fin.dunning.save', entityType: 'dunning_rule', entityId: r.id, changes: data, ip: a.ip });
      return r;
    });
  }

  /**
   * Execução diária. Para cada régua ativa e conta a receber em aberto: envia só no dia exato de
   * cada marco (com até 2 dias de recuperação), respeitando intervalo mínimo, limite por lançamento
   * e a preferência do cliente. Tudo fica registrado (enviado, falha ou ignorado).
   */
  async runDunning(orgId: string, day = today()) {
    const work = await this.db.system(async (tx) => {
      const rules = await tx.dunningRule.findMany({ where: { organizationId: orgId, active: true } });
      if (!rules.length) return [];
      const org = await tx.organization.findFirst({ where: { id: orgId }, select: { name: true } });
      const entries = await tx.finEntry.findMany({ where: { organizationId: orgId, type: 'receita', status: { in: ['previsto', 'parcial'] }, contactId: { not: null }, nature: { not: 'adiantamento_cliente' } } });
      const jobs: { rule: (typeof rules)[number]; entry: (typeof entries)[number]; offset: number; contact: { name: string; email: string | null; billingOptOut: boolean }; link: string | null; org: string }[] = [];
      for (const e of entries) {
        const due = e.dueDate.toISOString().slice(0, 10);
        const diff = Math.round((Date.parse(day) - Date.parse(due)) / 86_400_000);
        for (const r of rules) {
          const offset = [...r.offsets].reverse().find((o) => diff >= o && diff - o <= 2);
          if (offset === undefined) continue;
          if (await tx.dunningSend.findFirst({ where: { entryId: e.id, ruleId: r.id, offset } })) continue;
          const sends = await tx.dunningSend.findMany({ where: { entryId: e.id, status: 'enviado' }, orderBy: { sentAt: 'desc' } });
          if (sends.length >= r.maxPerEntry) continue;
          if (sends[0] && Date.parse(day) - Date.parse(sends[0].sentAt.toISOString().slice(0, 10)) < r.minIntervalDays * 86_400_000) continue;
          const contact = await tx.contact.findFirst({ where: { id: e.contactId! }, select: { name: true, email: true, billingOptOut: true } });
          if (!contact) continue;
          const charge = await tx.charge.findFirst({ where: { entryId: e.id, status: { in: ['pendente', 'vencida'] } } });
          jobs.push({ rule: r, entry: e, offset, contact, link: charge?.invoiceUrl ?? null, org: org?.name ?? '' });
        }
      }
      return jobs;
    });
    let sent = 0, failed = 0, skipped = 0;
    for (const j of work) {
      let status = 'enviado', reason: string | null = null;
      if (j.contact.billingOptOut) { status = 'ignorado'; reason = 'Cliente optou por não receber lembretes'; }
      else if (!j.contact.email) { status = 'ignorado'; reason = 'Cliente sem e-mail'; }
      else {
        const paid = await this.db.system((tx) => this.fin.paidCents(tx, j.entry.id));
        const vars: Record<string, string> = {
          '{cliente.nome}': j.contact.name, '{valor}': money(fromCents(toCents(j.entry.amount.toFixed(2)) - paid)), '{vencimento}': dateShort(j.entry.dueDate.toISOString()),
          '{descricao}': j.entry.description, '{link}': j.link ?? '(solicite o boleto ou Pix ao escritório)', '{escritorio.nome}': j.org,
        };
        const fill = (t: string) => Object.entries(vars).reduce((s, [k, v]) => s.split(k).join(v), t);
        try {
          const r = await this.mail.send(j.contact.email, fill(j.rule.subject), `${fill(j.rule.body)}\n\nSe você já pagou, desconsidere esta mensagem.`);
          if (!r.sent) { status = 'falha'; reason = 'SMTP não configurado'; }
        } catch (e) { status = 'falha'; reason = (e as Error).message.slice(0, 300); }
      }
      await this.db.system((tx) => tx.dunningSend.createMany({ skipDuplicates: true, data: [{ organizationId: orgId, ruleId: j.rule.id, entryId: j.entry.id, offset: j.offset, channel: 'email', recipient: j.contact.email, status, reason }] }));
      if (status === 'enviado') sent++; else if (status === 'falha') failed++; else skipped++;
    }
    return { sent, failed, skipped };
  }

  /** Lançamento novo de categoria de tarifas a partir do valor líquido (opcional, por decisão humana). */
  async chargeFeeEntry(a: OrgContext, chargeId: string, b: { amount: string; dueDate: string }) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.charge.findFirst({ where: { id: chargeId } });
      if (!c) throw new NotFoundException('Cobrança não encontrada');
      const cat = await categoryId(tx, a.orgId, a.userId, 'tarifas');
      const r = await tx.finEntry.createMany({ skipDuplicates: true, data: [{ organizationId: a.orgId, type: 'despesa', description: `Tarifa Asaas — cobrança ${c.externalId}`, categoryId: cat, competence: new Date(monthStart(b.dueDate)), dueDate: new Date(b.dueDate), amount: b.amount, origin: 'tarifa', originKey: `charge-fee:${c.id}`, createdById: a.userId }] });
      return { created: r.count };
    });
  }
}

export type { Tx };
