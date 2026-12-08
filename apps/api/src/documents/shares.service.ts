import { BadRequestException, ConflictException, GoneException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { getFile, putFile, Upload, validateUpload } from '../attachments/storage';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { randomToken, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { scan } from './antivirus';
import { DocumentsService } from './documents.service';
import { toPdf } from './render';

const MAX_DAYS = 30;

/**
 * Compartilhamento com cliente (13.06): link com documentos escolhidos um a um (nunca a pasta inteira),
 * prazo de validade obrigatório (máx. 30 dias), revogável, com registro de abertura, download e envio.
 */
@Injectable()
export class SharesService {
  constructor(private db: DbService, private audit: AuditService, private docs: DocumentsService, private mail: MailService, private notifications: NotificationsService) {}

  list(a: OrgContext, q: { documentId?: string; contactId?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.shareLink.findMany({
        where: { ...(q.documentId ? { documentIds: { has: q.documentId } } : {}), ...(q.contactId ? { contactId: q.contactId } : {}) },
        orderBy: { createdAt: 'desc' }, take: 100, omit: { tokenHash: true },
      });
      const events = await tx.shareEvent.groupBy({ by: ['shareId', 'action'], where: { shareId: { in: rows.map((r) => r.id) } }, _count: true });
      return rows.map((r) => ({ ...r, state: state(r), counts: Object.fromEntries(events.filter((e) => e.shareId === r.id).map((e) => [e.action, e._count])) }));
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const s = await tx.shareLink.findFirst({ where: { id }, omit: { tokenHash: true } });
      if (!s) throw new NotFoundException('Link não encontrado');
      const [events, docs] = await Promise.all([
        tx.shareEvent.findMany({ where: { shareId: id }, orderBy: { at: 'desc' }, take: 200 }),
        tx.document.findMany({ where: { id: { in: s.documentIds } }, select: { id: true, title: true } }),
      ]);
      return { ...s, state: state(s), events, documents: docs };
    });
  }

  async create(a: OrgContext, b: { title: string; documentIds: string[]; contactId?: string | null; recipientEmail?: string | null; expiresInDays: number; allowUpload: boolean; uploadFolderId?: string | null; caseId?: string | null; processId?: string | null; sendEmail?: boolean }) {
    if (b.expiresInDays < 1 || b.expiresInDays > MAX_DAYS) throw new BadRequestException(`Validade entre 1 e ${MAX_DAYS} dias`);
    if (!b.documentIds.length && !b.allowUpload) throw new BadRequestException('Escolha ao menos um documento ou permita o envio de arquivos pelo cliente');
    const token = randomToken(32);
    const r = await this.db.tenant(a, async (tx) => {
      const docs = [];
      for (const id of new Set(b.documentIds)) {
        const d = await this.docs.get(tx, a, id);
        if (!d.clientVisible) throw new UnprocessableEntityException(`"${d.title}" não está marcado como visível ao cliente`);
        if (d.status !== 'ativo') throw new UnprocessableEntityException(`"${d.title}" está arquivado`);
        if (d.restricted) throw new UnprocessableEntityException(`"${d.title}" é sigiloso e não pode ser compartilhado por link`);
        if (d.kind === 'minuta' && d.reviewStatus !== 'revisada') throw new UnprocessableEntityException(`"${d.title}" é uma minuta ainda não revisada`);
        docs.push(d);
      }
      let email = b.recipientEmail ?? null;
      if (b.contactId) {
        const c = await tx.contact.findFirst({ where: { id: b.contactId }, select: { email: true } });
        if (!c) throw new NotFoundException('Contato não encontrado');
        email ??= c.email;
      }
      if (b.uploadFolderId && !(await tx.docFolder.findFirst({ where: { id: b.uploadFolderId } }))) throw new NotFoundException('Pasta não encontrada');
      const expiresAt = new Date(Date.now() + b.expiresInDays * 86_400_000);
      const s = await tx.shareLink.create({ data: {
        organizationId: a.orgId, tokenHash: sha256(token), title: b.title, documentIds: docs.map((d) => d.id), contactId: b.contactId ?? null, recipientEmail: email,
        allowUpload: b.allowUpload, uploadFolderId: b.uploadFolderId ?? null, caseId: b.caseId ?? null, processId: b.processId ?? null, expiresAt, createdById: a.userId,
      }, omit: { tokenHash: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'share.create', entityType: 'share', entityId: s.id, changes: { documentIds: s.documentIds, expiresAt, allowUpload: b.allowUpload, recipient: email }, ip: a.ip });
      const org = await tx.organization.findFirst({ where: { id: a.orgId }, select: { name: true } });
      return { s, email, org: org?.name ?? 'Escritório' };
    });
    const url = `${process.env.APP_URL ?? 'http://localhost:3000'}/compartilhado/${token}`;
    let emailed = false;
    if (b.sendEmail && r.email) {
      const res = await this.mail.send(r.email, `${r.org}: documentos compartilhados`, `${r.org} compartilhou documentos com você: "${b.title}".\n\nAcesse: ${url}\n\nO link vale até ${r.s.expiresAt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}. Se você não esperava esta mensagem, ignore-a.`);
      emailed = res.sent;
    }
    // O token só aparece nesta resposta: depois não é possível recuperá-lo (só revogar e gerar outro).
    return { ...r.s, url, emailed };
  }

  revoke(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const s = await tx.shareLink.findFirst({ where: { id } });
      if (!s) throw new NotFoundException('Link não encontrado');
      if (s.revokedAt) return { ok: true };
      await tx.shareLink.update({ where: { id }, data: { revokedAt: new Date(), revokedById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'share.revoke', entityType: 'share', entityId: id, ip: a.ip });
      return { ok: true };
    });
  }

  // ---------------- acesso público (sem sessão) ----------------

  private async open(tx: Tx, token: string) {
    const s = await tx.shareLink.findUnique({ where: { tokenHash: sha256(token) } });
    if (!s) throw new NotFoundException('Link inválido');
    if (s.revokedAt) throw new GoneException('Este link foi revogado pelo escritório');
    if (s.expiresAt < new Date()) throw new GoneException('Este link expirou. Peça um novo ao escritório.');
    return s;
  }

  private event(tx: Tx, s: { id: string; organizationId: string }, action: string, meta: { ip?: string | null; ua?: string | null; documentId?: string | null }) {
    return tx.shareEvent.create({ data: { organizationId: s.organizationId, shareId: s.id, action, documentId: meta.documentId ?? null, ip: meta.ip ?? null, userAgent: meta.ua?.slice(0, 300) ?? null } });
  }

  publicView(token: string, meta: { ip?: string | null; ua?: string | null }) {
    return this.db.system(async (tx) => {
      const s = await this.open(tx, token);
      const [org, docs, sent] = await Promise.all([
        tx.organization.findFirst({ where: { id: s.organizationId }, select: { name: true } }),
        tx.document.findMany({ where: { organizationId: s.organizationId, id: { in: s.documentIds }, status: 'ativo', clientVisible: true, restricted: false },
          select: { id: true, title: true, kind: true, currentVersion: true, versions: { orderBy: { version: 'desc' }, take: 1, select: { filename: true, size: true, mime: true, createdAt: true } } } }),
        tx.shareEvent.findMany({ where: { organizationId: s.organizationId, shareId: s.id, action: 'envio' }, orderBy: { at: 'desc' }, select: { at: true, documentId: true } }),
      ]);
      await this.event(tx, s, 'aberto', meta);
      const sentDocs = await tx.document.findMany({ where: { organizationId: s.organizationId, id: { in: sent.map((x) => x.documentId!).filter(Boolean) } }, select: { id: true, title: true } });
      return {
        title: s.title, organization: org?.name, expiresAt: s.expiresAt, allowUpload: s.allowUpload,
        documents: docs.map((d) => ({ id: d.id, title: d.title, filename: d.kind === 'minuta' ? `${d.title}.pdf` : d.versions[0]?.filename, size: d.versions[0]?.size ?? null, updatedAt: d.versions[0]?.createdAt })),
        received: sent.map((x) => ({ at: x.at, title: sentDocs.find((d) => d.id === x.documentId)?.title ?? 'arquivo' })),
      };
    });
  }

  async publicDownload(token: string, documentId: string, meta: { ip?: string | null; ua?: string | null }) {
    const r = await this.db.system(async (tx) => {
      const s = await this.open(tx, token);
      if (!s.documentIds.includes(documentId)) throw new NotFoundException('Documento não incluído neste link');
      const d = await tx.document.findFirst({ where: { organizationId: s.organizationId, id: documentId, status: 'ativo', clientVisible: true, restricted: false } });
      if (!d) throw new NotFoundException('Documento indisponível');
      const v = await tx.documentVersion.findFirst({ where: { documentId, version: d.currentVersion } });
      if (!v) throw new NotFoundException('Documento indisponível');
      if (d.kind === 'minuta' && d.reviewStatus !== 'revisada') throw new NotFoundException('Documento indisponível');
      const org = await tx.organization.findFirst({ where: { id: s.organizationId }, select: { name: true, documentFooter: true } });
      await this.event(tx, s, 'download', { ...meta, documentId });
      return { d, v, org };
    });
    if (r.v.html !== null) return { filename: `${r.d.title}.pdf`, mime: 'application/pdf', data: await toPdf(r.v.html, { title: r.d.title, header: r.org?.name, footer: r.org?.documentFooter }) };
    return { filename: r.v.filename ?? r.d.title, mime: r.v.mime ?? 'application/octet-stream', data: await getFile(r.v.storageKey!) };
  }

  /** Recebimento de documento do cliente: vira documento novo (origem "cliente"), nunca substitui nada. */
  async publicUpload(token: string, f: Upload | undefined, note: string | null, meta: { ip?: string | null; ua?: string | null }) {
    const s0 = await this.db.system((tx) => this.open(tx, token));
    if (!s0.allowUpload) throw new BadRequestException('Este link não aceita envio de arquivos');
    const m = validateUpload(f);
    let r;
    try { r = await scan(f!.buffer); } catch (e) { throw new ServiceUnavailableException(`${(e as Error).message}. Tente novamente mais tarde.`); }
    if (r.status === 'infectado') throw new UnprocessableEntityException('Arquivo recusado pelo antivírus');
    const sent = await this.db.system((tx) => tx.shareEvent.count({ where: { organizationId: s0.organizationId, shareId: s0.id, action: 'envio' } }));
    if (sent >= 50) throw new ConflictException('Limite de arquivos enviados por este link atingido');
    const { key, sha256: hash } = await putFile(s0.organizationId, f!.buffer);
    return this.db.system(async (tx) => {
      const s = await this.open(tx, token);
      const d = await tx.document.create({ data: {
        organizationId: s.organizationId, title: m.filename.replace(/\.[^.]+$/, ''), folderId: s.uploadFolderId, category: 'documento_pessoal', contactId: s.contactId, caseId: s.caseId, processId: s.processId,
        source: 'cliente', createdById: s.createdById, tags: ['enviado_pelo_cliente'],
        versions: { create: { organizationId: s.organizationId, version: 1, filename: m.filename, mime: m.mime, size: f!.size, sha256: hash, storageKey: key, scanStatus: r.status, comment: note ? `Enviado pelo cliente: ${note.slice(0, 500)}` : 'Enviado pelo cliente pelo link de compartilhamento', createdById: null } },
      } });
      await this.event(tx, s, 'envio', { ...meta, documentId: d.id });
      await this.audit.log(tx, { orgId: s.organizationId, actorId: null, action: 'share.client_upload', entityType: 'document', entityId: d.id, changes: { shareId: s.id, filename: m.filename, sha256: hash }, ip: meta.ip ?? null });
      await this.notifications.notify(tx, { orgId: s.organizationId, userIds: [s.createdById], kind: 'documento_cliente', title: 'Cliente enviou um documento', body: `${m.filename} — link "${s.title}"`, link: `/documentos/${d.id}`, sourceType: 'document', sourceId: d.id });
      return { ok: true, filename: m.filename, receivedAt: d.createdAt };
    });
  }
}

function state(s: { revokedAt: Date | null; expiresAt: Date }) {
  return s.revokedAt ? 'revogado' : s.expiresAt < new Date() ? 'expirado' : 'ativo';
}
