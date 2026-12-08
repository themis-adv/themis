import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { validateUpload, Upload } from '../attachments/storage';
import { nextNumber } from '../cases/cases.service';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { can } from '../common/permissions';
import { assertLinks, assertMembers, linkedScope } from '../common/scope';
import { buildContext, FeeTerms } from '../documents/context';
import { DocumentsService } from '../documents/documents.service';
import { renderTemplate, sanitizeDoc, toPdf } from '../documents/render';
import { addMonths, categoryId, fromCents, monthStart, splitCents, toCents } from '../finance/defaults';
import { NotificationsService } from '../notifications/notifications.service';
import { ProvidersService } from '../providers/providers.service';
import { ZapAuthMode, ZapDoc } from '../providers/zapsign';
import { emit } from '../common/events';

export const CONTRACT_KINDS = ['honorarios', 'procuracao', 'prestacao_servicos', 'outro'] as const;
export const LEVELS = ['simples', 'avancada', 'qualificada'] as const;
export type Level = (typeof LEVELS)[number];

export interface Signer { name: string; email?: string | null; phone?: string | null; cpf?: string | null; role?: string | null }
export interface ContractInput {
  kind: string; title: string; contactId: string; caseId?: string | null; processId?: string | null; responsibleId: string; scope?: string | null;
  signatureLevel?: Level; signers?: Signer[]; fees?: FeeTerms | null; effectiveFrom?: string | null; effectiveTo?: string | null;
}

const EDITABLE = ['rascunho', 'em_revisao', 'aprovado'];
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/**
 * Contratos e procurações (14). Fluxo: rascunho > em_revisao > aprovado > enviado > assinado > arquivado.
 * Cada etapa vira ContractEvent. A versão enviada fica travada; qualquer alteração gera nova versão e
 * volta para rascunho. Contrato assinado nunca é alterado: muda-se por aditivo ou distrato.
 */
@Injectable()
export class ContractsService {
  private readonly log = new Logger('Contratos');
  constructor(private db: DbService, private audit: AuditService, private docs: DocumentsService, private providers: ProvidersService, private mail: MailService, private notifications: NotificationsService) {}

  private async get(tx: Tx, a: OrgContext, id: string) {
    const c = await tx.contract.findFirst({ where: { AND: [{ id }, (await linkedScope(tx, a)) as Prisma.ContractWhereInput] } });
    if (!c) throw new NotFoundException('Contrato não encontrado');
    return c;
  }

  private event(tx: Tx, c: { id: string; organizationId: string }, from: string | null, to: string, actorId: string | null, note?: string | null, version?: number | null) {
    return tx.contractEvent.create({ data: { organizationId: c.organizationId, contractId: c.id, fromStatus: from, toStatus: to, actorId, note: note ?? null, version: version ?? null } });
  }

  list(a: OrgContext, q: { status?: string; contactId?: string; caseId?: string; processId?: string; kind?: string; q?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const and: Prisma.ContractWhereInput[] = [(await linkedScope(tx, a)) as Prisma.ContractWhereInput];
      for (const k of ['status', 'contactId', 'caseId', 'processId', 'kind'] as const) if (q[k]) and.push({ [k]: q[k] });
      if (q.q) and.push({ OR: [{ title: { contains: q.q, mode: 'insensitive' } }, ...(/^\d+$/.test(q.q) ? [{ number: Number(q.q) }] : [])] });
      const where = { AND: and };
      const [rows, total, counts] = await Promise.all([
        tx.contract.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
        tx.contract.count({ where }),
        tx.contract.groupBy({ by: ['status'], where: { AND: and.slice(0, 1) }, _count: true }),
      ]);
      const contacts = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, name: true } });
      const names = Object.fromEntries(contacts.map((c) => [c.id, c.name]));
      return { rows: rows.map((r) => ({ ...r, contactName: names[r.contactId] ?? null })), total, page: q.page, pageSize: q.pageSize, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      const [versions, events, signatures, contact, children, parent, fee] = await Promise.all([
        tx.contractVersion.findMany({ where: { contractId: id }, orderBy: { version: 'desc' }, select: { id: true, version: true, sha256: true, note: true, createdById: true, createdAt: true } }),
        tx.contractEvent.findMany({ where: { contractId: id }, orderBy: { at: 'desc' } }),
        tx.signatureRequest.findMany({ where: { contractId: id }, orderBy: { createdAt: 'desc' } }),
        tx.contact.findFirst({ where: { id: c.contactId }, select: { id: true, name: true, document: true, email: true, phone: true } }),
        tx.contract.findMany({ where: { parentId: id }, select: { id: true, number: true, relation: true, title: true, status: true, createdAt: true } }),
        c.parentId ? tx.contract.findFirst({ where: { id: c.parentId }, select: { id: true, number: true, title: true, status: true } }) : null,
        tx.feeAgreement.findFirst({ where: { contractId: id } }),
      ]);
      const current = await tx.contractVersion.findFirst({ where: { contractId: id, version: c.currentVersion }, select: { html: true } });
      const entries = await tx.finEntry.findMany({ where: { contractId: id }, orderBy: { dueDate: 'asc' }, select: { id: true, description: true, dueDate: true, amount: true, status: true, installment: true, installments: true } });
      const userIds = [...new Set([c.responsibleId, c.createdById, ...versions.map((v) => v.createdById), ...events.map((e) => e.actorId).filter((x): x is string => !!x)])];
      const users = await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { userId: true, user: { select: { name: true } } } });
      return {
        ...c, html: current?.html ?? '', versions, events, signatures: signatures.map(publicSig), contact, children, parent, fee, entries,
        names: Object.fromEntries(users.map((u) => [u.userId, u.user.name])),
        missing: missingEssentials(c, contact),
        can: { edit: can(a.permissions, 'contratos', 'edit'), approve: can(a.permissions, 'contratos', 'approve'), finance: can(a.permissions, 'financeiro', 'create') },
      };
    });
  }

  private async assertInput(tx: Tx, a: OrgContext, b: Partial<ContractInput>) {
    await assertLinks(tx, a, { processId: b.processId, caseId: b.caseId });
    if (b.contactId && !(await tx.contact.findFirst({ where: { id: b.contactId, mergedIntoId: null }, select: { id: true } }))) throw new NotFoundException('Contato não encontrado');
    if (b.responsibleId) await assertMembers(tx, [b.responsibleId]);
    if (b.effectiveFrom && b.effectiveTo && b.effectiveTo < b.effectiveFrom) throw new BadRequestException('Fim da vigência antes do início');
    if (b.fees) validateFees(b.fees);
  }

  /** Cria contrato (ou aditivo/distrato) a partir de modelo ou de texto próprio. */
  create(a: OrgContext, b: ContractInput & { templateId?: string | null; html?: string | null; values?: Record<string, string>; parentId?: string | null; relation?: 'aditivo' | 'distrato' }) {
    return this.db.tenant(a, async (tx) => {
      await this.assertInput(tx, a, b);
      let parent = null;
      if (b.parentId) {
        parent = await this.get(tx, a, b.parentId);
        if (parent.status !== 'assinado') throw new ConflictException('Aditivos e distratos só se aplicam a contrato assinado');
        if (!b.relation) throw new BadRequestException('Informe se é aditivo ou distrato');
        if (parent.contactId !== b.contactId) throw new BadRequestException('O aditivo deve ser do mesmo cliente do contrato original');
      }
      const number = await nextNumber(tx, a.orgId, 'contract');
      const c = await tx.contract.create({ data: {
        organizationId: a.orgId, number, kind: b.kind, relation: parent ? b.relation! : 'original', parentId: parent?.id ?? null, title: b.title, contactId: b.contactId,
        caseId: b.caseId ?? parent?.caseId ?? null, processId: b.processId ?? parent?.processId ?? null, responsibleId: b.responsibleId, scope: b.scope ?? null,
        signatureLevel: b.signatureLevel ?? 'simples', signers: (b.signers ?? []) as unknown as Prisma.InputJsonValue, fees: (b.fees ?? undefined) as Prisma.InputJsonValue | undefined,
        effectiveFrom: b.effectiveFrom ? new Date(b.effectiveFrom) : null, effectiveTo: b.effectiveTo ? new Date(b.effectiveTo) : null, templateId: b.templateId ?? null, createdById: a.userId,
      } });
      let html: string;
      if (b.templateId) {
        const t = await tx.documentTemplate.findFirst({ where: { id: b.templateId, active: true } });
        if (!t) throw new NotFoundException('Modelo não encontrado ou substituído por versão mais nova');
        const r = renderTemplate(t.body, await buildContext(tx, a, { contactId: b.contactId, caseId: c.caseId, processId: c.processId, lawyerId: b.responsibleId, contractId: c.id, values: b.values }));
        if (!r.ok) throw new UnprocessableEntityException({ message: 'Preencha os dados obrigatórios antes de gerar a minuta', missing: r.missing });
        html = r.html;
      } else {
        html = sanitizeDoc(b.html ?? '');
        if (!html) throw new BadRequestException('Informe o texto do contrato ou escolha um modelo');
      }
      await tx.contractVersion.create({ data: { organizationId: a.orgId, contractId: c.id, version: 1, html, sha256: sha(html), note: b.templateId ? 'Gerada a partir do modelo' : null, createdById: a.userId } });
      await this.event(tx, c, null, 'rascunho', a.userId, parent ? `${b.relation} do contrato nº ${parent.number}` : null, 1);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.create', entityType: 'contract', entityId: c.id, changes: { number, kind: b.kind, relation: c.relation, parentId: c.parentId }, ip: a.ip });
      return c;
    });
  }

  /** Alteração de dados ou texto: só antes do envio; se já aprovado, volta para rascunho (14.02). */
  private async reopenIfApproved(tx: Tx, a: OrgContext, c: { id: string; organizationId: string; status: string }, why: string) {
    if (!EDITABLE.includes(c.status)) throw new ConflictException(c.status === 'enviado' ? 'Contrato enviado para assinatura: cancele o envio para alterar (a alteração gera nova versão)' : 'Contrato assinado, arquivado ou cancelado não é alterado. Use aditivo ou distrato.');
    if (c.status !== 'rascunho') {
      await tx.contract.update({ where: { id: c.id }, data: { status: 'rascunho', feesApprovedAt: null, feesApprovedById: null } });
      await this.event(tx, c, c.status, 'rascunho', a.userId, why);
    }
  }

  update(a: OrgContext, id: string, b: Partial<ContractInput>) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      await this.assertInput(tx, a, b);
      await this.reopenIfApproved(tx, a, c, 'Dados do contrato alterados');
      const r = await tx.contract.update({ where: { id }, data: {
        title: b.title, kind: b.kind, contactId: b.contactId, caseId: b.caseId, processId: b.processId, responsibleId: b.responsibleId, scope: b.scope, signatureLevel: b.signatureLevel,
        signers: b.signers as unknown as Prisma.InputJsonValue, fees: b.fees === null ? Prisma.DbNull : (b.fees as Prisma.InputJsonValue | undefined),
        effectiveFrom: b.effectiveFrom === undefined ? undefined : b.effectiveFrom ? new Date(b.effectiveFrom) : null, effectiveTo: b.effectiveTo === undefined ? undefined : b.effectiveTo ? new Date(b.effectiveTo) : null,
      } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.update', entityType: 'contract', entityId: id, changes: b, ip: a.ip });
      return r;
    });
  }

  saveVersion(a: OrgContext, id: string, b: { html: string; baseVersion: number; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      if (b.baseVersion !== c.currentVersion) throw new ConflictException('O contrato recebeu outra versão enquanto você editava. Recarregue.');
      const html = sanitizeDoc(b.html);
      if (!html) throw new BadRequestException('Texto vazio');
      await this.reopenIfApproved(tx, a, c, 'Texto alterado (nova versão)');
      const upd = await tx.contract.updateMany({ where: { id, currentVersion: c.currentVersion }, data: { currentVersion: { increment: 1 } } });
      if (!upd.count) throw new ConflictException('O contrato recebeu outra versão enquanto você editava. Recarregue.');
      const v = await tx.contractVersion.create({ data: { organizationId: a.orgId, contractId: id, version: c.currentVersion + 1, html, sha256: sha(html), note: b.note ?? null, createdById: a.userId }, omit: { html: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.version', entityType: 'contract', entityId: id, changes: { version: v.version }, ip: a.ip });
      return v;
    });
  }

  version(a: OrgContext, id: string, v: number) {
    return this.db.tenant(a, async (tx) => {
      await this.get(tx, a, id);
      const r = await tx.contractVersion.findFirst({ where: { contractId: id, version: v } });
      if (!r) throw new NotFoundException('Versão não encontrada');
      return r;
    });
  }

  /** Transições manuais do fluxo. Envio e assinatura têm endpoints próprios. */
  transition(a: OrgContext, id: string, b: { to: 'em_revisao' | 'rascunho' | 'aprovado' | 'arquivado' | 'cancelado'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      const from = c.status;
      const ok: Record<string, string[]> = { em_revisao: ['rascunho'], rascunho: ['em_revisao'], aprovado: ['em_revisao'], arquivado: ['assinado'], cancelado: ['rascunho', 'em_revisao', 'aprovado'] };
      if (!ok[b.to].includes(from)) throw new ConflictException(`Não é possível ir de "${from}" para "${b.to}"`);
      const data: Prisma.ContractUpdateInput = { status: b.to };
      if (b.to === 'aprovado' || b.to === 'cancelado' || (b.to === 'rascunho' && from === 'em_revisao')) {
        if (!can(a.permissions, 'contratos', 'approve')) throw new ForbiddenException('Sem permissão para aprovar ou devolver contratos');
      }
      if (b.to === 'rascunho' && !b.note?.trim()) throw new BadRequestException('Informe o motivo da devolução');
      if (b.to === 'cancelado' && !b.note?.trim()) throw new BadRequestException('Informe o motivo do cancelamento');
      if (b.to === 'aprovado') {
        const contact = await tx.contact.findFirst({ where: { id: c.contactId }, select: { document: true, email: true, phone: true } });
        const missing = missingEssentials(c, contact);
        // Assinatura não corrige ausência de informação essencial (14.01).
        if (missing.length) throw new UnprocessableEntityException({ message: 'Faltam informações essenciais para aprovar', missing });
        const last = await tx.contractVersion.findFirst({ where: { contractId: id, version: c.currentVersion } });
        if (last?.createdById === a.userId && a.roleKey !== 'admin') throw new ForbiddenException('A aprovação deve ser feita por outra pessoa, não por quem escreveu a versão atual');
        if (c.fees) { data.feesApprovedAt = new Date(); data.feesApprovedById = a.userId; }
      }
      await tx.contract.update({ where: { id }, data });
      await this.event(tx, c, from, b.to, a.userId, b.note, c.currentVersion);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `contract.${b.to}`, entityType: 'contract', entityId: id, changes: { from, to: b.to, version: c.currentVersion, note: b.note ?? null }, ip: a.ip });
      if (b.to === 'em_revisao') {
        const approvers = await tx.membership.findMany({ where: { status: 'ACTIVE', userId: { not: a.userId } }, select: { userId: true, role: { select: { permissions: true } } } });
        const ids = approvers.filter((m) => can(m.role.permissions as never, 'contratos', 'approve')).map((m) => m.userId);
        await this.notifications.notify(tx, { orgId: a.orgId, userIds: ids, kind: 'contrato_revisao', title: `Contrato nº ${c.number} aguardando revisão`, body: c.title, link: `/contratos/${id}`, sourceType: 'contract', sourceId: id, dedupKey: `contract:${id}:review:${c.currentVersion}` });
      }
      return { status: b.to };
    });
  }

  private async pdfOf(tx: Tx, c: { id: string; organizationId: string; number: number; title: string }, version: number) {
    const v = await tx.contractVersion.findFirst({ where: { contractId: c.id, version } });
    const org = await tx.organization.findFirst({ where: { id: c.organizationId }, select: { name: true, documentFooter: true } });
    const pdf = await toPdf(v!.html, { title: c.title, header: org?.name, footer: [`Contrato nº ${c.number} — versão ${version}`, org?.documentFooter].filter(Boolean).join(' · ') });
    return { pdf, html: v!.html };
  }

  async pdf(a: OrgContext, id: string, version?: number) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      const { pdf } = await this.pdfOf(tx, c, version ?? c.currentVersion);
      return { filename: `contrato-${c.number}-v${version ?? c.currentVersion}.pdf`, mime: 'application/pdf', data: pdf };
    });
  }

  // ------------------------------------------------------------------
  // Assinatura eletrônica (14.03 / 14.04)
  // ------------------------------------------------------------------

  async send(a: OrgContext, id: string, b: { expiresInDays: number; message?: string | null }) {
    const prep = await this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      if (c.status !== 'aprovado') throw new ConflictException('Só contrato aprovado é enviado para assinatura');
      const level = c.signatureLevel as Level;
      if (level === 'qualificada') {
        throw new UnprocessableEntityException('Assinatura qualificada exige certificado ICP-Brasil e não é feita pela integração ZapSign do THEMIS. Colha a assinatura com certificado digital e registre o PDF assinado em "Registrar assinatura".');
      }
      const signers = (c.signers as unknown as Signer[]) ?? [];
      const bad = signers.filter((s) => !s.email);
      if (!signers.length || bad.length) throw new UnprocessableEntityException('Todos os signatários precisam de e-mail para receber o convite');
      if (level === 'avancada' && signers.some((s) => !s.cpf)) throw new UnprocessableEntityException('Assinatura avançada exige CPF de cada signatário (identificação do signatário)');
      const cred = await this.providers.active(tx, a.orgId, 'zapsign');
      const { pdf } = await this.pdfOf(tx, c, c.currentVersion);
      const req = await tx.signatureRequest.create({ data: {
        organizationId: a.orgId, contractId: id, version: c.currentVersion, provider: 'zapsign', level, status: 'enviando', pdfSha256: sha(pdf), createdById: a.userId,
        expiresAt: new Date(Date.now() + b.expiresInDays * 86_400_000),
        signers: signers.map((s) => ({ name: s.name, email: s.email, status: 'new' })) as unknown as Prisma.InputJsonValue,
      } });
      return { c, cred, pdf, req, signers, level };
    });
    const authMode: ZapAuthMode = prep.level === 'avancada' ? 'assinaturaTela-tokenEmail' : 'assinaturaTela';
    let doc: ZapDoc;
    try {
      doc = await this.providers.zapsign(prep.cred).create({
        name: `Contrato nº ${prep.c.number} — ${prep.c.title}`.slice(0, 250), base64_pdf: prep.pdf.toString('base64'), external_id: prep.req.id,
        date_limit_to_sign: prep.req.expiresAt!.toISOString().slice(0, 10),
        signers: prep.signers.map((s) => ({
          name: s.name, email: s.email!, auth_mode: authMode, send_automatic_email: true, lock_name: true, lock_email: true, qualification: s.role ?? undefined,
          ...(b.message ? { custom_message: b.message.slice(0, 500) } : {}),
          ...(s.phone ? { phone_country: '55', phone_number: s.phone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') } : {}),
        })),
      });
    } catch (e) {
      await this.db.tenant(a, (tx) => tx.signatureRequest.update({ where: { id: prep.req.id }, data: { status: 'erro', statusReason: (e as Error).message.slice(0, 500) } }));
      throw new BadGatewayException(`O contrato não foi enviado: ${(e as Error).message}`);
    }
    return this.db.tenant(a, async (tx) => {
      const req = await tx.signatureRequest.update({ where: { id: prep.req.id }, data: {
        externalId: doc.token, status: 'aguardando', lastSyncAt: new Date(),
        signers: (doc.signers ?? []).map((s) => ({ name: s.name, email: s.email, token: s.token, signUrl: s.sign_url, status: s.status, signedAt: s.signed_at ?? null })) as unknown as Prisma.InputJsonValue,
      } });
      await tx.contract.update({ where: { id }, data: { status: 'enviado', sentVersion: prep.c.currentVersion } });
      await this.event(tx, prep.c, 'aprovado', 'enviado', a.userId, `ZapSign (${prep.level}); prazo até ${req.expiresAt!.toISOString().slice(0, 10)}`, prep.c.currentVersion);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.send', entityType: 'contract', entityId: id, changes: { provider: 'zapsign', externalId: doc.token, version: prep.c.currentVersion, pdfSha256: req.pdfSha256 }, ip: a.ip });
      return publicSig(req);
    });
  }

  /** Consulta o provedor (autoridade do status) e aplica o resultado. */
  async sync(a: OrgContext, reqId: string) {
    const { req, cred } = await this.db.tenant(a, async (tx) => {
      const req = await tx.signatureRequest.findFirst({ where: { id: reqId } });
      if (!req) throw new NotFoundException('Pedido de assinatura não encontrado');
      await this.get(tx, a, req.contractId);
      if (req.provider !== 'zapsign' || !req.externalId) throw new BadRequestException('Pedido sem vínculo com o provedor');
      return { req, cred: await this.providers.active(tx, a.orgId, 'zapsign') };
    });
    const doc = await this.providers.zapsign(cred).get(req.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    return this.apply(req.organizationId, req.id, doc);
  }

  /** Chamado pelo webhook: localiza o pedido pelo token do documento e consulta a API (não confia só no corpo do webhook). */
  async syncByToken(orgId: string, token: string) {
    const req = await this.db.system((tx) => tx.signatureRequest.findFirst({ where: { organizationId: orgId, provider: 'zapsign', externalId: token } }));
    if (!req) return { ignored: true };
    const cred = await this.db.system((tx) => this.providers.active(tx, orgId, 'zapsign'));
    const doc = await this.providers.zapsign(cred).get(token);
    return this.apply(orgId, req.id, doc);
  }

  /** Aplicação idempotente do estado do provedor ao pedido e ao contrato. */
  async apply(orgId: string, reqId: string, doc: ZapDoc) {
    let signedPdf: Buffer | null = null;
    const pre = await this.db.system((tx) => tx.signatureRequest.findFirst({ where: { id: reqId, organizationId: orgId } }));
    if (!pre) throw new NotFoundException('Pedido não encontrado');
    if (doc.status === 'signed' && pre.status !== 'concluido' && doc.signed_file) {
      const cred = await this.db.system((tx) => this.providers.active(tx, orgId, 'zapsign'));
      signedPdf = await this.providers.zapsign(cred).download(doc.signed_file);
    }
    return this.db.system(async (tx) => {
      const req = await tx.signatureRequest.findFirst({ where: { id: reqId, organizationId: orgId } });
      if (!req) throw new NotFoundException('Pedido não encontrado');
      const signers = (doc.signers ?? []).map((s) => ({ name: s.name, email: s.email, token: s.token, signUrl: s.sign_url, status: s.status, signedAt: s.signed_at ?? null }));
      const final = ['concluido', 'recusado', 'expirado', 'cancelado'].includes(req.status);
      let status = req.status;
      if (!final) {
        if (doc.status === 'signed') status = 'concluido';
        else if (doc.status === 'refused' || signers.some((s) => s.status === 'refused')) status = 'recusado';
        else if (req.expiresAt && req.expiresAt < new Date(new Date().toISOString().slice(0, 10))) status = 'expirado';
        else status = 'aguardando';
      }
      await tx.signatureRequest.update({ where: { id: reqId }, data: { status, signers: signers as unknown as Prisma.InputJsonValue, lastSyncAt: new Date(), ...(status === 'concluido' && signedPdf ? { signedSha256: sha(signedPdf) } : {}) } });
      if (final || status === req.status) return { status, changed: false };

      const c = await tx.contract.findFirst({ where: { id: req.contractId, organizationId: orgId } });
      if (!c || c.status !== 'enviado' || c.sentVersion !== req.version) return { status, changed: true };
      if (status === 'concluido') {
        const stored = signedPdf ? await this.docs.storeSystemFile(tx, orgId, {
          documentId: c.documentId, title: `Contrato nº ${c.number} — assinado`, filename: `contrato-${c.number}-assinado.pdf`, buf: signedPdf,
          comment: `PDF assinado via ZapSign (documento ${doc.token}); versão ${req.version}`, contactId: c.contactId, caseId: c.caseId, processId: c.processId, contractId: c.id,
          category: 'contrato', source: 'assinatura', actorId: null, createdById: c.createdById,
        }) : null;
        await tx.contract.update({ where: { id: c.id }, data: { status: 'assinado', signedVersion: req.version, documentId: stored?.documentId ?? c.documentId } });
        await this.event(tx, c, 'enviado', 'assinado', null, 'Assinatura concluída (ZapSign)', req.version);
        await emit(tx, orgId, 'contrato.assinado', { type: 'contract', id: c.id }, { number: c.number, contactId: c.contactId, via: 'zapsign' });
        if (c.relation === 'distrato' && c.parentId) {
          const parent = await tx.contract.findFirst({ where: { id: c.parentId, organizationId: orgId } });
          if (parent && parent.status === 'assinado') {
            await tx.contract.update({ where: { id: parent.id }, data: { status: 'arquivado' } });
            await this.event(tx, parent, 'assinado', 'arquivado', null, `Encerrado pelo distrato nº ${c.number}`);
          }
        }
      } else {
        await tx.contract.update({ where: { id: c.id }, data: { status: 'aprovado' } });
        await this.event(tx, c, 'enviado', 'aprovado', null, status === 'recusado' ? 'Assinatura recusada por signatário (ZapSign)' : 'Prazo de assinatura expirado', req.version);
        await emit(tx, orgId, 'contrato.recusado', { type: 'contract', id: c.id }, { number: c.number, motivo: status });
      }
      await this.audit.log(tx, { orgId, actorId: null, action: `contract.signature.${status}`, entityType: 'contract', entityId: c.id, changes: { externalId: doc.token, signedSha256: signedPdf ? sha(signedPdf) : null }, ip: null });
      await this.notifications.notify(tx, { orgId, userIds: [c.responsibleId, req.createdById], kind: 'assinatura', title: `Contrato nº ${c.number}: assinatura ${status === 'concluido' ? 'concluída' : status}`, body: c.title, link: `/contratos/${c.id}`, sourceType: 'contract', sourceId: c.id, dedupKey: `sig:${req.id}:${status}` });
      return { status, changed: true };
    });
  }

  async cancelSignature(a: OrgContext, reqId: string, reason: string) {
    const { req, cred } = await this.db.tenant(a, async (tx) => {
      const req = await tx.signatureRequest.findFirst({ where: { id: reqId } });
      if (!req) throw new NotFoundException('Pedido de assinatura não encontrado');
      await this.get(tx, a, req.contractId);
      if (req.status !== 'aguardando') throw new ConflictException('Só pedidos aguardando assinatura podem ser cancelados');
      return { req, cred: await this.providers.active(tx, a.orgId, 'zapsign') };
    });
    // O provedor é a autoridade: confere antes de cancelar (alguém pode ter acabado de assinar).
    const doc = await this.providers.zapsign(cred).get(req.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    if (doc.status !== 'pending') {
      await this.apply(req.organizationId, req.id, doc);
      throw new ConflictException(`O documento já está "${doc.status}" no provedor; status atualizado, nada foi cancelado.`);
    }
    await this.providers.zapsign(cred).remove(req.externalId!).catch((e) => { throw new BadGatewayException((e as Error).message); });
    return this.db.tenant(a, async (tx) => {
      await tx.signatureRequest.update({ where: { id: reqId }, data: { status: 'cancelado', statusReason: reason } });
      const c = await tx.contract.findFirst({ where: { id: req.contractId } });
      if (c?.status === 'enviado') {
        await tx.contract.update({ where: { id: c.id }, data: { status: 'aprovado' } });
        await this.event(tx, c, 'enviado', 'aprovado', a.userId, `Envio cancelado: ${reason}`, req.version);
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.signature.cancel', entityType: 'contract', entityId: req.contractId, changes: { reason, externalId: req.externalId }, ip: a.ip });
      return { status: 'cancelado' };
    });
  }

  /** Lembrete aos signatários pendentes, com intervalo mínimo e limite (sem comunicação excessiva). */
  async remind(a: OrgContext, reqId: string) {
    const r = await this.db.tenant(a, async (tx) => {
      const req = await tx.signatureRequest.findFirst({ where: { id: reqId } });
      if (!req) throw new NotFoundException('Pedido de assinatura não encontrado');
      const c = await this.get(tx, a, req.contractId);
      if (req.status !== 'aguardando') throw new ConflictException('Pedido não está aguardando assinatura');
      if (req.remindersSent >= 5) throw new ConflictException('Limite de 5 lembretes atingido para este envio');
      if (req.lastReminderAt && Date.now() - req.lastReminderAt.getTime() < 24 * 3_600_000) throw new ConflictException('Já foi enviado um lembrete nas últimas 24 horas');
      const org = await tx.organization.findFirst({ where: { id: a.orgId }, select: { name: true } });
      return { req, c, org: org?.name ?? '' };
    });
    const pending = ((r.req.signers as unknown as { name: string; email?: string; signUrl?: string; status: string }[]) ?? []).filter((s) => s.status !== 'signed' && s.email && s.signUrl);
    if (!pending.length) throw new ConflictException('Nenhum signatário pendente com link de assinatura');
    let sent = 0;
    for (const s of pending) {
      const res = await this.mail.send(s.email!, `Lembrete: assinatura pendente — ${r.org}`, `Olá, ${s.name}.\n\nO documento "Contrato nº ${r.c.number} — ${r.c.title}" aguarda sua assinatura eletrônica.\n\nAssine em: ${s.signUrl}\n\nEnviado por ${r.org}.`);
      if (res.sent) sent++;
    }
    await this.db.tenant(a, async (tx) => {
      await tx.signatureRequest.update({ where: { id: reqId }, data: { remindersSent: { increment: 1 }, lastReminderAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.signature.remind', entityType: 'contract', entityId: r.c.id, changes: { signers: pending.length, sent }, ip: a.ip });
    });
    return { sent, pending: pending.length };
  }

  /** Assinatura colhida fora da integração (papel, ICP-Brasil): exige o PDF assinado e o nível declarado. */
  async registerManual(a: OrgContext, id: string, f: Upload | undefined, b: { level: Level; signedAt: string; note?: string | null }) {
    if (!can(a.permissions, 'contratos', 'approve')) throw new ForbiddenException('Sem permissão');
    const meta = validateUpload(f);
    if (meta.mime !== 'application/pdf') throw new BadRequestException('Envie o PDF assinado');
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      if (c.status !== 'aprovado') throw new ConflictException('Registre a assinatura de um contrato aprovado (cancele envios pendentes antes)');
      const stored = await this.docs.storeSystemFile(tx, a.orgId, {
        documentId: c.documentId, title: `Contrato nº ${c.number} — assinado`, filename: meta.filename, buf: f!.buffer,
        comment: `Assinatura ${b.level} registrada manualmente em ${b.signedAt}${b.note ? ` — ${b.note}` : ''}`, contactId: c.contactId, caseId: c.caseId, processId: c.processId, contractId: c.id,
        category: 'contrato', source: 'assinatura', actorId: a.userId, createdById: a.userId,
      });
      const pdfSha = sha(f!.buffer);
      await tx.signatureRequest.create({ data: { organizationId: a.orgId, contractId: id, version: c.currentVersion, provider: 'manual', level: b.level, status: 'concluido', pdfSha256: pdfSha, signedSha256: pdfSha, createdById: a.userId, statusReason: b.note ?? null } });
      await tx.contract.update({ where: { id }, data: { status: 'assinado', sentVersion: c.currentVersion, signedVersion: c.currentVersion, signatureLevel: b.level, documentId: stored.documentId } });
      await this.event(tx, c, 'aprovado', 'assinado', a.userId, `Assinatura ${b.level} registrada manualmente (${b.signedAt})`, c.currentVersion);
      await emit(tx, a.orgId, 'contrato.assinado', { type: 'contract', id: c.id }, { number: c.number, contactId: c.contactId, via: 'manual' });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.signature.manual', entityType: 'contract', entityId: id, changes: { level: b.level, sha256: pdfSha }, ip: a.ip });
      return { status: 'assinado', documentId: stored.documentId };
    });
  }

  // ------------------------------------------------------------------
  // Parcelas a partir do contrato (14.05)
  // ------------------------------------------------------------------

  /** Prévia (confirm=false) ou criação confirmada. Reprocessar não duplica (originKey único). */
  installments(a: OrgContext, id: string, b: { confirm: boolean; accountId?: string | null; costCenterId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const c = await this.get(tx, a, id);
      if (c.status !== 'assinado') throw new ConflictException('Parcelas só são geradas de contrato assinado');
      if (!c.fees || !c.feesApprovedAt) throw new ConflictException('Contrato sem honorários aprovados');
      const f = c.fees as unknown as FeeTerms;
      const schedule: { n: number; of: number; dueDate: string; amount: string }[] = [];
      if (f.total && (f.modality === 'fixo' || f.modality === 'parcelado' || f.modality === 'misto')) {
        const n = f.modality === 'fixo' ? 1 : f.installments ?? 1;
        const first = f.firstDueDate ?? new Date().toISOString().slice(0, 10);
        splitCents(toCents(f.total), n).forEach((cents, i) => schedule.push({ n: i + 1, of: n, dueDate: addMonths(first, i), amount: fromCents(cents) }));
      }
      const success = f.modality === 'exito' || (f.modality === 'misto' && !!f.successPercent);
      const existing = await tx.finEntry.count({ where: { originKey: { startsWith: `contract:${id}:` } } });
      if (!b.confirm) return { schedule, success: success ? { percent: f.successPercent, trigger: f.successTrigger, note: 'Êxito não gera parcela: fica aguardando a confirmação do evento.' } : null, hourly: f.modality === 'hora' ? f.hourlyRate : null, alreadyGenerated: existing > 0 };
      if (!can(a.permissions, 'financeiro', 'create')) throw new ForbiddenException('Gerar contas a receber exige permissão no financeiro');
      if (b.accountId && !(await tx.finAccount.findFirst({ where: { id: b.accountId } }))) throw new NotFoundException('Conta não encontrada');
      let fee = await tx.feeAgreement.findFirst({ where: { contractId: id } });
      if (!fee) {
        fee = await tx.feeAgreement.create({ data: {
          organizationId: a.orgId, contactId: c.contactId, contractId: id, caseId: c.caseId, processId: c.processId, modality: f.modality, description: `Contrato nº ${c.number} — ${c.title}`,
          totalAmount: f.total ?? null, installments: f.installments ?? null, firstDueDate: f.firstDueDate ? new Date(f.firstDueDate) : null,
          successPercent: f.successPercent ?? null, successTrigger: f.successTrigger ?? null, successStatus: success ? 'aguardando' : null, hourlyRate: f.hourlyRate ?? null,
          financialResponsible: c.responsibleId, createdById: a.userId,
        } });
      }
      const cat = await categoryId(tx, a.orgId, a.userId, 'honorarios');
      let created = 0;
      for (const p of schedule) {
        const r = await tx.finEntry.createMany({ skipDuplicates: true, data: [{
          organizationId: a.orgId, type: 'receita', nature: 'honorario', description: `Honorários — contrato nº ${c.number} (${p.n}/${p.of})`, contactId: c.contactId, caseId: c.caseId, processId: c.processId,
          contractId: id, feeAgreementId: fee.id, categoryId: cat, accountId: b.accountId ?? null, costCenterId: b.costCenterId ?? null, competence: new Date(monthStart(p.dueDate)), dueDate: new Date(p.dueDate),
          amount: p.amount, installment: p.n, installments: p.of, groupId: fee.id, origin: 'contrato', originKey: `contract:${id}:parcela:${p.n}`, createdById: a.userId,
        }] });
        created += r.count;
      }
      await tx.contract.update({ where: { id }, data: { installmentsGeneratedAt: c.installmentsGeneratedAt ?? new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contract.installments', entityType: 'contract', entityId: id, changes: { created, skipped: schedule.length - created, feeAgreementId: fee.id }, ip: a.ip });
      return { created, skipped: schedule.length - created, feeAgreementId: fee.id };
    });
  }
}

function publicSig(r: { signers: Prisma.JsonValue } & Record<string, unknown>) {
  // Links de assinatura são pessoais: não voltam ao navegador inteiros, só se há link.
  const signers = ((r.signers as unknown as { name: string; email?: string; signUrl?: string; status: string; signedAt?: string | null }[]) ?? []).map(({ signUrl, ...s }) => ({ ...s, hasLink: !!signUrl }));
  return { ...r, signers };
}

export function validateFees(f: FeeTerms) {
  const money = (v?: string | null) => v == null || /^\d{1,12}(\.\d{1,2})?$/.test(v);
  if (!money(f.total) || !money(f.hourlyRate)) throw new BadRequestException('Valor monetário inválido (use 1234.56)');
  if (f.successPercent != null && !(Number(f.successPercent) > 0 && Number(f.successPercent) <= 100)) throw new BadRequestException('Percentual de êxito entre 0 e 100');
  if ((f.modality === 'fixo' || f.modality === 'parcelado') && !f.total) throw new BadRequestException('Informe o valor dos honorários');
  if (f.modality === 'parcelado' && !(f.installments && f.installments >= 2 && f.installments <= 120)) throw new BadRequestException('Parcelado: de 2 a 120 parcelas');
  if (f.modality === 'exito' && (!f.successPercent || !f.successTrigger)) throw new BadRequestException('Êxito: informe percentual e evento que gera o direito');
  if (f.modality === 'hora' && !f.hourlyRate) throw new BadRequestException('Informe o valor da hora');
}

/** Informações essenciais (14.01). */
export function missingEssentials(c: { kind: string; scope: string | null; signers: Prisma.JsonValue; fees: Prisma.JsonValue }, contact: { document: string | null } | null) {
  const out: string[] = [];
  if (!contact?.document) out.push('CPF/CNPJ do cliente');
  if (!c.scope?.trim() && c.kind !== 'procuracao') out.push('Objeto/escopo do contrato');
  const signers = (c.signers as unknown as Signer[]) ?? [];
  if (!signers.length) out.push('Signatários');
  if (signers.some((s) => !s.name?.trim() || !s.email)) out.push('Nome e e-mail de cada signatário');
  if (c.kind === 'honorarios' && !c.fees) out.push('Condições de honorários');
  return out;
}
