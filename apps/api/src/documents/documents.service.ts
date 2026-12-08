import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import mammoth from 'mammoth';
import { putFile, getFile, Upload, validateUpload } from '../attachments/storage';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { assertLinks, assertMembers, linkedScope } from '../common/scope';
import { scan } from './antivirus';
import { buildContext, ContextRefs } from './context';
import { renderTemplate, sanitizeDoc, toDocx, toPdf } from './render';

export const CATEGORIES = ['procuracao', 'contrato', 'peca', 'prova', 'documento_pessoal', 'comprovante', 'correspondencia', 'outro'] as const;

export interface DocMeta {
  title?: string;
  folderId?: string | null;
  category?: string | null;
  tags?: string[];
  contactId?: string | null;
  caseId?: string | null;
  processId?: string | null;
  isEvidence?: boolean;
  restricted?: boolean;
  allowedUserIds?: string[];
  clientVisible?: boolean;
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const TEXTUAL = new Set(['text/plain']);

@Injectable()
export class DocumentsService {
  constructor(private db: DbService, private audit: AuditService) {}

  /** Filtro de acesso: visibilidade do processo/caso vinculado + sigilo do próprio documento (13.02). */
  async scope(tx: Tx, a: OrgContext): Promise<Prisma.DocumentWhereInput> {
    const linked = (await linkedScope(tx, a)) as Prisma.DocumentWhereInput;
    if (a.roleKey === 'admin') return linked;
    return { AND: [linked, { OR: [{ restricted: false }, { createdById: a.userId }, { allowedUserIds: { has: a.userId } }] }] };
  }

  async get(tx: Tx, a: OrgContext, id: string) {
    const d = await tx.document.findFirst({ where: { AND: [{ id }, await this.scope(tx, a)] } });
    if (!d) throw new NotFoundException('Documento não encontrado');
    return d;
  }

  private async assertMeta(tx: Tx, a: OrgContext, m: DocMeta) {
    await assertLinks(tx, a, { processId: m.processId, caseId: m.caseId });
    if (m.contactId && !(await tx.contact.findFirst({ where: { id: m.contactId }, select: { id: true } }))) throw new NotFoundException('Contato não encontrado');
    if (m.folderId && !(await tx.docFolder.findFirst({ where: { id: m.folderId }, select: { id: true } }))) throw new NotFoundException('Pasta não encontrada');
    if (m.allowedUserIds?.length) await assertMembers(tx, m.allowedUserIds);
  }

  // ---------------- pastas ----------------

  folders(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const [folders, counts] = await Promise.all([
        tx.docFolder.findMany({ orderBy: { name: 'asc' } }),
        tx.document.groupBy({ by: ['folderId'], where: { AND: [{ status: 'ativo' }, await this.scope(tx, a)] }, _count: true }),
      ]);
      const n = new Map(counts.map((c) => [c.folderId, c._count]));
      return folders.map((f) => ({ ...f, count: n.get(f.id) ?? 0 }));
    });
  }

  createFolder(a: OrgContext, b: { name: string; parentId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      if (b.parentId && !(await tx.docFolder.findFirst({ where: { id: b.parentId } }))) throw new NotFoundException('Pasta-mãe não encontrada');
      if (await tx.docFolder.findFirst({ where: { parentId: b.parentId ?? null, name: { equals: b.name, mode: 'insensitive' } } })) throw new ConflictException('Já existe uma pasta com esse nome aqui');
      const f = await tx.docFolder.create({ data: { organizationId: a.orgId, name: b.name, parentId: b.parentId ?? null, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'folder.create', entityType: 'folder', entityId: f.id, changes: b, ip: a.ip });
      return f;
    });
  }

  updateFolder(a: OrgContext, id: string, b: { name?: string; parentId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const f = await tx.docFolder.findFirst({ where: { id } });
      if (!f) throw new NotFoundException('Pasta não encontrada');
      if (b.parentId !== undefined && b.parentId) {
        // impede ciclo: a nova pasta-mãe não pode ser descendente desta
        let cur: string | null = b.parentId;
        while (cur) {
          if (cur === id) throw new BadRequestException('Uma pasta não pode ficar dentro dela mesma');
          cur = (await tx.docFolder.findFirst({ where: { id: cur }, select: { parentId: true } }))?.parentId ?? null;
        }
      }
      const r = await tx.docFolder.update({ where: { id }, data: { name: b.name, parentId: b.parentId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'folder.update', entityType: 'folder', entityId: id, changes: b, ip: a.ip });
      return r;
    });
  }

  deleteFolder(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const [docs, subs] = await Promise.all([tx.document.count({ where: { folderId: id } }), tx.docFolder.count({ where: { parentId: id } })]);
      if (docs || subs) throw new ConflictException('A pasta não está vazia (inclui documentos arquivados ou subpastas)');
      await tx.docFolder.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'folder.delete', entityType: 'folder', entityId: id, ip: a.ip });
      return { ok: true };
    });
  }

  // ---------------- biblioteca ----------------

  list(a: OrgContext, q: { q?: string; folderId?: string; root?: boolean; caseId?: string; processId?: string; contactId?: string; contractId?: string; category?: string; tag?: string; kind?: string; status?: string; reviewStatus?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const and: Prisma.DocumentWhereInput[] = [await this.scope(tx, a), { status: q.status ?? 'ativo' }];
      if (q.folderId) and.push({ folderId: q.folderId });
      if (q.root) and.push({ folderId: null });
      for (const k of ['caseId', 'processId', 'contactId', 'contractId', 'category', 'kind', 'reviewStatus'] as const) if (q[k]) and.push({ [k]: q[k] });
      if (q.tag) and.push({ tags: { has: q.tag } });
      if (q.q) {
        const t = q.q;
        // Busca em nome, metadados e conteúdo indexável — sempre dentro do escopo visível; o texto não volta na resposta.
        and.push({ OR: [
          { title: { contains: t, mode: 'insensitive' } }, { category: { contains: t, mode: 'insensitive' } }, { tags: { has: t.toLowerCase() } },
          { searchText: { contains: t, mode: 'insensitive' } }, { versions: { some: { filename: { contains: t, mode: 'insensitive' } } } },
        ] });
      }
      const where = { AND: and };
      const [rows, total] = await Promise.all([
        tx.document.findMany({
          where, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
          omit: { searchText: true },
          include: { versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, filename: true, mime: true, size: true, scanStatus: true, createdAt: true } } },
        }),
        tx.document.count({ where }),
      ]);
      return { rows: rows.map(({ versions, ...d }) => ({ ...d, latest: versions[0] ?? null })), total, page: q.page, pageSize: q.pageSize };
    });
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const d = await this.get(tx, a, id);
      const versions = await tx.documentVersion.findMany({ where: { documentId: id }, orderBy: { version: 'desc' }, omit: { html: true, storageKey: true } });
      const users = await tx.membership.findMany({ where: { userId: { in: [d.createdById, ...versions.map((v) => v.createdById).filter((x): x is string => !!x), ...(d.reviewedById ? [d.reviewedById] : [])] } }, select: { userId: true, user: { select: { name: true } } } });
      const names = Object.fromEntries(users.map((u) => [u.userId, u.user.name]));
      const shares = await tx.shareLink.findMany({ where: { documentIds: { has: id } }, orderBy: { createdAt: 'desc' }, omit: { tokenHash: true } });
      const { searchText: _, ...doc } = d;
      return { ...doc, versions, names, shares, canEdit: can(a.permissions, 'documentos', 'edit'), canApprove: can(a.permissions, 'documentos', 'approve') };
    });
  }

  /** Validação + antivírus antes de gravar (13.01). Antivírus configurado e indisponível => recusa. */
  private async ingest(a: OrgContext, f: Upload | undefined) {
    const meta = validateUpload(f);
    let r;
    try { r = await scan(f!.buffer); } catch (e) { throw new ServiceUnavailableException(`${(e as Error).message}. O envio foi recusado por segurança; tente novamente.`); }
    if (r.status === 'infectado') {
      await this.db.tenant(a, (tx) => this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.virus_blocked', entityType: 'document', changes: { filename: meta.filename, signature: r.signature }, ip: a.ip }));
      throw new UnprocessableEntityException(`Arquivo bloqueado pelo antivírus (${r.signature})`);
    }
    const { key, sha256 } = await putFile(a.orgId, f!.buffer);
    const text = TEXTUAL.has(meta.mime) ? f!.buffer.toString('utf8').slice(0, 200_000) : null;
    return { ...meta, size: f!.size, key, sha256, scanStatus: r.status, text };
  }

  async upload(a: OrgContext, m: DocMeta & { comment?: string | null }, f: Upload | undefined) {
    await this.db.tenant(a, (tx) => this.assertMeta(tx, a, m));
    const s = await this.ingest(a, f);
    return this.db.tenant(a, async (tx) => {
      const d = await tx.document.create({
        data: {
          organizationId: a.orgId, title: m.title?.trim() || s.filename.replace(/\.[^.]+$/, ''), folderId: m.folderId ?? null, category: m.category ?? null,
          tags: (m.tags ?? []).map((t) => t.toLowerCase()), contactId: m.contactId ?? null, caseId: m.caseId ?? null, processId: m.processId ?? null,
          isEvidence: m.isEvidence ?? m.category === 'prova', restricted: m.restricted ?? false, allowedUserIds: m.allowedUserIds ?? [], clientVisible: m.clientVisible ?? false,
          searchText: s.text, createdById: a.userId,
          versions: { create: { organizationId: a.orgId, version: 1, filename: s.filename, mime: s.mime, size: s.size, sha256: s.sha256, storageKey: s.key, scanStatus: s.scanStatus, comment: m.comment ?? null, createdById: a.userId } },
        },
        omit: { searchText: true },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.upload', entityType: 'document', entityId: d.id, changes: { filename: s.filename, sha256: s.sha256, scan: s.scanStatus }, ip: a.ip });
      return d;
    });
  }

  async newVersion(a: OrgContext, id: string, comment: string | null, f: Upload | undefined) {
    const d = await this.db.tenant(a, (tx) => this.get(tx, a, id));
    if (d.kind !== 'arquivo') throw new BadRequestException('Minutas recebem novas versões pelo editor');
    if (d.status !== 'ativo') throw new ConflictException('Documento arquivado');
    const s = await this.ingest(a, f);
    return this.db.tenant(a, async (tx) => {
      const version = await this.bump(tx, id, d.currentVersion);
      const v = await tx.documentVersion.create({ data: { organizationId: a.orgId, documentId: id, version, filename: s.filename, mime: s.mime, size: s.size, sha256: s.sha256, storageKey: s.key, scanStatus: s.scanStatus, comment, createdById: a.userId } });
      if (s.text !== null) await tx.document.update({ where: { id }, data: { searchText: s.text } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.version', entityType: 'document', entityId: id, changes: { version, sha256: s.sha256 }, ip: a.ip });
      return v;
    });
  }

  /** Incrementa a versão com trava otimista (duas pessoas salvando ao mesmo tempo não colidem). */
  private async bump(tx: Tx, id: string, expected: number) {
    const r = await tx.document.updateMany({ where: { id, currentVersion: expected }, data: { currentVersion: { increment: 1 } } });
    if (!r.count) throw new ConflictException('O documento recebeu outra versão enquanto você editava. Recarregue e tente de novo.');
    return expected + 1;
  }

  update(a: OrgContext, id: string, b: DocMeta & { status?: 'ativo' | 'arquivado' }) {
    return this.db.tenant(a, async (tx) => {
      const d = await this.get(tx, a, id);
      await this.assertMeta(tx, a, b);
      if (d.isEvidence && b.isEvidence === false && !can(a.permissions, 'documentos', 'approve')) throw new ForbiddenException('Somente quem aprova documentos pode desmarcar uma prova');
      if ((b.restricted !== undefined || b.allowedUserIds) && d.restricted && d.createdById !== a.userId && a.roleKey !== 'admin') throw new ForbiddenException('Só o autor ou um administrador altera o sigilo deste documento');
      const data: Prisma.DocumentUpdateInput = {
        title: b.title, folderId: b.folderId, category: b.category, tags: b.tags?.map((t) => t.toLowerCase()), contactId: b.contactId, caseId: b.caseId, processId: b.processId,
        isEvidence: b.isEvidence, restricted: b.restricted, allowedUserIds: b.allowedUserIds, clientVisible: b.clientVisible, status: b.status,
      };
      const r = await tx.document.update({ where: { id }, data, omit: { searchText: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: b.status === 'arquivado' ? 'document.archive' : 'document.update', entityType: 'document', entityId: id, changes: b, ip: a.ip });
      return r;
    });
  }

  private async version(tx: Tx, a: OrgContext, id: string, v: number) {
    const d = await this.get(tx, a, id);
    const ver = await tx.documentVersion.findFirst({ where: { documentId: id, version: v } });
    if (!ver) throw new NotFoundException('Versão não encontrada');
    return { d, ver };
  }

  async file(a: OrgContext, id: string, v: number) {
    const { d, ver } = await this.db.tenant(a, async (tx) => {
      const r = await this.version(tx, a, id, v);
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.download', entityType: 'document', entityId: id, changes: { version: v }, ip: a.ip });
      return r;
    });
    if (!ver.storageKey) throw new BadRequestException('Esta versão é uma minuta; use a exportação em PDF ou DOCX');
    return { filename: ver.filename ?? d.title, mime: ver.mime ?? 'application/octet-stream', data: await getFile(ver.storageKey) };
  }

  /** Pré-visualização (13.03): PDF/imagem no navegador; DOCX convertido para HTML limpo; texto puro. */
  async preview(a: OrgContext, id: string, v: number) {
    const { ver } = await this.db.tenant(a, (tx) => this.version(tx, a, id, v));
    if (ver.html !== null) return { kind: 'html', html: ver.html };
    const mime = ver.mime ?? '';
    if (mime === 'application/pdf') return { kind: 'pdf' };
    if (mime.startsWith('image/')) return { kind: 'image' };
    const buf = await getFile(ver.storageKey!);
    if (mime === 'text/plain') return { kind: 'text', text: buf.toString('utf8').slice(0, 200_000) };
    if (mime.includes('wordprocessingml')) {
      const r = await mammoth.convertToHtml({ buffer: buf });
      return { kind: 'html', html: sanitizeDoc(r.value), note: 'Conversão aproximada do DOCX; baixe o arquivo para ver a formatação original.' };
    }
    return { kind: 'none' };
  }

  /** Restaurar = nova versão com o conteúdo da antiga; nada é apagado. */
  restore(a: OrgContext, id: string, v: number, comment?: string | null) {
    return this.db.tenant(a, async (tx) => {
      const { d, ver } = await this.version(tx, a, id, v);
      if (d.status !== 'ativo') throw new ConflictException('Documento arquivado');
      const version = await this.bump(tx, id, d.currentVersion);
      const r = await tx.documentVersion.create({ data: {
        organizationId: a.orgId, documentId: id, version, filename: ver.filename, mime: ver.mime, size: ver.size, sha256: ver.sha256, storageKey: ver.storageKey, html: ver.html,
        scanStatus: ver.scanStatus, comment: comment || `Restaurada a partir da versão ${v}`, createdById: a.userId,
      } });
      if (d.kind === 'minuta') await tx.document.update({ where: { id }, data: { reviewStatus: 'rascunho', reviewedAt: null, reviewedById: null, searchText: ver.html } });
      else if (ver.mime && TEXTUAL.has(ver.mime) && ver.storageKey) await tx.document.update({ where: { id }, data: { searchText: (await getFile(ver.storageKey)).toString('utf8').slice(0, 200_000) } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.restore', entityType: 'document', entityId: id, changes: { from: v, version }, ip: a.ip });
      return r;
    });
  }

  // ---------------- minutas (13.05) ----------------

  draft(a: OrgContext, b: DocMeta & ContextRefs & { templateId: string; title: string }) {
    return this.db.tenant(a, async (tx) => {
      await this.assertMeta(tx, a, b);
      const t = await tx.documentTemplate.findFirst({ where: { id: b.templateId } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      if (!t.active) throw new ConflictException('Esta versão do modelo foi substituída; use a mais recente');
      const ctx = await buildContext(tx, a, b);
      const r = renderTemplate(t.body, ctx);
      if (!r.ok) throw new UnprocessableEntityException({ message: 'Preencha os dados obrigatórios antes de gerar', missing: r.missing });
      const d = await tx.document.create({ data: {
        organizationId: a.orgId, title: b.title, folderId: b.folderId ?? null, category: b.category ?? t.kind, tags: b.tags ?? [], contactId: b.contactId ?? null, caseId: b.caseId ?? null, processId: b.processId ?? null,
        kind: 'minuta', source: 'modelo', templateId: t.id, reviewStatus: 'rascunho', restricted: b.restricted ?? false, allowedUserIds: b.allowedUserIds ?? [], searchText: r.html, createdById: a.userId,
        versions: { create: { organizationId: a.orgId, version: 1, sha256: sha(r.html), html: r.html, scanStatus: 'limpo', comment: `Gerada do modelo "${t.name}" v${t.version}`, createdById: a.userId } },
      }, omit: { searchText: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.draft', entityType: 'document', entityId: d.id, changes: { templateId: t.id, version: t.version }, ip: a.ip });
      return d;
    });
  }

  saveDraft(a: OrgContext, id: string, b: { html: string; comment?: string | null; baseVersion: number }) {
    return this.db.tenant(a, async (tx) => {
      const d = await this.get(tx, a, id);
      if (d.kind !== 'minuta') throw new BadRequestException('Só minutas são editadas no editor');
      if (d.status !== 'ativo') throw new ConflictException('Documento arquivado');
      if (b.baseVersion !== d.currentVersion) throw new ConflictException('O documento recebeu outra versão enquanto você editava. Recarregue e tente de novo.');
      const html = sanitizeDoc(b.html);
      if (!html) throw new BadRequestException('Documento vazio');
      const version = await this.bump(tx, id, d.currentVersion);
      const v = await tx.documentVersion.create({ data: { organizationId: a.orgId, documentId: id, version, sha256: sha(html), html, scanStatus: 'limpo', comment: b.comment ?? null, createdById: a.userId }, omit: { html: true } });
      // Qualquer alteração exige nova revisão jurídica.
      await tx.document.update({ where: { id }, data: { searchText: html, reviewStatus: 'rascunho', reviewedById: null, reviewedAt: null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.edit', entityType: 'document', entityId: id, changes: { version }, ip: a.ip });
      return v;
    });
  }

  review(a: OrgContext, id: string, b: { decision: 'enviar' | 'aprovar' | 'devolver'; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const d = await this.get(tx, a, id);
      if (d.kind !== 'minuta') throw new BadRequestException('Revisão se aplica a minutas');
      const from = d.reviewStatus;
      let to: string;
      if (b.decision === 'enviar') { if (from !== 'rascunho') throw new ConflictException('A minuta não está em rascunho'); to = 'em_revisao'; }
      else {
        if (!can(a.permissions, 'documentos', 'approve')) throw new ForbiddenException('Sem permissão para revisar minutas');
        if (from !== 'em_revisao' && !(b.decision === 'devolver' && from === 'revisada')) throw new ConflictException('A minuta não está aguardando revisão');
        const last = await tx.documentVersion.findFirst({ where: { documentId: id }, orderBy: { version: 'desc' } });
        if (b.decision === 'aprovar' && last?.createdById === a.userId && a.roleKey !== 'admin') throw new ForbiddenException('A revisão deve ser feita por outra pessoa, não por quem escreveu a última versão');
        to = b.decision === 'aprovar' ? 'revisada' : 'rascunho';
      }
      await tx.document.update({ where: { id }, data: { reviewStatus: to, reviewedById: to === 'revisada' ? a.userId : null, reviewedAt: to === 'revisada' ? new Date() : null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `document.review.${b.decision}`, entityType: 'document', entityId: id, changes: { from, to, note: b.note ?? null, version: d.currentVersion }, ip: a.ip });
      return { reviewStatus: to };
    });
  }

  /** Exportação DOCX/PDF. Minuta não revisada sai marcada como tal no cabeçalho. */
  async export(a: OrgContext, id: string, format: 'pdf' | 'docx', v?: number) {
    const { d, ver, org } = await this.db.tenant(a, async (tx) => {
      const d = await this.get(tx, a, id);
      const ver = await tx.documentVersion.findFirst({ where: { documentId: id, version: v ?? d.currentVersion } });
      if (!ver) throw new NotFoundException('Versão não encontrada');
      if (ver.html === null) throw new BadRequestException('Exportação disponível para minutas; arquivos são baixados no formato original');
      const org = await tx.organization.findFirst({ where: { id: a.orgId }, select: { name: true, documentFooter: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'document.export', entityType: 'document', entityId: id, changes: { format, version: ver.version }, ip: a.ip });
      return { d, ver, org };
    });
    const reviewed = d.reviewStatus === 'revisada' && ver.version === d.currentVersion;
    const lh = { title: d.title, header: reviewed ? org?.name : `MINUTA NÃO REVISADA — ${org?.name ?? ''} — versão ${ver.version}`, footer: org?.documentFooter };
    const safe = d.title.replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 100) || 'documento';
    return format === 'pdf'
      ? { filename: `${safe}.pdf`, mime: 'application/pdf', data: await toPdf(ver.html!, lh) }
      : { filename: `${safe}.docx`, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: await toDocx(ver.html!, lh) };
  }

  /** Grava um PDF gerado pelo sistema (ex.: contrato assinado vindo do provedor) como documento ou nova versão. */
  async storeSystemFile(tx: Tx, orgId: string, b: { documentId?: string | null; title: string; filename: string; buf: Buffer; comment: string; contactId?: string | null; caseId?: string | null; processId?: string | null; contractId?: string | null; category: string; source: string; actorId: string | null; createdById: string }) {
    const { key, sha256 } = await putFile(orgId, b.buf);
    const ver = { organizationId: orgId, filename: b.filename, mime: 'application/pdf', size: b.buf.length, sha256, storageKey: key, scanStatus: 'nao_verificado', comment: b.comment, createdById: b.actorId };
    if (b.documentId) {
      const d = await tx.document.findFirst({ where: { id: b.documentId, organizationId: orgId } });
      if (d) {
        const version = d.currentVersion + 1;
        await tx.document.update({ where: { id: d.id }, data: { currentVersion: version } });
        await tx.documentVersion.create({ data: { ...ver, documentId: d.id, version } });
        return { documentId: d.id, sha256 };
      }
    }
    const d = await tx.document.create({ data: {
      organizationId: orgId, title: b.title, category: b.category, contactId: b.contactId ?? null, caseId: b.caseId ?? null, processId: b.processId ?? null, contractId: b.contractId ?? null,
      source: b.source, isEvidence: true, createdById: b.createdById, versions: { create: { ...ver, version: 1 } },
    } });
    return { documentId: d.id, sha256 };
  }
}
