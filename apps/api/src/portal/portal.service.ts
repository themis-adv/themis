import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { randomToken, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { assertLimit } from '../common/plans';
import { visibleCases, visibleProcesses } from '../common/visibility';
import { formatCNJ } from '../common/br-docs';
import { can } from '../common/permissions';
import { NotificationsService } from '../notifications/notifications.service';

const INVITE_DAYS = 7;
const LINK_MAX_DAYS = 30;
const appUrl = () => (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');

export type Grant = { entityType: 'case' | 'process'; entityId: string };

/** Variáveis aceitas nos modelos de mensagem: texto simples, sem HTML. */
export function fillTemplate(body: string, v: Record<string, string>) {
  return body.replace(/\{([a-z]+\.[a-z]+)\}/g, (m, k: string) => v[k] ?? m);
}

/**
 * Portal do cliente — lado do escritório (16): contas de acesso, o que cada cliente vê, andamentos
 * publicados com aprovação, pedidos de documentos, mensagens e links de visão restrita.
 */
@Injectable()
export class PortalService {
  constructor(private db: DbService, private audit: AuditService, private mail: MailService, private notif: NotificationsService) {}

  // ---------------- contas ----------------

  accounts(a: OrgContext, contactId?: string) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.portalAccount.findMany({ where: contactId ? { contactId } : {}, orderBy: { createdAt: 'desc' }, omit: { passwordHash: true } });
      const [contacts, grants] = await Promise.all([
        tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, name: true } }),
        tx.portalGrant.findMany({ where: { accountId: { in: rows.map((r) => r.id) } } }),
      ]);
      return rows.map((r) => ({ ...r, contactName: contacts.find((c) => c.id === r.contactId)?.name, grants: grants.filter((g) => g.accountId === r.id) }));
    });
  }

  /** Só se autoriza o que é do próprio cliente: caso em que é cliente/parte, processo em que é parte ou do seu caso. */
  private async checkGrants(tx: Tx, a: OrgContext, contactId: string, grants: Grant[]) {
    for (const g of grants) {
      if (g.entityType === 'case') {
        const c = await tx.case.findFirst({ where: { AND: [{ id: g.entityId }, await visibleCases(tx, a)] }, select: { clientId: true, id: true } });
        if (!c) throw new NotFoundException('Caso não encontrado');
        const party = c.clientId === contactId || !!(await tx.caseParty.findFirst({ where: { caseId: c.id, contactId } }));
        if (!party) throw new BadRequestException('O contato não é cliente nem parte deste caso');
      } else {
        const p = await tx.legalProcess.findFirst({ where: { AND: [{ id: g.entityId }, await visibleProcesses(tx, a)] }, select: { id: true, caseId: true } });
        if (!p) throw new NotFoundException('Processo não encontrado');
        const party = !!(await tx.processParty.findFirst({ where: { processId: p.id, contactId } })) || (!!p.caseId && !!(await tx.case.findFirst({ where: { id: p.caseId, clientId: contactId } })));
        if (!party) throw new BadRequestException('O contato não é parte deste processo nem cliente do caso vinculado');
      }
    }
  }

  async invite(a: OrgContext, b: { contactId: string; grants: Grant[] }) {
    const token = randomToken(32);
    const r = await this.db.tenant(a, async (tx) => {
      const c = await tx.contact.findFirst({ where: { id: b.contactId, mergedIntoId: null } });
      if (!c) throw new NotFoundException('Contato não encontrado');
      if (c.anonymizedAt) throw new ConflictException('Contato anonimizado');
      if (!c.email) throw new BadRequestException('Cadastre o e-mail do contato antes de convidar');
      await this.checkGrants(tx, a, c.id, b.grants);
      let acc = await tx.portalAccount.findFirst({ where: { contactId: c.id } });
      if (acc?.status === 'ativo') throw new ConflictException('Este cliente já tem acesso ativo ao portal');
      if (!acc) {
        await assertLimit(tx, a.orgId, 'portalAccounts');
        acc = await tx.portalAccount.create({ data: { organizationId: a.orgId, contactId: c.id, email: c.email.toLowerCase(), createdById: a.userId } });
      } else acc = await tx.portalAccount.update({ where: { id: acc.id }, data: { email: c.email.toLowerCase(), status: 'convidado' } });
      await tx.portalToken.updateMany({ where: { accountId: acc.id, kind: 'convite', usedAt: null }, data: { usedAt: new Date() } });
      await tx.portalToken.create({ data: { organizationId: a.orgId, accountId: acc.id, kind: 'convite', tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) } });
      for (const g of b.grants) await tx.portalGrant.upsert({ where: { accountId_entityType_entityId: { accountId: acc.id, ...g } }, create: { organizationId: a.orgId, accountId: acc.id, ...g, createdById: a.userId }, update: {} });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.invited', entityType: 'contact', entityId: c.id, changes: { accountId: acc.id, grants: b.grants }, ip: a.ip });
      return { acc, email: c.email, name: c.name, org: org.name };
    });
    await this.mail.send(r.email, `${r.org}: acesso ao portal do cliente`,
      `Olá, ${r.name}.\n\n${r.org} liberou para você o acesso ao portal do cliente, onde é possível acompanhar seus processos, enviar documentos e trocar mensagens com o escritório.\n\nCrie sua senha pelo link abaixo (válido por ${INVITE_DAYS} dias):\n${appUrl()}/portal/convite?token=${token}\n\nSe você não esperava este convite, ignore este e-mail.`);
    return { id: r.acc.id, status: r.acc.status, email: r.email };
  }

  setGrants(a: OrgContext, accountId: string, grants: Grant[]) {
    return this.db.tenant(a, async (tx) => {
      const acc = await tx.portalAccount.findFirst({ where: { id: accountId } });
      if (!acc) throw new NotFoundException('Conta não encontrada');
      await this.checkGrants(tx, a, acc.contactId, grants);
      const before = await tx.portalGrant.findMany({ where: { accountId } });
      const keep = new Set(grants.map((g) => `${g.entityType}:${g.entityId}`));
      await tx.portalGrant.deleteMany({ where: { id: { in: before.filter((g) => !keep.has(`${g.entityType}:${g.entityId}`)).map((g) => g.id) } } });
      for (const g of grants) await tx.portalGrant.upsert({ where: { accountId_entityType_entityId: { accountId, ...g } }, create: { organizationId: a.orgId, accountId, ...g, createdById: a.userId }, update: {} });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.grants', entityType: 'contact', entityId: acc.contactId, changes: { antes: before.map((g) => `${g.entityType}:${g.entityId}`), depois: [...keep] }, ip: a.ip });
      return { ok: true, grants };
    });
  }

  /** Suspender encerra as sessões na hora; reativar só volta a "ativo" se a senha já tiver sido criada. */
  setStatus(a: OrgContext, accountId: string, active: boolean, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const acc = await tx.portalAccount.findFirst({ where: { id: accountId } });
      if (!acc) throw new NotFoundException('Conta não encontrada');
      const status = active ? (acc.passwordHash ? 'ativo' : 'convidado') : 'suspenso';
      await tx.portalAccount.update({ where: { id: accountId }, data: { status } });
      if (!active) await tx.portalSession.updateMany({ where: { accountId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: active ? 'portal.reactivated' : 'portal.suspended', entityType: 'contact', entityId: acc.contactId, changes: { reason }, ip: a.ip });
      return { status };
    });
  }

  // ---------------- andamentos publicados (16.03) ----------------

  private async assertTarget(tx: Tx, a: OrgContext, l: { caseId?: string | null; processId?: string | null }) {
    if (!l.caseId && !l.processId) throw new BadRequestException('Informe o caso ou o processo');
    if (l.processId && !(await tx.legalProcess.findFirst({ where: { AND: [{ id: l.processId }, await visibleProcesses(tx, a)] }, select: { id: true } }))) throw new NotFoundException('Processo não encontrado');
    if (l.caseId && !(await tx.case.findFirst({ where: { AND: [{ id: l.caseId }, await visibleCases(tx, a)] }, select: { id: true } }))) throw new NotFoundException('Caso não encontrado');
  }

  updates(a: OrgContext, q: { caseId?: string; processId?: string; status?: string }) {
    return this.db.tenant(a, async (tx) => {
      await this.assertTarget(tx, a, q);
      return tx.portalUpdate.findMany({ where: { ...(q.processId ? { processId: q.processId } : { caseId: q.caseId }), ...(q.status ? { status: q.status } : {}) }, orderBy: { createdAt: 'desc' } });
    });
  }

  /** Rascunho: o texto é escrito (ou trazido da IA) e revisado pela pessoa; nada é publicado sozinho. */
  createUpdate(a: OrgContext, b: { caseId?: string | null; processId?: string | null; sourceType: 'movement' | 'publication' | 'manual'; sourceId?: string | null; title: string; body: string; aiAnalysisId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      await this.assertTarget(tx, a, b);
      if (b.sourceType === 'movement' && !(await tx.processMovement.findFirst({ where: { id: b.sourceId ?? undefined, processId: b.processId ?? undefined } }))) throw new BadRequestException('Andamento de origem inválido');
      if (b.sourceType === 'publication' && !(await tx.publication.findFirst({ where: { id: b.sourceId ?? undefined } }))) throw new BadRequestException('Publicação de origem inválida');
      const u = await tx.portalUpdate.create({ data: { organizationId: a.orgId, caseId: b.caseId ?? null, processId: b.processId ?? null, sourceType: b.sourceType, sourceId: b.sourceId ?? null, title: b.title, body: b.body, aiAnalysisId: b.aiAnalysisId ?? null, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.update_drafted', entityType: 'portal_update', entityId: u.id, changes: { sourceType: b.sourceType, sourceId: b.sourceId, ai: !!b.aiAnalysisId }, ip: a.ip });
      return u;
    });
  }

  editUpdate(a: OrgContext, id: string, b: { title?: string; body?: string }) {
    return this.db.tenant(a, async (tx) => {
      const u = await tx.portalUpdate.findFirst({ where: { id } });
      if (!u) throw new NotFoundException('Andamento não encontrado');
      await this.assertTarget(tx, a, u);
      if (u.status !== 'rascunho') throw new ConflictException('Só rascunhos podem ser editados; retire o publicado e crie outro');
      return tx.portalUpdate.update({ where: { id }, data: b });
    });
  }

  /** Publicar exige permissão de aprovação e fica registrado (quem aprovou e quando). */
  publishUpdate(a: OrgContext, id: string) {
    if (!can(a.permissions, 'portal', 'approve')) throw new ForbiddenException('Publicar para o cliente exige permissão de aprovação no portal');
    return this.db.tenant(a, async (tx) => {
      const u = await tx.portalUpdate.findFirst({ where: { id } });
      if (!u) throw new NotFoundException('Andamento não encontrado');
      await this.assertTarget(tx, a, u);
      if (u.status !== 'rascunho') throw new ConflictException('Este andamento não está em rascunho');
      const y = await tx.portalUpdate.update({ where: { id }, data: { status: 'publicado', approvedById: a.userId, publishedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.update_published', entityType: 'portal_update', entityId: id, changes: { title: u.title, body: u.body }, ip: a.ip });
      return y;
    });
  }

  withdrawUpdate(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const u = await tx.portalUpdate.findFirst({ where: { id } });
      if (!u) throw new NotFoundException('Andamento não encontrado');
      await this.assertTarget(tx, a, u);
      if (u.status !== 'publicado') throw new ConflictException('Só andamentos publicados podem ser retirados');
      const y = await tx.portalUpdate.update({ where: { id }, data: { status: 'retirado', withdrawnAt: new Date(), withdrawReason: reason } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.update_withdrawn', entityType: 'portal_update', entityId: id, changes: { reason }, ip: a.ip });
      return y;
    });
  }

  // ---------------- pedidos de documento (16.04) ----------------

  requests(a: OrgContext, q: { contactId?: string; status?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.docRequest.findMany({ where: { ...(q.contactId ? { contactId: q.contactId } : {}), ...(q.status ? { status: q.status } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const contacts = await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.contactId) } }, select: { id: true, name: true } });
      return rows.map((r) => ({ ...r, contactName: contacts.find((c) => c.id === r.contactId)?.name }));
    });
  }

  async createRequest(a: OrgContext, b: { contactId: string; caseId?: string | null; processId?: string | null; title: string; description?: string | null; dueDate?: string | null; notify?: boolean }) {
    const r = await this.db.tenant(a, async (tx) => {
      const c = await tx.contact.findFirst({ where: { id: b.contactId, mergedIntoId: null } });
      if (!c) throw new NotFoundException('Contato não encontrado');
      if (b.caseId || b.processId) await this.assertTarget(tx, a, b);
      const req = await tx.docRequest.create({ data: { organizationId: a.orgId, contactId: c.id, caseId: b.caseId ?? null, processId: b.processId ?? null, title: b.title, description: b.description ?? null, dueDate: b.dueDate ? new Date(b.dueDate) : null, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.request_created', entityType: 'doc_request', entityId: req.id, changes: { contactId: c.id, title: b.title }, ip: a.ip });
      const acc = await tx.portalAccount.findFirst({ where: { contactId: c.id, status: 'ativo' } });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } });
      return { req, acc, contact: c, org: org.name };
    });
    if (b.notify !== false && r.acc && r.contact.email && !r.contact.messagingOptOut) {
      await this.mail.send(r.contact.email, `${r.org}: documento solicitado`, `Olá, ${r.contact.name}.\n\n${r.org} solicitou o envio de: ${b.title}${b.description ? `\n\n${b.description}` : ''}${b.dueDate ? `\n\nPrazo: ${b.dueDate.split('-').reverse().join('/')}` : ''}\n\nEnvie pelo portal: ${appUrl()}/portal`).catch(() => undefined);
    }
    return { ...r.req, portal: !!r.acc };
  }

  /** Aceitar associa o arquivo à ficha (vira documento comum); recusar exige motivo e reabre o pedido. */
  reviewRequest(a: OrgContext, id: string, b: { decision: 'aceitar' | 'recusar' | 'cancelar'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.docRequest.findFirst({ where: { id } });
      if (!r) throw new NotFoundException('Pedido não encontrado');
      if (b.decision === 'cancelar') {
        if (!['aberto', 'enviado'].includes(r.status)) throw new ConflictException('Pedido já encerrado');
      } else if (r.status !== 'enviado') throw new ConflictException('O cliente ainda não enviou o arquivo');
      if (b.decision !== 'aceitar' && !b.note?.trim()) throw new BadRequestException('Informe o motivo');
      const status = b.decision === 'aceitar' ? 'aceito' : b.decision === 'recusar' ? 'aberto' : 'cancelado';
      if (b.decision === 'aceitar' && r.documentId) {
        const v = await tx.documentVersion.findFirst({ where: { documentId: r.documentId }, orderBy: { version: 'desc' } });
        if (v?.scanStatus === 'infectado') throw new ConflictException('Arquivo marcado como infectado');
        await tx.document.update({ where: { id: r.documentId }, data: { tags: { push: 'validado' } } });
      }
      const y = await tx.docRequest.update({ where: { id }, data: { status, reviewNote: b.note ?? null, reviewedById: a.userId, reviewedAt: new Date(), ...(b.decision === 'recusar' ? { documentId: null } : {}) } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `portal.request_${b.decision}`, entityType: 'doc_request', entityId: id, changes: { note: b.note ?? null, documentId: r.documentId }, ip: a.ip });
      return y;
    });
  }

  // ---------------- mensagens (16.05) ----------------

  thread(a: OrgContext, contactId: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.contact.findFirst({ where: { id: contactId }, select: { id: true, name: true, email: true, messagingOptOut: true, consentNotes: true, anonymizedAt: true } });
      if (!c) throw new NotFoundException('Contato não encontrado');
      const [rows, acc] = await Promise.all([
        tx.message.findMany({ where: { contactId }, orderBy: { createdAt: 'asc' }, take: 500 }),
        tx.portalAccount.findFirst({ where: { contactId }, select: { status: true } }),
      ]);
      return { contact: c, portal: acc?.status ?? null, rows, channels: { portal: acc?.status === 'ativo', email: !!c.email && !c.messagingOptOut && !!c.consentNotes?.trim() && !c.anonymizedAt } };
    });
  }

  /**
   * Envio: portal (fica no portal; "lida" quando o cliente abre) ou e-mail (só com base legal registrada
   * no contato e sem oposição). "Enviada" = aceita pelo servidor de e-mail; não significa lida.
   */
  async send(a: OrgContext, b: { contactId: string; channel: 'portal' | 'email'; subject?: string | null; body?: string | null; templateId?: string | null; caseId?: string | null; processId?: string | null }) {
    const prep = await this.db.tenant(a, async (tx) => {
      const c = await tx.contact.findFirst({ where: { id: b.contactId, mergedIntoId: null } });
      if (!c || c.anonymizedAt) throw new NotFoundException('Contato não encontrado');
      if (b.caseId || b.processId) await this.assertTarget(tx, a, b);
      let subject = b.subject ?? null, body = b.body ?? '';
      if (b.templateId) {
        const t = await tx.messageTemplate.findFirst({ where: { id: b.templateId, active: true } });
        if (!t) throw new NotFoundException('Modelo não encontrado');
        const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } });
        const p = b.processId ? await tx.legalProcess.findFirst({ where: { id: b.processId }, select: { cnj: true, nonCnjNumber: true } }) : null;
        const v = { 'cliente.nome': c.name, 'escritorio.nome': org.name, 'processo.numero': p ? (p.cnj ? formatCNJ(p.cnj) : p.nonCnjNumber ?? '') : '', 'advogado.nome': a.name };
        subject = fillTemplate(t.subject ?? subject ?? '', v) || null;
        body = fillTemplate(body.trim() ? body : t.body, v);
      }
      if (!body.trim()) throw new BadRequestException('Escreva a mensagem');
      if (b.channel === 'portal' && !(await tx.portalAccount.findFirst({ where: { contactId: c.id, status: 'ativo' } }))) throw new BadRequestException('O cliente não tem acesso ativo ao portal');
      if (b.channel === 'email') {
        if (!c.email) throw new BadRequestException('Contato sem e-mail');
        if (c.messagingOptOut) throw new BadRequestException('O contato pediu para não receber mensagens por e-mail');
        if (!c.consentNotes?.trim()) throw new BadRequestException('Registre a base legal/consentimento no cadastro do contato antes de enviar e-mail');
      }
      const m = await tx.message.create({ data: { organizationId: a.orgId, contactId: c.id, caseId: b.caseId ?? null, processId: b.processId ?? null, direction: 'saida', channel: b.channel, subject, body, templateId: b.templateId ?? null, authorId: a.userId, status: b.channel === 'portal' ? 'enviada' : 'pendente', sentAt: b.channel === 'portal' ? new Date() : null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'message.sent', entityType: 'contact', entityId: c.id, changes: { messageId: m.id, channel: b.channel }, ip: a.ip });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } });
      return { m, email: c.email, org: org.name };
    });
    if (b.channel === 'portal') {
      if (prep.email) await this.mail.send(prep.email, `${prep.org}: nova mensagem no portal`, `Você tem uma nova mensagem de ${prep.org} no portal do cliente.\n\nAcesse: ${appUrl()}/portal`).catch(() => undefined);
      return prep.m;
    }
    let status = 'enviada', error: string | null = null;
    try {
      const r = await this.mail.send(prep.email!, prep.m.subject ?? `${prep.org}`, `${prep.m.body}\n\n—\n${prep.org}`);
      if (!r.sent) { status = 'falhou'; error = 'Servidor de e-mail não configurado'; }
    } catch (e) { status = 'falhou'; error = (e as Error).message.slice(0, 300); }
    return this.db.tenant(a, (tx) => tx.message.update({ where: { id: prep.m.id }, data: { status, error, sentAt: status === 'enviada' ? new Date() : null } }));
  }

  templates(a: OrgContext) { return this.db.tenant(a, (tx) => tx.messageTemplate.findMany({ orderBy: { name: 'asc' } })); }

  saveTemplate(a: OrgContext, id: string | null, b: { name: string; channel: 'portal' | 'email'; subject?: string | null; body: string; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      if (await tx.messageTemplate.findFirst({ where: { name: b.name, ...(id ? { id: { not: id } } : {}) } })) throw new ConflictException('Já existe modelo com este nome');
      const data = { name: b.name, channel: b.channel, subject: b.subject ?? null, body: b.body, active: b.active ?? true };
      const t = id ? await tx.messageTemplate.update({ where: { id }, data }) : await tx.messageTemplate.create({ data: { ...data, organizationId: a.orgId, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'message.template_saved', entityType: 'message_template', entityId: t.id, changes: data, ip: a.ip });
      return t;
    });
  }

  // ---------------- link de visão restrita (16.02) ----------------

  links(a: OrgContext, q: { caseId?: string; processId?: string }) {
    return this.db.tenant(a, async (tx) => {
      await this.assertTarget(tx, a, q);
      const rows = await tx.caseShareLink.findMany({ where: q.processId ? { processId: q.processId } : { caseId: q.caseId }, orderBy: { createdAt: 'desc' }, omit: { tokenHash: true } });
      return rows.map((r) => ({ ...r, state: r.revokedAt ? 'revogado' : r.expiresAt < new Date() ? 'expirado' : 'ativo' }));
    });
  }

  createLink(a: OrgContext, b: { caseId?: string | null; processId?: string | null; expiresInDays: number; sections: { status: boolean; updates: boolean; events: boolean; documentIds: string[] } }) {
    if (b.expiresInDays > LINK_MAX_DAYS) throw new BadRequestException(`Validade máxima: ${LINK_MAX_DAYS} dias`);
    const token = randomToken(32);
    return this.db.tenant(a, async (tx) => {
      await this.assertTarget(tx, a, b);
      if (b.sections.documentIds.length) {
        const ok = await tx.document.count({ where: { id: { in: b.sections.documentIds }, clientVisible: true, restricted: false, status: 'ativo', OR: [b.processId ? { processId: b.processId } : {}, b.caseId ? { caseId: b.caseId } : {}].filter((x) => Object.keys(x).length) } });
        if (ok !== new Set(b.sections.documentIds).size) throw new BadRequestException('Só documentos marcados como visíveis ao cliente e ligados a este caso/processo podem entrar no link');
      }
      const l = await tx.caseShareLink.create({ data: { organizationId: a.orgId, caseId: b.caseId ?? null, processId: b.processId ?? null, tokenHash: sha256(token), sections: b.sections, expiresAt: new Date(Date.now() + b.expiresInDays * 86_400_000), createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.link_created', entityType: b.processId ? 'process' : 'case', entityId: (b.processId ?? b.caseId)!, changes: { linkId: l.id, sections: b.sections, expiresAt: l.expiresAt }, ip: a.ip });
      return { id: l.id, url: `${appUrl()}/acompanhamento/${token}`, expiresAt: l.expiresAt };
    });
  }

  revokeLink(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.caseShareLink.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!r.count) throw new NotFoundException('Link não encontrado ou já revogado');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'portal.link_revoked', entityType: 'case_link', entityId: id, changes: {}, ip: a.ip });
      return { ok: true };
    });
  }
}
