import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { getFile, putFile, Upload, validateUpload } from '../attachments/storage';
import { AuditService } from '../common/audit.service';
import { PortalContext } from '../common/auth-context';
import { formatCNJ } from '../common/br-docs';
import { randomToken, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { emit } from '../common/events';
import { MailService } from '../common/mail.service';
import { scan } from '../documents/antivirus';
import { toPdf } from '../documents/render';
import { NotificationsService } from '../notifications/notifications.service';

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 } as const;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const SESSION_MS = 12 * 3_600_000;
const RESET_MS = 30 * 60_000;
/** O portal não tem usuário interno: o contexto de banco usa um id nulo, e o RLS continua restrito ao escritório. */
const NIL = '00000000-0000-0000-0000-000000000000';
const appUrl = () => (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const dummy = argonHash('themis-portal-dummy-password', ARGON);

export type ClientInfo = { ip: string | null; ua?: string | null };

/**
 * Portal do cliente — lado do cliente (16.01). Tudo é filtrado pelo escritório (RLS) e pelo que foi
 * liberado à conta (PortalGrant). Nunca mostra notas internas, prazos, tarefas nem documentos não liberados.
 */
@Injectable()
export class PortalClientService {
  constructor(private db: DbService, private audit: AuditService, private mail: MailService, private notif: NotificationsService) {}

  private tx<T>(p: { orgId: string }, fn: (tx: Tx) => Promise<T>) { return this.db.tenant({ orgId: p.orgId, userId: NIL }, fn); }

  // ---------------- acesso ----------------

  private async newSession(tx: Tx, acc: { id: string; organizationId: string }, c: ClientInfo) {
    const token = randomToken(32);
    await tx.portalSession.create({ data: { organizationId: acc.organizationId, accountId: acc.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_MS), ip: c.ip } });
    return token;
  }

  async acceptInvite(token: string, password: string, c: ClientInfo) {
    const passwordHash = await argonHash(password, ARGON);
    return this.db.system(async (tx) => {
      const t = await tx.portalToken.findUnique({ where: { tokenHash: sha256(token) } });
      if (!t || t.usedAt || t.expiresAt < new Date() || !['convite', 'redefinir'].includes(t.kind)) throw new BadRequestException('Link inválido ou expirado');
      const claimed = await tx.portalToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
      if (!claimed.count) throw new BadRequestException('Link já utilizado');
      const acc = await tx.portalAccount.findFirst({ where: { id: t.accountId, organizationId: t.organizationId } });
      if (!acc || acc.status === 'suspenso') throw new BadRequestException('Acesso suspenso pelo escritório');
      await tx.portalAccount.update({ where: { id: acc.id }, data: { passwordHash, status: 'ativo', failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
      await tx.portalSession.updateMany({ where: { accountId: acc.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(tx, { orgId: acc.organizationId, actorId: null, action: t.kind === 'convite' ? 'portal.invite_accepted' : 'portal.password_reset', entityType: 'contact', entityId: acc.contactId, changes: { accountId: acc.id }, ip: c.ip });
      return { token: await this.newSession(tx, acc, c) };
    });
  }

  /**
   * Login por e-mail. Se o mesmo e-mail tiver acesso em mais de um escritório, devolve a lista para
   * escolha (só nomes, depois de a senha conferir). Erros são genéricos para não revelar contas.
   */
  async login(emailRaw: string, password: string, orgId: string | null, c: ClientInfo) {
    const email = emailRaw.trim().toLowerCase();
    const accs = await this.db.system((tx) => tx.portalAccount.findMany({ where: { email, status: 'ativo', passwordHash: { not: null }, ...(orgId ? { organizationId: orgId } : {}) } }));
    if (!accs.length) { await argonVerify(await dummy, password).catch(() => false); throw new UnauthorizedException('E-mail ou senha inválidos'); }
    const ok: typeof accs = [];
    for (const acc of accs) {
      if (acc.lockedUntil && acc.lockedUntil > new Date()) continue;
      if (await argonVerify(acc.passwordHash!, password).catch(() => false)) ok.push(acc);
      else await this.db.system(async (tx) => {
        const failed = acc.failedLogins + 1;
        await tx.portalAccount.update({ where: { id: acc.id }, data: { failedLogins: failed >= MAX_FAILED ? 0 : failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null } });
        if (failed >= MAX_FAILED) await this.audit.log(tx, { orgId: acc.organizationId, actorId: null, action: 'portal.locked', entityType: 'contact', entityId: acc.contactId, changes: {}, ip: c.ip });
      });
    }
    if (!ok.length) {
      if (accs.every((a) => a.lockedUntil && a.lockedUntil > new Date())) throw new UnauthorizedException('Acesso bloqueado temporariamente após várias tentativas. Tente em 15 minutos.');
      throw new UnauthorizedException('E-mail ou senha inválidos');
    }
    if (ok.length > 1) {
      const orgs = await this.db.system((tx) => tx.organization.findMany({ where: { id: { in: ok.map((a) => a.organizationId) } }, select: { id: true, name: true } }));
      return { chooseOrg: orgs };
    }
    const acc = ok[0]!;
    const token = await this.db.system(async (tx) => {
      await tx.portalAccount.update({ where: { id: acc.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
      await this.audit.log(tx, { orgId: acc.organizationId, actorId: null, action: 'portal.login', entityType: 'contact', entityId: acc.contactId, changes: { accountId: acc.id }, ip: c.ip });
      return this.newSession(tx, acc, c);
    });
    return { token };
  }

  logout(p: PortalContext) {
    return this.tx(p, (tx) => tx.portalSession.updateMany({ where: { id: p.sessionId }, data: { revokedAt: new Date() } })).then(() => ({ ok: true }));
  }

  /** Resposta sempre igual, exista ou não a conta. */
  async forgot(emailRaw: string) {
    const email = emailRaw.trim().toLowerCase();
    const accs = await this.db.system((tx) => tx.portalAccount.findMany({ where: { email, status: 'ativo' } }));
    for (const acc of accs) {
      const token = randomToken(32);
      const org = await this.db.system(async (tx) => {
        await tx.portalToken.create({ data: { organizationId: acc.organizationId, accountId: acc.id, kind: 'redefinir', tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_MS) } });
        return tx.organization.findUniqueOrThrow({ where: { id: acc.organizationId }, select: { name: true } });
      });
      await this.mail.send(email, `${org.name}: redefinição de senha do portal`, `Para criar uma nova senha do portal do cliente de ${org.name}, acesse:\n${appUrl()}/portal/convite?token=${token}\n\nO link vale 30 minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail.`).catch(() => undefined);
    }
    return { ok: true };
  }

  // ---------------- o que o cliente vê ----------------

  /** Casos e processos liberados à conta. Um caso liberado inclui os processos dele. */
  private async scope(tx: Tx, p: PortalContext) {
    const grants = await tx.portalGrant.findMany({ where: { accountId: p.accountId } });
    const caseIds = grants.filter((g) => g.entityType === 'case').map((g) => g.entityId);
    const direct = grants.filter((g) => g.entityType === 'process').map((g) => g.entityId);
    const viaCase = caseIds.length ? (await tx.legalProcess.findMany({ where: { caseId: { in: caseIds } }, select: { id: true } })).map((x) => x.id) : [];
    return { caseIds, processIds: [...new Set([...direct, ...viaCase])] };
  }

  async me(p: PortalContext) {
    return this.tx(p, async (tx) => {
      const [c, org] = await Promise.all([
        tx.contact.findFirstOrThrow({ where: { id: p.contactId }, select: { name: true } }),
        tx.organization.findUniqueOrThrow({ where: { id: p.orgId }, select: { name: true } }),
      ]);
      return { name: c.name, email: p.email, organization: org.name };
    });
  }

  home(p: PortalContext) {
    return this.tx(p, async (tx) => {
      const s = await this.scope(tx, p);
      const [cases, processes, unread, openRequests] = await Promise.all([
        tx.case.findMany({ where: { id: { in: s.caseIds } }, select: { id: true, number: true, title: true, status: true } }),
        tx.legalProcess.findMany({ where: { id: { in: s.processIds } }, select: { id: true, cnj: true, nonCnjNumber: true, className: true, court: true, status: true, caseId: true } }),
        tx.message.count({ where: { contactId: p.contactId, direction: 'saida', channel: 'portal', readAt: null } }),
        tx.docRequest.count({ where: { contactId: p.contactId, status: 'aberto' } }),
      ]);
      const last = await tx.portalUpdate.findMany({ where: { status: 'publicado', OR: [{ processId: { in: s.processIds } }, { caseId: { in: s.caseIds } }] }, orderBy: { publishedAt: 'desc' }, take: 5, select: { id: true, title: true, body: true, publishedAt: true, processId: true, caseId: true } });
      return { cases, processes: processes.map((x) => ({ ...x, number: x.cnj ? formatCNJ(x.cnj) : x.nonCnjNumber })), unreadMessages: unread, openRequests, lastUpdates: last };
    });
  }

  process(p: PortalContext, id: string) {
    return this.tx(p, async (tx) => {
      const s = await this.scope(tx, p);
      if (!s.processIds.includes(id)) throw new NotFoundException('Processo não encontrado');
      const x = await tx.legalProcess.findFirstOrThrow({ where: { id }, select: { id: true, cnj: true, nonCnjNumber: true, className: true, court: true, status: true, caseId: true } });
      const [updates, events, documents] = await Promise.all([
        tx.portalUpdate.findMany({ where: { status: 'publicado', OR: [{ processId: id }, ...(x.caseId ? [{ caseId: x.caseId, processId: null }] : [])] }, orderBy: { publishedAt: 'desc' }, select: { id: true, title: true, body: true, publishedAt: true } }),
        tx.event.findMany({ where: { processId: id, status: 'agendado', startsAt: { gte: new Date() }, type: { in: ['audiencia', 'pericia'] } }, orderBy: { startsAt: 'asc' }, select: { id: true, type: true, title: true, startsAt: true, location: true, link: true, modality: true } }),
        this.docs(tx, p, s, { processId: id }),
      ]);
      return { process: { ...x, number: x.cnj ? formatCNJ(x.cnj) : x.nonCnjNumber }, updates, events, documents };
    });
  }

  private async docs(tx: Tx, p: PortalContext, s: { caseIds: string[]; processIds: string[] }, only?: { processId?: string }) {
    const rows = await tx.document.findMany({
      where: {
        status: 'ativo', clientVisible: true, restricted: false, NOT: { kind: 'minuta', reviewStatus: { not: 'revisada' } },
        OR: only?.processId ? [{ processId: only.processId }] : [{ processId: { in: s.processIds } }, { caseId: { in: s.caseIds } }, { contactId: p.contactId }],
      },
      orderBy: { updatedAt: 'desc' }, take: 200, select: { id: true, title: true, category: true, updatedAt: true, processId: true, caseId: true },
    });
    return rows;
  }

  documents(p: PortalContext) { return this.tx(p, async (tx) => this.docs(tx, p, await this.scope(tx, p))); }

  async download(p: PortalContext, id: string) {
    const r = await this.tx(p, async (tx) => {
      const ok = (await this.docs(tx, p, await this.scope(tx, p))).some((d) => d.id === id);
      if (!ok) throw new NotFoundException('Documento indisponível');
      const d = await tx.document.findFirstOrThrow({ where: { id } });
      const v = await tx.documentVersion.findFirst({ where: { documentId: id, version: d.currentVersion } });
      if (!v || v.scanStatus === 'infectado') throw new NotFoundException('Documento indisponível');
      const org = await tx.organization.findFirstOrThrow({ where: { id: p.orgId }, select: { name: true, documentFooter: true } });
      await this.audit.log(tx, { orgId: p.orgId, actorId: null, action: 'portal.download', entityType: 'document', entityId: id, changes: { accountId: p.accountId }, ip: p.ip });
      return { d, v, org };
    });
    if (r.v.html !== null) return { filename: `${r.d.title}.pdf`, mime: 'application/pdf', data: await toPdf(r.v.html, { title: r.d.title, header: r.org.name, footer: r.org.documentFooter }) };
    return { filename: r.v.filename ?? r.d.title, mime: r.v.mime ?? 'application/octet-stream', data: await getFile(r.v.storageKey!) };
  }

  // ---------------- pedidos de documento ----------------

  requests(p: PortalContext) {
    return this.tx(p, (tx) => tx.docRequest.findMany({ where: { contactId: p.contactId, status: { not: 'cancelado' } }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, description: true, dueDate: true, status: true, reviewNote: true, createdAt: true } }));
  }

  /** O arquivo passa pelo antivírus, vira documento de origem "cliente" (não visível a terceiros) e aguarda a conferência do escritório. */
  async upload(p: PortalContext, requestId: string, f: Upload | undefined) {
    const req = await this.tx(p, (tx) => tx.docRequest.findFirst({ where: { id: requestId, contactId: p.contactId } }));
    if (!req) throw new NotFoundException('Pedido não encontrado');
    if (req.status !== 'aberto') throw new ConflictException('Este pedido não aguarda envio');
    const m = validateUpload(f);
    let r;
    try { r = await scan(f!.buffer); } catch (e) { throw new ServiceUnavailableException(`${(e as Error).message}. Tente novamente mais tarde.`); }
    if (r.status === 'infectado') throw new UnprocessableEntityException('Arquivo recusado pelo antivírus');
    const { key, sha256: hash } = await putFile(p.orgId, f!.buffer);
    return this.tx(p, async (tx) => {
      const claimed = await tx.docRequest.updateMany({ where: { id: requestId, status: 'aberto' }, data: { status: 'enviado' } });
      if (!claimed.count) throw new ConflictException('Este pedido não aguarda envio');
      const d = await tx.document.create({ data: {
        organizationId: p.orgId, title: `${req.title} — ${m.filename.replace(/\.[^.]+$/, '')}`.slice(0, 200), category: 'documento_pessoal', contactId: p.contactId, caseId: req.caseId, processId: req.processId,
        source: 'cliente', createdById: req.createdById, tags: ['enviado_pelo_cliente'],
        versions: { create: { organizationId: p.orgId, version: 1, filename: m.filename, mime: m.mime, size: f!.size, sha256: hash, storageKey: key, scanStatus: r.status, comment: 'Enviado pelo cliente no portal', createdById: null } },
      } });
      await tx.docRequest.update({ where: { id: requestId }, data: { documentId: d.id } });
      await this.audit.log(tx, { orgId: p.orgId, actorId: null, action: 'portal.client_upload', entityType: 'document', entityId: d.id, changes: { requestId, filename: m.filename, sha256: hash, accountId: p.accountId }, ip: p.ip });
      await emit(tx, p.orgId, 'portal.documento_enviado', { type: 'document', id: d.id }, { requestId, contactId: p.contactId, processId: req.processId, caseId: req.caseId });
      await this.notif.notify(tx, { orgId: p.orgId, userIds: [req.createdById], kind: 'documento_cliente', title: 'Cliente enviou documento pedido', body: `${req.title}: ${m.filename}`, link: `/documentos/${d.id}`, sourceType: 'document', sourceId: d.id });
      return { ok: true, filename: m.filename, scan: r.status };
    });
  }

  // ---------------- mensagens ----------------

  /** Abrir a conversa marca como lidas as mensagens do escritório (só aqui há confirmação de leitura). */
  messages(p: PortalContext) {
    return this.tx(p, async (tx) => {
      await tx.message.updateMany({ where: { contactId: p.contactId, direction: 'saida', channel: 'portal', readAt: null, status: 'enviada' }, data: { readAt: new Date() } });
      return tx.message.findMany({ where: { contactId: p.contactId, channel: 'portal' }, orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, direction: true, subject: true, body: true, createdAt: true, readAt: true } });
    });
  }

  sendMessage(p: PortalContext, b: { body: string; processId?: string | null }) {
    return this.tx(p, async (tx) => {
      const s = await this.scope(tx, p);
      if (b.processId && !s.processIds.includes(b.processId)) throw new NotFoundException('Processo não encontrado');
      const m = await tx.message.create({ data: { organizationId: p.orgId, contactId: p.contactId, processId: b.processId ?? null, direction: 'entrada', channel: 'portal', body: b.body, status: 'recebida', portalAccountId: p.accountId } });
      await emit(tx, p.orgId, 'portal.mensagem_recebida', { type: 'contact', id: p.contactId }, { messageId: m.id, processId: b.processId ?? null });
      const acc = await tx.portalAccount.findUniqueOrThrow({ where: { id: p.accountId }, select: { createdById: true } });
      const c = await tx.contact.findFirstOrThrow({ where: { id: p.contactId }, select: { name: true } });
      await this.notif.notify(tx, { orgId: p.orgId, userIds: [acc.createdById], kind: 'mensagem_cliente', title: `Mensagem de ${c.name}`, body: b.body.slice(0, 140), link: `/contatos/${p.contactId}?aba=mensagens`, sourceType: 'contact', sourceId: p.contactId });
      return { id: m.id, createdAt: m.createdAt };
    });
  }

  // ---------------- contratos e cobranças ----------------

  /** Só o link de assinatura do próprio signatário (e-mail da conta) e as cobranças abertas do cliente. */
  billing(p: PortalContext) {
    return this.tx(p, async (tx) => {
      const contracts = await tx.contract.findMany({ where: { contactId: p.contactId, status: { in: ['enviado', 'assinado'] } }, select: { id: true, title: true, status: true } });
      const sigs = await tx.signatureRequest.findMany({ where: { contractId: { in: contracts.map((c) => c.id) }, status: { in: ['aguardando', 'concluido'] } }, orderBy: { createdAt: 'desc' } });
      const toSign = contracts.map((c) => {
        const s = sigs.find((x) => x.contractId === c.id);
        const me = ((s?.signers ?? []) as { email?: string; signUrl?: string; status?: string }[]).find((x) => x.email?.toLowerCase() === p.email);
        return { id: c.id, title: c.title, status: c.status, signUrl: s?.status === 'aguardando' && me && me.status !== 'assinado' ? me.signUrl ?? null : null };
      });
      const entries = await tx.finEntry.findMany({ where: { contactId: p.contactId, type: 'receita', status: { in: ['previsto', 'parcial'] } }, orderBy: { dueDate: 'asc' }, select: { id: true, description: true, dueDate: true, amount: true } });
      const charges = await tx.charge.findMany({ where: { entryId: { in: entries.map((e) => e.id) }, status: { in: ['pendente', 'vencida'] } }, select: { entryId: true, invoiceUrl: true, bankSlipUrl: true, status: true, amount: true, dueDate: true } });
      return {
        contracts: toSign,
        charges: charges.map((c) => ({ ...c, description: entries.find((e) => e.id === c.entryId)?.description })),
      };
    });
  }

  // ---------------- link de visão restrita (público) ----------------

  /** Link público: só o que foi marcado ao criar. Qualquer falha vira o mesmo 404 genérico. */
  async publicLink(token: string) {
    return this.db.system(async (tx) => {
      const l = await tx.caseShareLink.findUnique({ where: { tokenHash: sha256(token) } });
      if (!l || l.revokedAt || l.expiresAt < new Date()) throw new NotFoundException('Link inválido ou expirado');
      const o = l.organizationId;
      const sec = l.sections as { status?: boolean; updates?: boolean; events?: boolean; documentIds?: string[] };
      await tx.caseShareLink.update({ where: { id: l.id }, data: { views: { increment: 1 }, lastViewAt: new Date() } });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: o }, select: { name: true } });
      const proc = l.processId ? await tx.legalProcess.findFirst({ where: { id: l.processId, organizationId: o }, select: { cnj: true, nonCnjNumber: true, className: true, court: true, status: true } }) : null;
      const cs = l.caseId ? await tx.case.findFirst({ where: { id: l.caseId, organizationId: o }, select: { title: true, status: true } }) : null;
      const target = l.processId ? { processId: l.processId } : { caseId: l.caseId };
      return {
        organization: org.name, expiresAt: l.expiresAt,
        title: proc ? (proc.cnj ? formatCNJ(proc.cnj) : proc.nonCnjNumber) : cs?.title,
        status: sec.status ? { process: proc && { className: proc.className, court: proc.court, status: proc.status }, case: cs && { status: cs.status } } : null,
        updates: sec.updates ? await tx.portalUpdate.findMany({ where: { organizationId: o, status: 'publicado', ...target }, orderBy: { publishedAt: 'desc' }, select: { title: true, body: true, publishedAt: true } }) : null,
        events: sec.events ? await tx.event.findMany({ where: { organizationId: o, status: 'agendado', startsAt: { gte: new Date() }, type: { in: ['audiencia', 'pericia'] }, ...target }, orderBy: { startsAt: 'asc' }, select: { type: true, title: true, startsAt: true, modality: true } }) : null,
        documents: sec.documentIds?.length ? await tx.document.findMany({ where: { organizationId: o, id: { in: sec.documentIds }, clientVisible: true, restricted: false, status: 'ativo' }, select: { id: true, title: true } }) : [],
      };
    });
  }

  async publicLinkDownload(token: string, documentId: string) {
    const r = await this.db.system(async (tx) => {
      const l = await tx.caseShareLink.findUnique({ where: { tokenHash: sha256(token) } });
      if (!l || l.revokedAt || l.expiresAt < new Date()) throw new NotFoundException('Link inválido ou expirado');
      if (!((l.sections as { documentIds?: string[] }).documentIds ?? []).includes(documentId)) throw new NotFoundException('Documento indisponível');
      const d = await tx.document.findFirst({ where: { organizationId: l.organizationId, id: documentId, clientVisible: true, restricted: false, status: 'ativo' } });
      if (!d || (d.kind === 'minuta' && d.reviewStatus !== 'revisada')) throw new NotFoundException('Documento indisponível');
      const v = await tx.documentVersion.findFirst({ where: { documentId, version: d.currentVersion } });
      if (!v || v.scanStatus === 'infectado') throw new NotFoundException('Documento indisponível');
      const org = await tx.organization.findUniqueOrThrow({ where: { id: l.organizationId }, select: { name: true, documentFooter: true } });
      await this.audit.log(tx, { orgId: l.organizationId, actorId: null, action: 'portal.link_download', entityType: 'document', entityId: documentId, changes: { linkId: l.id }, ip: null });
      return { d, v, org };
    });
    if (r.v.html !== null) return { filename: `${r.d.title}.pdf`, mime: 'application/pdf', data: await toPdf(r.v.html, { title: r.d.title, header: r.org.name, footer: r.org.documentFooter }) };
    return { filename: r.v.filename ?? r.d.title, mime: r.v.mime ?? 'application/octet-stream', data: await getFile(r.v.storageKey!) };
  }
}
