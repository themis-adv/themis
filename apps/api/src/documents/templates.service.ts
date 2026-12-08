import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import mammoth from 'mammoth';
import { randomUUID } from 'node:crypto';
import { Upload } from '../attachments/storage';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { DbService } from '../common/db.service';
import { buildContext, ContextRefs } from './context';
import { renderTemplate, sanitizeDoc, VARIABLES, variablesIn } from './render';

export const TEMPLATE_KINDS = ['peca', 'procuracao', 'contrato', 'aditivo', 'distrato', 'declaracao', 'outro'] as const;
const KNOWN = new Set(VARIABLES.map((v) => v.key));

/** Modelos com variáveis (13.04), versionados: editar cria nova versão; documentos guardam a versão usada. */
@Injectable()
export class TemplatesService {
  constructor(private db: DbService, private audit: AuditService) {}

  variables() {
    return { variables: VARIABLES, syntax: '{grupo.campo}', custom: 'Variáveis fora do catálogo (ex.: {campo.vara}) são aceitas e pedidas na hora de gerar.' };
  }

  list(a: OrgContext, q: { kind?: string; all?: boolean }) {
    return this.db.tenant(a, (tx) => tx.documentTemplate.findMany({
      where: { ...(q.all ? {} : { active: true }), ...(q.kind ? { kind: q.kind } : {}) },
      orderBy: [{ name: 'asc' }, { version: 'desc' }],
      omit: { body: true },
    }));
  }

  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const t = await tx.documentTemplate.findFirst({ where: { id } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      const history = await tx.documentTemplate.findMany({ where: { key: t.key }, orderBy: { version: 'desc' }, select: { id: true, version: true, active: true, createdAt: true, createdById: true } });
      return { ...t, history, unknown: t.requiredVars.filter((v) => !KNOWN.has(v)) };
    });
  }

  private clean(body: string) {
    const html = sanitizeDoc(body);
    if (!html) throw new BadRequestException('O modelo está vazio');
    return { html, vars: variablesIn(html) };
  }

  create(a: OrgContext, b: { name: string; kind: string; body: string }) {
    const { html, vars } = this.clean(b.body);
    return this.db.tenant(a, async (tx) => {
      const t = await tx.documentTemplate.create({ data: { organizationId: a.orgId, key: randomUUID(), name: b.name, kind: b.kind, body: html, requiredVars: vars, version: 1, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'template.create', entityType: 'template', entityId: t.id, changes: { name: b.name, kind: b.kind }, ip: a.ip });
      return t;
    });
  }

  update(a: OrgContext, id: string, b: { name: string; kind: string; body: string }) {
    const { html, vars } = this.clean(b.body);
    return this.db.tenant(a, async (tx) => {
      const cur = await tx.documentTemplate.findFirst({ where: { id } });
      if (!cur) throw new NotFoundException('Modelo não encontrado');
      const latest = await tx.documentTemplate.findFirst({ where: { key: cur.key }, orderBy: { version: 'desc' } });
      if (latest!.id !== id) throw new ConflictException('Edite a versão mais recente do modelo');
      await tx.documentTemplate.updateMany({ where: { key: cur.key }, data: { active: false } });
      const t = await tx.documentTemplate.create({ data: { organizationId: a.orgId, key: cur.key, name: b.name, kind: b.kind, body: html, requiredVars: vars, version: latest!.version + 1, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'template.version', entityType: 'template', entityId: t.id, changes: { key: cur.key, version: t.version }, ip: a.ip });
      return t;
    });
  }

  deactivate(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const t = await tx.documentTemplate.findFirst({ where: { id } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      await tx.documentTemplate.updateMany({ where: { key: t.key }, data: { active: false } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'template.deactivate', entityType: 'template', entityId: id, ip: a.ip });
      return { ok: true };
    });
  }

  /** Prévia com dados reais: devolve faltantes em vez de esconder o problema. */
  preview(a: OrgContext, id: string, refs: ContextRefs) {
    return this.db.tenant(a, async (tx) => {
      const t = await tx.documentTemplate.findFirst({ where: { id } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      const ctx = await buildContext(tx, a, refs);
      const r = renderTemplate(t.body, ctx);
      const vars = variablesIn(t.body).map((k) => ({ key: k, label: VARIABLES.find((v) => v.key === k)?.label ?? k, value: ctx[k] ?? null }));
      return r.ok ? { ok: true, html: r.html, vars, missing: [] } : { ok: false, html: null, vars, missing: r.missing };
    });
  }

  /** Importa o texto de um DOCX como corpo de modelo (formatação básica preservada). */
  async importDocx(f: Upload | undefined) {
    if (!f?.buffer?.length) throw new BadRequestException('Arquivo ausente');
    if (!f.originalname.toLowerCase().endsWith('.docx') || f.buffer[0] !== 0x50 || f.buffer[1] !== 0x4b) throw new BadRequestException('Envie um arquivo .docx');
    const r = await mammoth.convertToHtml({ buffer: f.buffer });
    const html = sanitizeDoc(r.value);
    return { html, variables: variablesIn(html), warnings: r.messages.filter((m) => m.type === 'warning').length };
  }
}
