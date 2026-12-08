import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import JSZip from 'jszip';
import { getFile, putFile } from '../attachments/storage';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { nextNumber } from '../cases/cases.service';

const DSR_DAYS = 15; // LGPD art. 19, II
const PORT_HOURS = 72;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

export const DSR_KINDS = ['acesso', 'correcao', 'exclusao', 'portabilidade', 'oposicao', 'informacao'] as const;
export const RECORD_KINDS = ['finalidade', 'suboperador', 'retencao', 'incidente'] as const;

/** Suboperadores que o próprio THEMIS usa — o escritório revisa e completa com o contrato de cada um. */
const SUBPROCESSORS = [
  { title: 'Anthropic (Claude API)', data: { finalidade: 'Funções de IA acionadas por usuários (resumos, minutas, triagem)', dados: 'Trechos de andamentos, publicações e documentos selecionados', pais: 'EUA', usadoQuando: 'Somente quando a IA está configurada e é acionada' } },
  { title: 'ZapSign', data: { finalidade: 'Assinatura eletrônica de contratos', dados: 'Nome, e-mail, telefone/CPF dos signatários e o PDF do contrato', pais: 'Brasil', usadoQuando: 'Quando o escritório conecta a conta e envia para assinatura' } },
  { title: 'Asaas', data: { finalidade: 'Emissão de cobranças (Pix/boleto/cartão)', dados: 'Nome, CPF/CNPJ, e-mail do pagador e valores', pais: 'Brasil', usadoQuando: 'Quando o escritório conecta a conta e emite cobrança' } },
  { title: 'Provedor de e-mail (SMTP)', data: { finalidade: 'Envio de convites, avisos, mensagens e relatórios', dados: 'E-mail do destinatário e conteúdo da mensagem', pais: 'Conforme provedor configurado', usadoQuando: 'Sempre que há envio de e-mail' } },
  { title: 'Hospedagem (servidores e banco de dados)', data: { finalidade: 'Armazenamento e processamento de todos os dados do escritório', dados: 'Todos', pais: 'Conforme contrato de hospedagem', usadoQuando: 'Sempre' } },
];

/** Portabilidade (19.05), titulares e retenção (19.06) e painel LGPD (20.07). */
@Injectable()
export class LgpdService {
  private readonly log = new Logger('LGPD');
  constructor(private db: DbService, private audit: AuditService, private mail: MailService) {}

  // ---------------- painel ----------------

  panel(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      if (!(await tx.lgpdRecord.count({ where: { kind: 'suboperador' } }))) {
        for (const s of SUBPROCESSORS) await tx.lgpdRecord.create({ data: { organizationId: a.orgId, kind: 'suboperador', title: s.title, data: { ...s.data, observacao: 'Pré-cadastrado pelo THEMIS: confira com o contrato do fornecedor.' }, createdById: a.userId } });
      }
      const today = new Date(new Date().toISOString().slice(0, 10));
      const [records, open, overdue, contacts, withBasis, optOut, anonymized, exportsLog] = await Promise.all([
        tx.lgpdRecord.findMany({ orderBy: [{ kind: 'asc' }, { title: 'asc' }] }),
        tx.dataSubjectRequest.count({ where: { status: { in: ['recebida', 'em_analise'] } } }),
        tx.dataSubjectRequest.count({ where: { status: { in: ['recebida', 'em_analise'] }, dueDate: { lt: today } } }),
        tx.contact.count({ where: { mergedIntoId: null, anonymizedAt: null } }),
        tx.contact.count({ where: { mergedIntoId: null, anonymizedAt: null, consentNotes: { not: null } } }),
        tx.contact.count({ where: { messagingOptOut: true } }),
        tx.contact.count({ where: { anonymizedAt: { not: null } } }),
        tx.exportFile.findMany({ orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, kind: true, report: true, format: true, status: true, createdById: true, createdAt: true, downloads: true } }),
      ]);
      return {
        records, requests: { open, overdue },
        contacts: { total: contacts, withLegalBasis: withBasis, withoutLegalBasis: contacts - withBasis, optOut, anonymized },
        exports: exportsLog,
        principles: ['Sigilo profissional (Estatuto da OAB, art. 7º, II) prevalece sobre pedidos que exponham estratégia ou terceiros.', 'Minimização: cadastre só o necessário.', 'Segregação por escritório e controle de acesso por perfil, equipe e sigilo.'],
      };
    });
  }

  saveRecord(a: OrgContext, id: string | null, b: { kind: (typeof RECORD_KINDS)[number]; title: string; data: Record<string, string>; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const r = id
        ? await tx.lgpdRecord.update({ where: { id: (await tx.lgpdRecord.findFirstOrThrow({ where: { id } })).id }, data: { kind: b.kind, title: b.title, data: b.data, active: b.active ?? true } })
        : await tx.lgpdRecord.create({ data: { organizationId: a.orgId, kind: b.kind, title: b.title, data: b.data, active: b.active ?? true, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `lgpd.${b.kind}_saved`, entityType: 'lgpd_record', entityId: r.id, changes: b, ip: a.ip });
      return r;
    });
  }

  // ---------------- solicitações de titulares ----------------

  requests(a: OrgContext, q: { status?: string }) {
    return this.db.tenant(a, (tx) => tx.dataSubjectRequest.findMany({ where: q.status ? { status: q.status } : {}, orderBy: { createdAt: 'desc' }, take: 200 }));
  }

  async createRequest(a: OrgContext, b: { contactId?: string | null; requesterName: string; requesterEmail?: string | null; kind: (typeof DSR_KINDS)[number]; description?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      if (b.contactId && !(await tx.contact.findFirst({ where: { id: b.contactId }, select: { id: true } }))) throw new NotFoundException('Contato não encontrado');
      const r = await tx.dataSubjectRequest.create({ data: { organizationId: a.orgId, number: await nextNumber(tx, a.orgId, 'dsr'), contactId: b.contactId ?? null, requesterName: b.requesterName, requesterEmail: b.requesterEmail ?? null, kind: b.kind, description: b.description ?? null, dueDate: new Date(Date.now() + DSR_DAYS * 86_400_000), createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lgpd.request_created', entityType: 'dsr', entityId: r.id, changes: { kind: b.kind, contactId: b.contactId ?? null }, ip: a.ip });
      return r;
    });
  }

  private async getReq(tx: Tx, id: string) {
    const r = await tx.dataSubjectRequest.findFirst({ where: { id } });
    if (!r) throw new NotFoundException('Solicitação não encontrada');
    if (['concluida', 'recusada'].includes(r.status)) throw new ConflictException('Solicitação encerrada');
    return r;
  }

  /** O que impede apagar: vínculos com processos, contratos e financeiro (dever legal/contratual de guarda). */
  private async retentionFacts(tx: Tx, contactId: string) {
    const [procs, cases, contracts, entries, docs] = await Promise.all([
      tx.processParty.count({ where: { contactId } }), tx.case.count({ where: { clientId: contactId } }), tx.contract.count({ where: { contactId } }),
      tx.finEntry.count({ where: { contactId } }), tx.document.count({ where: { contactId } }),
    ]);
    const out: string[] = [];
    if (procs || cases) out.push(`Parte/cliente em ${procs} processo(s) e ${cases} caso(s): guarda para exercício regular de direitos (LGPD art. 7º, VI; art. 16, I) e deveres profissionais.`);
    if (contracts) out.push(`${contracts} contrato(s): guarda pelo prazo prescricional (CC art. 205/206).`);
    if (entries) out.push(`${entries} lançamento(s) financeiro(s): guarda fiscal/contábil (CTN art. 173-174; 5 anos).`);
    if (docs) out.push(`${docs} documento(s) vinculado(s): avaliar se são prova em processo.`);
    return out;
  }

  /** Avaliação da base jurídica: registra o parecer e mostra a retenção obrigatória encontrada. */
  assess(a: OrgContext, id: string, b: { assessment: string; retention: string[] }) {
    return this.db.tenant(a, async (tx) => {
      const r = await this.getReq(tx, id);
      const facts = r.contactId ? await this.retentionFacts(tx, r.contactId) : [];
      const y = await tx.dataSubjectRequest.update({ where: { id }, data: { status: 'em_analise', assessment: b.assessment, retention: [...new Set([...b.retention, ...facts])], handledById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lgpd.request_assessed', entityType: 'dsr', entityId: id, changes: { assessment: b.assessment, retention: y.retention }, ip: a.ip });
      return { ...y, retentionFound: facts };
    });
  }

  /**
   * Execução: anonimizar (total sem vínculos; parcial — só canais de contato — quando há retenção
   * obrigatória), oposição (para envios) e exportação dos dados do titular. Nunca apaga prova.
   */
  async execute(a: OrgContext, id: string, b: { action: 'anonimizar' | 'oposicao' | 'exportar'; partial?: boolean }) {
    if (b.action === 'exportar') return this.subjectExport(a, id);
    return this.db.tenant(a, async (tx) => {
      const r = await this.getReq(tx, id);
      if (r.status !== 'em_analise') throw new ConflictException('Registre a avaliação da base jurídica antes de executar');
      if (!r.contactId) throw new BadRequestException('Vincule a solicitação a um contato');
      const c = await tx.contact.findFirst({ where: { id: r.contactId } });
      if (!c) throw new NotFoundException('Contato não encontrado');
      let done: Record<string, unknown>;
      if (b.action === 'oposicao') {
        await tx.contact.update({ where: { id: c.id }, data: { messagingOptOut: true, billingOptOut: true, birthdayReminder: false } });
        done = { action: 'oposicao', at: new Date().toISOString(), effect: 'Sem e-mails de mensagens, cobrança e aniversário' };
      } else {
        if (c.anonymizedAt) throw new ConflictException('Contato já anonimizado');
        const facts = await this.retentionFacts(tx, c.id);
        if (facts.length && !b.partial) throw new ConflictException({ message: 'Há dever de guarda: só é possível anonimização parcial (dados de contato), mantendo identificação ligada aos processos/contratos', retention: facts });
        const full = !facts.length;
        await tx.contact.update({ where: { id: c.id }, data: {
          ...(full ? { name: `Titular anonimizado #${r.number}`, document: null, representative: null } : {}),
          email: null, phone: null, birthDate: null, address: {}, notes: null, consentNotes: null, messagingOptOut: true, billingOptOut: true, birthdayReminder: false, anonymizedAt: new Date(),
        } });
        const acc = await tx.portalAccount.findFirst({ where: { contactId: c.id } });
        if (acc) { await tx.portalAccount.update({ where: { id: acc.id }, data: { status: 'suspenso', email: `anonimizado+${acc.id}@invalid`, passwordHash: null } }); await tx.portalSession.updateMany({ where: { accountId: acc.id, revokedAt: null }, data: { revokedAt: new Date() } }); }
        await tx.lead.updateMany({ where: { contactId: c.id }, data: { email: null, phone: null, story: null, ...(full ? { name: `Titular anonimizado #${r.number}` } : {}) } });
        done = { action: full ? 'anonimizacao_total' : 'anonimizacao_parcial', at: new Date().toISOString(), kept: full ? [] : ['nome', 'CPF/CNPJ', 'vínculos com processos, contratos e financeiro'], retention: facts };
      }
      const y = await tx.dataSubjectRequest.update({ where: { id }, data: { actions: [...(r.actions as object[]), { ...done, by: a.userId }] } });
      // auditoria sem os dados pessoais apagados
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `lgpd.${done.action}`, entityType: 'contact', entityId: c.id, changes: { requestId: id, ...done }, ip: a.ip });
      return y;
    });
  }

  async respond(a: OrgContext, id: string, b: { status: 'concluida' | 'recusada'; response: string; notify: boolean }) {
    const r = await this.db.tenant(a, async (tx) => {
      const r = await this.getReq(tx, id);
      if (r.status === 'recebida' && b.status === 'concluida') throw new ConflictException('Avalie a solicitação antes de concluí-la');
      const y = await tx.dataSubjectRequest.update({ where: { id }, data: { status: b.status, response: b.response, closedAt: new Date(), handledById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: `lgpd.request_${b.status}`, entityType: 'dsr', entityId: id, changes: { response: b.response, onTime: new Date() <= new Date(`${day(r.dueDate)}T23:59:59-03:00`) }, ip: a.ip });
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { name: true } });
      return { y, org: org.name };
    });
    if (b.notify && r.y.requesterEmail) await this.mail.send(r.y.requesterEmail, `${r.org}: resposta à sua solicitação LGPD nº ${r.y.number}`, `Olá, ${r.y.requesterName}.\n\n${b.response}\n\n${r.org}`).catch(() => undefined);
    return r.y;
  }

  // ---------------- exportações ----------------

  private async store(a: OrgContext, kind: 'portabilidade' | 'titular', zip: JSZip, params: object) {
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const f = await putFile(a.orgId, buf);
    return { buf, f, params };
  }

  /** Dados de um titular (acesso/portabilidade, LGPD art. 18): JSON estruturado, sem notas internas. */
  async subjectExport(a: OrgContext, id: string) {
    const data = await this.db.tenant(a, async (tx) => {
      const r = await this.getReq(tx, id);
      if (!r.contactId) throw new BadRequestException('Vincule a solicitação a um contato');
      const c = await tx.contact.findFirstOrThrow({ where: { id: r.contactId }, omit: { notes: true } });
      const [cases, parties, messages, entries, docs, consent] = await Promise.all([
        tx.case.findMany({ where: { clientId: c.id }, select: { id: true, number: true, title: true, status: true, createdAt: true } }),
        tx.processParty.findMany({ where: { contactId: c.id }, select: { processId: true, role: true } }),
        tx.message.findMany({ where: { contactId: c.id }, select: { direction: true, channel: true, subject: true, body: true, createdAt: true } }),
        tx.finEntry.findMany({ where: { contactId: c.id }, select: { description: true, dueDate: true, amount: true, status: true } }),
        tx.document.findMany({ where: { contactId: c.id, restricted: false }, select: { id: true, title: true, category: true, createdAt: true } }),
        tx.portalAccount.findFirst({ where: { contactId: c.id }, select: { email: true, status: true, createdAt: true, lastLoginAt: true } }),
      ]);
      const procs = await tx.legalProcess.findMany({ where: { id: { in: parties.map((p) => p.processId) } }, select: { id: true, cnj: true, nonCnjNumber: true, court: true, status: true } });
      return { r, export: { geradoEm: new Date().toISOString(), titular: c, casos: cases, processos: procs.map((p) => ({ ...p, papel: parties.find((x) => x.processId === p.id)?.role })), mensagens: messages, financeiro: entries.map((e) => ({ ...e, amount: e.amount.toFixed(2) })), documentos: docs, portal: consent, observacao: 'Não inclui anotações internas, estratégia ou dados de terceiros protegidos por sigilo profissional.' } };
    });
    const zip = new JSZip();
    zip.file('dados-do-titular.json', JSON.stringify(data.export, null, 2));
    const s = await this.store(a, 'titular', zip, { requestId: id });
    return this.db.tenant(a, async (tx) => {
      const x = await tx.exportFile.create({ data: { organizationId: a.orgId, kind: 'titular', params: { requestId: id }, format: 'zip', status: 'pronto', storageKey: s.f.key, size: s.buf.length, sha256: s.f.sha256, expiresAt: new Date(Date.now() + PORT_HOURS * 3_600_000), createdById: a.userId } });
      await tx.dataSubjectRequest.update({ where: { id }, data: { actions: [...(data.r.actions as object[]), { action: 'exportacao', exportId: x.id, at: new Date().toISOString(), by: a.userId }] } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lgpd.subject_export', entityType: 'dsr', entityId: id, changes: { exportId: x.id, sha256: s.f.sha256 }, ip: a.ip });
      return { exportId: x.id, expiresAt: x.expiresAt };
    });
  }

  /** Portabilidade do escritório (19.05): roda em segundo plano; o status fica em ExportFile. */
  async startPortability(a: OrgContext, b: { includeFiles: boolean }) {
    const x = await this.db.tenant(a, async (tx) => {
      if (await tx.exportFile.findFirst({ where: { kind: 'portabilidade', status: 'gerando', createdAt: { gte: new Date(Date.now() - 3_600_000) } } })) throw new ConflictException('Já existe uma exportação completa em andamento');
      const x = await tx.exportFile.create({ data: { organizationId: a.orgId, kind: 'portabilidade', params: b, format: 'zip', expiresAt: new Date(Date.now() + PORT_HOURS * 3_600_000), createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lgpd.portability_started', entityType: 'export', entityId: x.id, changes: b, ip: a.ip });
      return x;
    });
    const job = this.buildPortability(a, x.id, b.includeFiles).catch(async (e) => {
      this.log.error(`portabilidade ${x.id}: ${(e as Error).message}`);
      await this.db.tenant(a, (tx) => tx.exportFile.update({ where: { id: x.id }, data: { status: 'erro', error: (e as Error).message.slice(0, 300) } }));
    });
    if (process.env.NODE_ENV === 'test') await job;
    return { id: x.id, status: 'gerando' };
  }

  private async buildPortability(a: OrgContext, exportId: string, includeFiles: boolean) {
    const zip = new JSZip();
    const tables: Record<string, { rows: unknown[]; fk: Record<string, string> }> = {};
    const csv = (rows: Record<string, unknown>[]) => {
      if (!rows.length) return '';
      const cols = Object.keys(rows[0]!);
      const cell = (v: unknown) => { let s = v == null ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      return '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\r\n');
    };
    const files: { key: string; path: string }[] = [];
    await this.db.tenant(a, async (tx) => {
      const omitOrg = { organizationId: true } as const;
      tables.contatos = { rows: await tx.contact.findMany({ omit: omitOrg }), fk: { mergedIntoId: 'contatos.id' } };
      tables.casos = { rows: await tx.case.findMany({ omit: omitOrg }), fk: { clientId: 'contatos.id' } };
      tables.partes_caso = { rows: await tx.caseParty.findMany({ omit: omitOrg }), fk: { caseId: 'casos.id', contactId: 'contatos.id' } };
      tables.processos = { rows: (await tx.legalProcess.findMany({ omit: omitOrg })).map((p) => ({ ...p, claimValueCents: p.claimValueCents?.toString() ?? null })), fk: { caseId: 'casos.id' } };
      tables.partes_processo = { rows: await tx.processParty.findMany({ omit: omitOrg }), fk: { processId: 'processos.id', contactId: 'contatos.id' } };
      tables.andamentos = { rows: await tx.processMovement.findMany({ omit: { ...omitOrg, raw: true } }), fk: { processId: 'processos.id' } };
      tables.publicacoes = { rows: await tx.publication.findMany({ omit: omitOrg }), fk: { processId: 'processos.id' } };
      tables.prazos = { rows: await tx.deadline.findMany({ omit: omitOrg }), fk: { processId: 'processos.id', caseId: 'casos.id', publicationId: 'publicacoes.id' } };
      tables.tarefas = { rows: await tx.task.findMany({ omit: omitOrg }), fk: { processId: 'processos.id', caseId: 'casos.id', deadlineId: 'prazos.id' } };
      tables.eventos = { rows: await tx.event.findMany({ omit: omitOrg }), fk: { processId: 'processos.id', caseId: 'casos.id', contactId: 'contatos.id' } };
      tables.contratos = { rows: await tx.contract.findMany({ omit: omitOrg }), fk: { contactId: 'contatos.id', caseId: 'casos.id', processId: 'processos.id' } };
      tables.lancamentos = { rows: (await tx.finEntry.findMany({ omit: omitOrg })).map((e) => ({ ...e, amount: e.amount.toFixed(2) })), fk: { contactId: 'contatos.id', caseId: 'casos.id', processId: 'processos.id', contractId: 'contratos.id' } };
      tables.movimentos_financeiros = { rows: (await tx.finMovement.findMany({ omit: omitOrg })).map((m) => ({ ...m, amount: m.amount.toFixed(2) })), fk: { entryId: 'lancamentos.id' } };
      const docs = await tx.document.findMany({ omit: { ...omitOrg, searchText: true } });
      const versions = await tx.documentVersion.findMany({ where: { documentId: { in: docs.map((d) => d.id) } }, omit: { ...omitOrg } });
      tables.documentos = { rows: docs.map((d) => ({ ...d, arquivo: null as string | null })), fk: { contactId: 'contatos.id', caseId: 'casos.id', processId: 'processos.id', contractId: 'contratos.id' } };
      for (const d of tables.documentos.rows as { id: string; currentVersion: number; title: string; arquivo: string | null }[]) {
        const v = versions.find((x) => x.documentId === d.id && x.version === d.currentVersion);
        if (!v) continue;
        if (v.html !== null) { zip.file(`documentos/${d.id}.html`, v.html); d.arquivo = `documentos/${d.id}.html`; }
        else if (includeFiles && v.storageKey && v.scanStatus !== 'infectado') { const path = `documentos/${d.id}-${(v.filename ?? 'arquivo').replace(/[^\w.\-]+/g, '_')}`; files.push({ key: v.storageKey, path }); d.arquivo = path; }
      }
    });
    for (const f of files) zip.file(f.path, await getFile(f.key));
    for (const [name, t] of Object.entries(tables)) { zip.file(`json/${name}.json`, JSON.stringify(t.rows, null, 1)); zip.file(`csv/${name}.csv`, csv(t.rows as Record<string, unknown>[])); }
    zip.file('LEIAME.json', JSON.stringify({
      formato: 'THEMIS portabilidade v1', geradoEm: new Date().toISOString(),
      conteudo: 'Cada tabela em json/<tabela>.json (fiel aos tipos) e csv/<tabela>.csv (separador ;, UTF-8 com BOM). Todos os registros têm "id" (UUID).',
      relacoes: Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, t.fk])),
      arquivos: includeFiles ? 'Versão atual de cada documento em documentos/ (coluna "arquivo" da tabela documentos)' : 'Arquivos binários não incluídos (minutas em HTML sim)',
      fora: 'Senhas, tokens, credenciais de integrações e registros de auditoria não são exportados.',
      contagem: Object.fromEntries(Object.entries(tables).map(([k, t]) => [k, t.rows.length])),
    }, null, 2));
    const s = await this.store(a, 'portabilidade', zip, {});
    await this.db.tenant(a, async (tx) => {
      await tx.exportFile.update({ where: { id: exportId }, data: { status: 'pronto', storageKey: s.f.key, size: s.buf.length, sha256: s.f.sha256 } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'lgpd.portability_ready', entityType: 'export', entityId: exportId, changes: { sha256: s.f.sha256, size: s.buf.length }, ip: a.ip });
    });
  }

  exports(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.exportFile.findMany({ where: { kind: { in: ['portabilidade', 'titular'] } }, orderBy: { createdAt: 'desc' }, take: 50, omit: { storageKey: true } }));
  }

  async download(a: OrgContext, id: string) {
    const x = await this.db.tenant(a, async (tx) => {
      const x = await tx.exportFile.findFirst({ where: { id, kind: { in: ['portabilidade', 'titular'] } } });
      if (!x || x.status !== 'pronto' || !x.storageKey || x.expiresAt < new Date()) throw new NotFoundException('Arquivo não disponível ou expirado');
      await tx.exportFile.update({ where: { id }, data: { downloads: { increment: 1 } } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'export.downloaded', entityType: 'export', entityId: id, changes: { kind: x.kind }, ip: a.ip });
      return x;
    });
    return { filename: `themis-${x.kind}-${day(x.createdAt)}.zip`, mime: 'application/zip', data: await getFile(x.storageKey!) };
  }
}
