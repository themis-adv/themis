import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService, diff } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { isValidCNPJ, isValidCPF, onlyDigits } from '../common/br-docs';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { visibleCases, visibleProcesses } from '../common/visibility';

export interface ContactInput {
  kind: 'PF' | 'PJ';
  name: string;
  document?: string | null;
  email?: string | null;
  phone?: string | null;
  birthDate?: string | null;
  address?: Record<string, string>;
  representative?: string | null;
  notes?: string | null;
  isClient?: boolean;
  birthdayReminder?: boolean;
  billingOptOut?: boolean;
  consentNotes?: string | null;
}

export function validateDocument(kind: 'PF' | 'PJ', doc?: string | null) {
  if (!doc) return null;
  const d = onlyDigits(doc);
  if (kind === 'PF' && !isValidCPF(d)) throw new BadRequestException({ message: 'CPF inválido', issues: [{ path: 'document', message: 'CPF inválido' }] });
  if (kind === 'PJ' && !isValidCNPJ(d)) throw new BadRequestException({ message: 'CNPJ inválido', issues: [{ path: 'document', message: 'CNPJ inválido' }] });
  return d;
}

const toData = (i: Partial<ContactInput>) => ({
  ...i,
  email: i.email ? i.email.trim().toLowerCase() : i.email,
  birthDate: i.birthDate ? new Date(i.birthDate) : i.birthDate === null ? null : undefined,
});

// Tabelas que referenciam contato (para mesclagem e desfazer)
const REFS = [
  { model: 'case', field: 'clientId' },
  { model: 'caseParty', field: 'contactId' },
  { model: 'processParty', field: 'contactId' },
  { model: 'lead', field: 'contactId' },
  { model: 'attendance', field: 'contactId' },
  { model: 'proposal', field: 'contactId' },
] as const;

@Injectable()
export class ContactsService {
  constructor(private db: DbService, private audit: AuditService) {}

  list(a: OrgContext, f: { q?: string; kind?: 'PF' | 'PJ'; isClient?: boolean; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const digits = f.q ? onlyDigits(f.q) : '';
      const where: Prisma.ContactWhereInput = {
        mergedIntoId: null,
        kind: f.kind,
        isClient: f.isClient,
        ...(f.q ? { OR: [
          { name: { contains: f.q, mode: 'insensitive' } },
          { email: { contains: f.q, mode: 'insensitive' } },
          ...(digits.length >= 3 ? [{ document: { contains: digits } }, { phone: { contains: digits } }] : []),
        ] } : {}),
      };
      const [rows, total] = await Promise.all([
        tx.contact.findMany({ where, orderBy: { name: 'asc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize }),
        tx.contact.count({ where }),
      ]);
      return { rows, total };
    });
  }

  async create(a: OrgContext, input: ContactInput) {
    const document = validateDocument(input.kind, input.document);
    return this.db.tenant(a, async (tx) => {
      if (document && (await tx.contact.findFirst({ where: { document } }))) {
        throw new ConflictException({ message: 'Já existe contato com este documento', code: 'DUPLICATE_DOCUMENT' });
      }
      const c = await tx.contact.create({ data: { ...toData(input), document, organizationId: a.orgId, createdById: a.userId } as any });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.created', entityType: 'contact', entityId: c.id, changes: { name: c.name, kind: c.kind }, ip: a.ip });
      return c;
    });
  }

  async update(a: OrgContext, id: string, input: Partial<ContactInput>) {
    return this.db.tenant(a, async (tx) => {
      const before = await tx.contact.findFirst({ where: { id, mergedIntoId: null } });
      if (!before) throw new NotFoundException('Contato não encontrado');
      const kind = input.kind ?? before.kind;
      const document = input.document !== undefined ? validateDocument(kind, input.document) : before.document ? validateDocument(kind, before.document) : null;
      if (document && document !== before.document && (await tx.contact.findFirst({ where: { document, id: { not: id } } }))) {
        throw new ConflictException('Já existe contato com este documento');
      }
      const data = { ...toData(input), document };
      const c = await tx.contact.update({ where: { id }, data: data as any });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.updated', entityType: 'contact', entityId: id, changes: diff(before, data), ip: a.ip });
      return c;
    });
  }

  async remove(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.contact.findFirst({ where: { id, mergedIntoId: null } });
      if (!c) throw new NotFoundException('Contato não encontrado');
      for (const r of REFS) {
        if (await (tx as any)[r.model].count({ where: { [r.field]: id } })) {
          throw new BadRequestException('Contato vinculado a casos, processos ou atendimentos não pode ser excluído');
        }
      }
      await tx.contact.delete({ where: { id } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.deleted', entityType: 'contact', entityId: id, changes: { name: c.name }, ip: a.ip });
    });
  }

  /** Ficha 360º (04.03): dados derivados das fontes, respeitando sigilo de casos/processos. */
  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const contact = await tx.contact.findUnique({ where: { id } });
      if (!contact) throw new NotFoundException('Contato não encontrado');
      if (contact.mergedIntoId) return { mergedIntoId: contact.mergedIntoId };
      const casesWhere = await visibleCases(tx, a);
      const procWhere = await visibleProcesses(tx, a);
      const caseParties = await tx.caseParty.findMany({ where: { contactId: id } });
      const [cases, processParties, attendances, leads, proposals] = await Promise.all([
        tx.case.findMany({ where: { AND: [casesWhere, { OR: [{ clientId: id }, { id: { in: caseParties.map((p) => p.caseId) } }] }] }, orderBy: { updatedAt: 'desc' } }),
        tx.processParty.findMany({ where: { contactId: id, process: procWhere }, include: { process: { select: { id: true, cnj: true, nonCnjNumber: true, court: true, status: true, className: true } } } }),
        can(a.permissions, 'crm', 'view') ? tx.attendance.findMany({ where: { contactId: id }, orderBy: { scheduledAt: 'desc' } }) : Promise.resolve(null),
        can(a.permissions, 'crm', 'view') ? tx.lead.findMany({ where: { contactId: id }, orderBy: { createdAt: 'desc' } }) : Promise.resolve(null),
        can(a.permissions, 'crm', 'view') ? tx.proposal.findMany({ where: { contactId: id }, orderBy: { createdAt: 'desc' } }) : Promise.resolve(null),
      ]);
      const history = can(a.permissions, 'auditoria', 'view')
        ? await tx.auditLog.findMany({ where: { entityType: 'contact', entityId: id }, orderBy: { seq: 'desc' }, take: 50 })
        : null;
      return {
        contact,
        roles: [
          ...caseParties.map((p) => ({ scope: 'caso', id: p.caseId, role: p.role })),
          ...processParties.map((p) => ({ scope: 'processo', id: p.processId, role: p.role, pole: p.pole, ended: !!p.endedAt })),
        ],
        cases,
        processes: processParties.map((p) => ({ ...p.process, role: p.role, pole: p.pole })),
        attendances,
        leads,
        proposals,
        // Módulo financeiro (15) ainda não implementado nesta fase: não exibir números inventados.
        finance: can(a.permissions, 'financeiro', 'view') ? { available: false } : null,
        history: history?.map((h) => ({ ...h, seq: h.seq.toString() })) ?? null,
        indicators: {
          casosAtivos: cases.filter((c) => !['concluido', 'arquivado'].includes(c.status)).length,
          processosAtivos: processParties.filter((p) => p.process.status === 'ativo').length,
        },
      };
    });
  }

  // ---------- Deduplicação e mesclagem (04.04) ----------

  /** Sugere pares por e-mail igual, telefone igual ou nome idêntico normalizado. (CPF/CNPJ já é único.) */
  duplicates(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const rows: { a: string; b: string; reason: string }[] = await tx.$queryRaw`
        SELECT c1.id::text AS a, c2.id::text AS b,
          CASE WHEN c1.email IS NOT NULL AND c1.email = c2.email THEN 'email'
               WHEN c1.phone IS NOT NULL AND regexp_replace(c1.phone, '\\D', '', 'g') = regexp_replace(c2.phone, '\\D', '', 'g') THEN 'telefone'
               ELSE 'nome' END AS reason
        FROM "Contact" c1 JOIN "Contact" c2 ON c1.id < c2.id AND c1."organizationId" = c2."organizationId"
        WHERE c1."mergedIntoId" IS NULL AND c2."mergedIntoId" IS NULL
          AND (c1.document IS NULL OR c2.document IS NULL OR c1.document = c2.document)
          AND ((c1.email IS NOT NULL AND c1.email = c2.email)
            OR (c1.phone IS NOT NULL AND length(regexp_replace(c1.phone, '\\D', '', 'g')) >= 8 AND regexp_replace(c1.phone, '\\D', '', 'g') = regexp_replace(c2.phone, '\\D', '', 'g'))
            OR lower(trim(c1.name)) = lower(trim(c2.name)))
        LIMIT 100`;
      const ids = [...new Set(rows.flatMap((r) => [r.a, r.b]))];
      const contacts = await tx.contact.findMany({ where: { id: { in: ids } } });
      const byId = new Map(contacts.map((c) => [c.id, c]));
      return rows.map((r) => ({ reason: r.reason, a: byId.get(r.a), b: byId.get(r.b) }));
    });
  }

  /** Mescla source em target preservando vínculos. Os ids movidos ficam no log para permitir desfazer. */
  merge(a: OrgContext, targetId: string, sourceId: string, fields: Partial<ContactInput>) {
    if (targetId === sourceId) throw new BadRequestException('Selecione contatos diferentes');
    return this.db.tenant(a, async (tx) => {
      const [target, source] = await Promise.all([
        tx.contact.findFirst({ where: { id: targetId, mergedIntoId: null } }),
        tx.contact.findFirst({ where: { id: sourceId, mergedIntoId: null } }),
      ]);
      if (!target || !source) throw new NotFoundException('Contato não encontrado');
      if (target.document && source.document && target.document !== source.document) {
        throw new BadRequestException('Documentos diferentes: não são a mesma pessoa');
      }
      const moved: Record<string, string[]> = {};
      for (const r of REFS) {
        const rows = await (tx as any)[r.model].findMany({ where: { [r.field]: sourceId }, select: { id: true } });
        moved[r.model] = rows.map((x: any) => x.id);
        for (const row of rows) {
          try {
            await (tx as any)[r.model].update({ where: { id: row.id }, data: { [r.field]: targetId } });
          } catch (e) {
            if ((e as any).code !== 'P2002') throw e; // papel já existente no destino: mantém o do destino
            moved[r.model] = moved[r.model].filter((x) => x !== row.id);
          }
        }
      }
      const document = source.document && !target.document ? source.document : undefined;
      await tx.contact.update({ where: { id: sourceId }, data: { mergedIntoId: targetId, document: null } });
      const before = { ...target };
      const data = { ...toData(fields), ...(document ? { document } : {}) };
      await tx.contact.update({ where: { id: targetId }, data: data as any });
      await this.audit.log(tx, {
        orgId: a.orgId, actorId: a.userId, action: 'contact.merged', entityType: 'contact', entityId: targetId,
        changes: { sourceId, sourceDocument: source.document, moved, campos: diff(before, data) }, ip: a.ip,
      });
      return { targetId, moved };
    });
  }

  /** Desfaz uma mesclagem usando o registro de auditoria (quando os vínculos ainda existem). */
  undoMerge(a: OrgContext, sourceId: string) {
    return this.db.tenant(a, async (tx) => {
      const source = await tx.contact.findUnique({ where: { id: sourceId } });
      if (!source?.mergedIntoId) throw new BadRequestException('Este contato não foi mesclado');
      const log = await tx.$queryRaw<{ changes: any }[]>`
        SELECT changes FROM "AuditLog" WHERE action = 'contact.merged' AND "entityId" = ${source.mergedIntoId}
          AND changes->>'sourceId' = ${sourceId} ORDER BY seq DESC LIMIT 1`;
      if (!log.length) throw new BadRequestException('Registro de mesclagem não encontrado');
      const { moved, sourceDocument } = log[0].changes;
      for (const r of REFS) {
        const ids: string[] = moved?.[r.model] ?? [];
        if (ids.length) await (tx as any)[r.model].updateMany({ where: { id: { in: ids } }, data: { [r.field]: sourceId } });
      }
      // Documento mascarado no log; só é restaurado se ainda não pertencer ao destino.
      const target = await tx.contact.findUniqueOrThrow({ where: { id: source.mergedIntoId } });
      await tx.contact.update({ where: { id: sourceId }, data: { mergedIntoId: null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.merge_undone', entityType: 'contact', entityId: target.id, changes: { sourceId, documentoRestaurado: sourceDocument === '***' ? 'manual' : false }, ip: a.ip });
      return { ok: true, note: 'Vínculos restaurados. Revise o documento (CPF/CNPJ) do contato restaurado, que permanece no contato de destino.' };
    });
  }

  // ---------- Importação e exportação (04.06) ----------

  async parseFile(buf: Buffer, filename: string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
    if (/\.xlsx$/i.test(filename)) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as any);
      const ws = wb.worksheets[0];
      if (!ws) throw new BadRequestException('Planilha vazia');
      const headers: string[] = [];
      ws.getRow(1).eachCell((c, i) => (headers[i - 1] = String(c.text ?? '').trim()));
      const rows: Record<string, string>[] = [];
      ws.eachRow((row, n) => {
        if (n === 1) return;
        const o: Record<string, string> = {};
        headers.forEach((h, i) => (o[h] = String(row.getCell(i + 1).text ?? '').trim()));
        if (Object.values(o).some(Boolean)) rows.push(o);
      });
      return { headers, rows };
    }
    return parseCsv(buf.toString('utf8').replace(/^﻿/, ''));
  }

  /** Valida o arquivo com o mapeamento de colunas. Não grava nada. */
  async previewImport(a: OrgContext, file: { headers: string[]; rows: Record<string, string>[] }, mapping: Record<string, string>) {
    return this.db.tenant(a, async (tx) => this.validateRows(tx, file.rows, mapping));
  }

  private async validateRows(tx: Tx, rows: Record<string, string>[], mapping: Record<string, string>) {
    if (rows.length > 5000) throw new BadRequestException('Máximo de 5.000 linhas por importação');
    const get = (r: Record<string, string>, f: string) => (mapping[f] ? (r[mapping[f]] ?? '').trim() : '');
    const results = [];
    const seen = new Set<string>();
    for (const [i, r] of rows.entries()) {
      const errors: string[] = [];
      const doc = onlyDigits(get(r, 'document'));
      let kind = (get(r, 'kind').toUpperCase() as 'PF' | 'PJ') || (doc.length === 14 ? 'PJ' : 'PF');
      if (!['PF', 'PJ'].includes(kind)) { errors.push('Tipo deve ser PF ou PJ'); kind = 'PF'; }
      const name = get(r, 'name');
      if (!name) errors.push('Nome obrigatório');
      if (doc && kind === 'PF' && !isValidCPF(doc)) errors.push('CPF inválido');
      if (doc && kind === 'PJ' && !isValidCNPJ(doc)) errors.push('CNPJ inválido');
      const email = get(r, 'email').toLowerCase();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push('E-mail inválido');
      const birth = get(r, 'birthDate');
      let birthDate: string | null = null;
      if (birth) {
        const m = birth.match(/^(\d{2})\/(\d{2})\/(\d{4})$/) ?? birth.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) errors.push('Data de nascimento inválida (use dd/mm/aaaa)');
        else birthDate = birth.includes('/') ? `${m[3]}-${m[2]}-${m[1]}` : birth;
      }
      const key = doc || email;
      let action: 'criar' | 'atualizar' | 'ignorar' = 'criar';
      if (key && seen.has(key)) { action = 'ignorar'; errors.push('Duplicado no arquivo'); }
      if (key) seen.add(key);
      // Idempotência: mesmo documento (ou e-mail, se sem documento) atualiza em vez de duplicar.
      const existing = doc ? await tx.contact.findFirst({ where: { document: doc } }) : email ? await tx.contact.findFirst({ where: { email, document: null, mergedIntoId: null } }) : null;
      if (existing && action !== 'ignorar') action = 'atualizar';
      results.push({
        line: i + 2,
        action: errors.length ? 'ignorar' : action,
        existingId: existing?.id ?? null,
        errors,
        data: { kind, name, document: doc || null, email: email || null, phone: get(r, 'phone') || null, birthDate, isClient: /^(s|sim|1|true|x)$/i.test(get(r, 'isClient')), notes: get(r, 'notes') || null },
      });
    }
    return {
      total: results.length,
      create: results.filter((r) => r.action === 'criar').length,
      update: results.filter((r) => r.action === 'atualizar').length,
      errors: results.filter((r) => r.errors.length).length,
      sample: results.slice(0, 20),
      problems: results.filter((r) => r.errors.length).slice(0, 200),
      _all: results,
    };
  }

  async commitImport(a: OrgContext, file: { rows: Record<string, string>[] }, mapping: Record<string, string>) {
    return this.db.tenant(a, async (tx) => {
      const v = await this.validateRows(tx, file.rows, mapping);
      let created = 0, updated = 0;
      for (const r of v._all) {
        if (r.action === 'criar') {
          await tx.contact.create({ data: { ...r.data, birthDate: r.data.birthDate ? new Date(r.data.birthDate) : null, organizationId: a.orgId, createdById: a.userId } });
          created++;
        } else if (r.action === 'atualizar' && r.existingId) {
          const d = Object.fromEntries(Object.entries(r.data).filter(([, val]) => val !== null && val !== '' && val !== false));
          if (d.birthDate) d.birthDate = new Date(d.birthDate as string) as any;
          await tx.contact.update({ where: { id: r.existingId }, data: d });
          updated++;
        }
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.imported', entityType: 'contact', changes: { created, updated, ignored: v.errors }, ip: a.ip });
      return { created, updated, ignored: v.errors, problems: v.problems };
    });
  }

  async exportCsv(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.contact.findMany({ where: { mergedIntoId: null }, orderBy: { name: 'asc' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'contact.exported', entityType: 'contact', changes: { count: rows.length }, ip: a.ip });
      const header = ['id', 'tipo', 'nome', 'documento', 'email', 'telefone', 'nascimento', 'cliente', 'observacoes'];
      const lines = rows.map((c) => [c.id, c.kind, c.name, c.document ?? '', c.email ?? '', c.phone ?? '', c.birthDate?.toISOString().slice(0, 10) ?? '', c.isClient ? 'sim' : 'nao', c.notes ?? ''].map(csvCell).join(';'));
      return '﻿' + [header.join(';'), ...lines].join('\r\n');
    });
  }
}

function csvCell(v: string) {
  // Neutraliza fórmulas (CSV injection) e escapa aspas
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV com ; ou , (detecta pelo cabeçalho), aspas e quebras de linha em campos. */
export function parseCsv(text: string) {
  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const out: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); out.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  const [headers = [], ...data] = out.filter((r) => r.some((c) => c.trim()));
  const h = headers.map((x) => x.trim());
  return { headers: h, rows: data.map((r) => Object.fromEntries(h.map((k, i) => [k, (r[i] ?? '').trim()]))) };
}
