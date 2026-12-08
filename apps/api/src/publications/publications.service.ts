import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, Publication } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { formatCNJ, isValidCNJ, onlyDigits } from '../common/br-docs';
import { DbService, Tx } from '../common/db.service';
import { assertLinks, assertMembers, linkedScope } from '../common/scope';
import { todayIso } from '../common/urgency';
import { visibleProcesses } from '../common/visibility';
import { addDays, calculateDeadline, iso } from '../deadlines/engine';
import { approvedCalendar } from '../deadlines/deadlines.service';
import { contentHash, DjenClient, DjenError, NormalizedPublication } from '../integrations/djen';
import { NotificationsService } from '../notifications/notifications.service';

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO'];
export const PUB_SOURCES = ['djen', 'domicilio', 'manual', 'outro'] as const;
export const PUB_STATUS = ['recebida', 'em_analise', 'em_tratamento', 'tratada'] as const;
export const RELATIONS = ['nova', 'duplicada', 'retificacao', 'republicacao'] as const;
const DEFAULT_OAB_LIMIT = 10;
const MAX_PAGES = 20;
const d = (s: string) => new Date(`${s}T00:00:00Z`);

/** Texto explicativo da cobertura (09.01): cadastrar OAB não significa captura universal. */
export const COVERAGE = {
  djen: 'Captura automática no DJEN (Diário de Justiça Eletrônico Nacional, CNJ) por número de OAB/UF. Cobre apenas comunicações publicadas no DJEN pelos tribunais que já o utilizam.',
  naoCoberto: [
    'Domicílio Judicial Eletrônico (citações e intimações a pessoas jurídicas) — registre manualmente',
    'Diários oficiais que ainda não migraram para o DJEN',
    'Intimações feitas apenas no portal do tribunal (PJe, eproc, e-SAJ…) — registre manualmente',
    'Comunicações em segredo de justiça não divulgadas no DJEN',
  ],
  requisito: 'O DJEN bloqueia consultas de fora do Brasil: o servidor do THEMIS precisa estar hospedado no Brasil.',
};

const REPUB = /\b(republica(c|ç)[aã]o|republicad[oa]|por incorre(c|ç)[aã]o|publicad[oa] novamente)\b/i;
const RETIF = /\b(retifica(c|ç)[aã]o|retificad[oa]|errata|onde se l[eê])\b/i;

@Injectable()
export class PublicationsService {
  private readonly log = new Logger('Publicacoes');
  readonly djen = new DjenClient();

  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  // ---------- OABs monitoradas (09.01) ----------
  listOabs(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const [rows, org] = await Promise.all([tx.monitoredOab.findMany({ orderBy: [{ uf: 'asc' }, { number: 'asc' }] }), tx.organization.findUnique({ where: { id: a.orgId }, select: { limits: true } })]);
      return { rows, limit: ((org?.limits as Record<string, number>)?.oabs ?? DEFAULT_OAB_LIMIT), coverage: COVERAGE, captureEnabled: this.djen.enabled };
    });
  }

  createOab(a: OrgContext, b: { number: string; uf: string; lawyerName?: string | null; lawyerUserId?: string | null }) {
    const number = onlyDigits(b.number).replace(/^0+/, '');
    if (!number || number.length > 7) throw new BadRequestException('Número de OAB inválido');
    const uf = b.uf.toUpperCase();
    if (!UFS.includes(uf)) throw new BadRequestException('UF inválida');
    return this.db.tenant(a, async (tx) => {
      await assertMembers(tx, [b.lawyerUserId]);
      const org = await tx.organization.findUnique({ where: { id: a.orgId }, select: { limits: true } });
      const limit = (org?.limits as Record<string, number>)?.oabs ?? DEFAULT_OAB_LIMIT;
      if ((await tx.monitoredOab.count({ where: { active: true } })) >= limit) throw new ForbiddenException(`Limite do plano atingido (OABs monitoradas: ${limit})`);
      if (await tx.monitoredOab.findFirst({ where: { number, uf } })) throw new ConflictException('OAB já cadastrada');
      const row = await tx.monitoredOab.create({
        data: { organizationId: a.orgId, number, uf, lawyerName: b.lawyerName, lawyerUserId: b.lawyerUserId, status: this.djen.enabled ? 'pendente' : 'nao_configurado', statusReason: this.djen.enabled ? 'Aguardando primeira captura' : 'Captura DJEN desativada (DJEN_ENABLED=0)' },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'oab.create', entityType: 'monitored_oab', entityId: row.id, changes: { number, uf }, ip: a.ip });
      return row;
    });
  }

  updateOab(a: OrgContext, id: string, b: { lawyerName?: string | null; lawyerUserId?: string | null; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const x = await tx.monitoredOab.findFirst({ where: { id } });
      if (!x) throw new NotFoundException('OAB não encontrada');
      await assertMembers(tx, [b.lawyerUserId]);
      const row = await tx.monitoredOab.update({ where: { id }, data: { ...b, ...(b.active === false ? { status: 'pausado', statusReason: 'Pausada pelo escritório' } : b.active === true && !x.active ? { status: 'pendente', statusReason: 'Reativada' } : {}) } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'oab.update', entityType: 'monitored_oab', entityId: id, changes: b, ip: a.ip });
      return row;
    });
  }

  /**
   * Captura de uma OAB no DJEN: janela desde a última data consultada com sucesso (ou 7 dias) até hoje.
   * Idempotente: comunicação já recebida (mesma fonte + id) não é duplicada.
   */
  async captureOab(orgId: string, oabId: string, fetchImpl?: typeof fetch) {
    const oab = await this.db.system((tx) => tx.monitoredOab.findFirst({ where: { id: oabId, organizationId: orgId } }));
    if (!oab || !oab.active) return { status: 'ignorada' as const };
    const today = todayIso();
    const from = oab.capturedUntil ? iso(oab.capturedUntil) : addDays(today, -7);
    const q = { oab: oab.number, uf: oab.uf, from, to: today, pageSize: 100 };
    let created = 0, duplicates = 0, invalid = 0;
    try {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const r = await this.djen.fetchPage({ ...q, page }, fetchImpl);
        invalid += r.invalid;
        for (const item of r.items) {
          const res = await this.db.system((tx) => this.ingest(tx, orgId, item, 'djen', { oabId, assigneeId: oab.lawyerUserId, createdById: null }));
          if (res.created) created++; else duplicates++;
        }
        if (r.items.length + r.invalid < q.pageSize || (r.total != null && page * q.pageSize >= r.total)) break;
        if (page === MAX_PAGES) throw new DjenError(`Mais de ${MAX_PAGES * q.pageSize} comunicações na janela; a captura continuará no próximo ciclo`, 'http');
      }
      await this.db.system((tx) => tx.monitoredOab.update({ where: { id: oabId }, data: { status: 'ativo', statusReason: invalid ? `${invalid} item(ns) com formato não reconhecido ignorado(s)` : null, lastCaptureAt: new Date(), lastCaptureOkAt: new Date(), capturedUntil: d(today) } }));
      return { status: 'ok' as const, created, duplicates, invalid, from, to: today };
    } catch (e) {
      const err = e as DjenError;
      await this.db.system((tx) => tx.monitoredOab.update({ where: { id: oabId }, data: { status: 'falha', statusReason: err.message, lastCaptureAt: new Date() } }));
      this.log.warn(`captura OAB ${oab.number}/${oab.uf}: ${err.message}`);
      return { status: 'erro' as const, error: err.message, kind: err.kind, retryAfterSec: err.retryAfterSec, created };
    }
  }

  /** Grava uma comunicação recebida, com detecção de duplicidade/republicação e sugestão de vínculo. */
  async ingest(tx: Tx, orgId: string, p: NormalizedPublication, source: string, o: { oabId?: string | null; assigneeId?: string | null; createdById?: string | null }) {
    if (p.externalId) {
      const existing = await tx.publication.findFirst({ where: { organizationId: orgId, source, externalId: p.externalId }, select: { id: true } });
      if (existing) return { created: false, id: existing.id };
    }
    // 09.08 — regras verificáveis; ambos os registros são preservados
    let relation = 'nova', relatedId: string | null = null, relationReason: string | null = null;
    const same = await tx.publication.findFirst({ where: { organizationId: orgId, contentHash: p.contentHash }, orderBy: { createdAt: 'asc' }, select: { id: true, source: true } });
    if (same) {
      relation = 'duplicada'; relatedId = same.id;
      relationReason = `Mesmo texto e mesmo número de processo de comunicação já recebida (${same.source}); hash de conteúdo idêntico`;
    } else if (p.cnj && (REPUB.test(p.text) || RETIF.test(p.text))) {
      const prev = await tx.publication.findFirst({ where: { organizationId: orgId, cnj: p.cnj, relation: { not: 'duplicada' }, availableAt: { lte: d(p.availableAt) } }, orderBy: [{ availableAt: 'desc' }, { createdAt: 'desc' }], select: { id: true } });
      relation = RETIF.test(p.text) ? 'retificacao' : 'republicacao';
      relatedId = prev?.id ?? null;
      relationReason = `O texto contém termo de ${relation === 'retificacao' ? 'retificação' : 'republicação'}${prev ? '; relacionada à comunicação anterior do mesmo processo' : '; nenhuma comunicação anterior do processo encontrada'}. Conferir: pode reabrir prazo.`;
    }
    // 09.04 — sugestão por número; nunca vínculo automático
    let suggestedProcessId: string | null = null, linkStatus = 'nao_vinculada';
    const candidates = p.cnj
      ? await tx.legalProcess.findMany({ where: { organizationId: orgId, cnj: p.cnj }, select: { id: true } })
      : p.processNumberRaw && onlyDigits(p.processNumberRaw).length >= 5
        ? await tx.legalProcess.findMany({ where: { organizationId: orgId, nonCnjNumber: p.processNumberRaw.trim() }, select: { id: true } })
        : [];
    if (candidates.length === 1) { suggestedProcessId = candidates[0].id; linkStatus = 'sugerida'; } else if (candidates.length > 1) linkStatus = 'ambigua';

    const row = await tx.publication.create({
      data: {
        organizationId: orgId, source, externalId: p.externalId || null, oabId: o.oabId ?? null, availableAt: d(p.availableAt),
        publishedAt: await this.publishedAt(tx, orgId, p), court: p.court, organ: p.organ, kind: p.kind, docType: p.docType, className: p.className,
        cnj: p.cnj, processNumberRaw: p.processNumberRaw, text: p.text, link: p.link, recipients: p.recipients, lawyers: p.lawyers,
        raw: (p.raw ?? undefined) as Prisma.InputJsonValue | undefined, contentHash: p.contentHash, suggestedProcessId, linkStatus,
        assigneeId: o.assigneeId ?? null, relation, relatedId, relationReason, createdById: o.createdById ?? null,
        risk: /\b(cita(c|ç)[aã]o|senten(c|ç)a|tutela|liminar|penhora|audi[eê]ncia)\b/i.test(p.text) ? 'alto' : 'normal',
      },
    });
    if (linkStatus === 'ambigua' && o.assigneeId) {
      await tx.task.create({
        data: { organizationId: orgId, title: 'Conciliar publicação com processo (número ambíguo)', description: `Mais de um processo corresponde ao número ${p.processNumberRaw}. Confirme o vínculo correto na publicação.`, publicationId: row.id, assigneeId: o.assigneeId, createdById: o.createdById ?? o.assigneeId, priority: 'normal' },
      });
    }
    if (o.assigneeId && o.assigneeId !== o.createdById) {
      await this.notif.notify(tx, { orgId, userIds: [o.assigneeId], kind: 'publicacao', title: `Nova publicação${p.court ? ` — ${p.court}` : ''}`, body: `${p.kind ?? 'Comunicação'}${p.cnj ? ` no processo ${formatCNJ(p.cnj)}` : ''}${relation !== 'nova' ? ` (possível ${relation})` : ''}`, link: `/publicacoes/${row.id}`, sourceType: 'publication', sourceId: row.id, dedupKey: `publication:${row.id}` });
    }
    return { created: true, id: row.id };
  }

  /** Data considerada de publicação: 1º dia útil após a disponibilização (Lei 11.419/2006, art. 4º, § 3º). */
  private async publishedAt(tx: Tx, orgId: string, p: NormalizedPublication) {
    try {
      const r = calculateDeadline({ procedure: 'cpc', eventType: 'disponibilizacao_dje', eventDate: p.availableAt, days: 1, court: p.court, calendar: await approvedCalendar(tx, orgId) });
      return r.publicationDate ? d(r.publicationDate) : null;
    } catch {
      return null;
    }
  }

  // ---------- Caixa de entrada (09.02) ----------
  async list(a: OrgContext, f: { source?: string; status?: string; processId?: string; clientId?: string; from?: string; to?: string; assigneeId?: string; mine?: boolean; unread?: boolean; risk?: string; linkStatus?: string; relation?: string; oabId?: string; pending?: boolean; q?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      let clientProcessIds: string[] | null = null;
      if (f.clientId) {
        const [byParty, byCase] = await Promise.all([
          tx.processParty.findMany({ where: { contactId: f.clientId, endedAt: null }, select: { processId: true } }),
          tx.legalProcess.findMany({ where: { case: { clientId: f.clientId } }, select: { id: true } }),
        ]);
        clientProcessIds = [...byParty.map((x) => x.processId), ...byCase.map((x) => x.id)];
      }
      const where: Prisma.PublicationWhereInput = {
        AND: [
          await linkedScope(tx, a, { process: true, case: false }),
          f.source ? { source: f.source } : {},
          f.status ? { status: f.status } : {},
          f.pending ? { status: { not: 'tratada' } } : {},
          f.processId ? { processId: f.processId } : {},
          clientProcessIds ? { processId: { in: clientProcessIds } } : {},
          f.from ? { availableAt: { gte: d(f.from) } } : {},
          f.to ? { availableAt: { lte: d(f.to) } } : {},
          f.assigneeId ? { assigneeId: f.assigneeId } : {},
          f.mine ? { OR: [{ assigneeId: a.userId }, { reviewerId: a.userId }] } : {},
          f.unread ? { readAt: null } : {},
          f.risk ? { risk: f.risk } : {},
          f.linkStatus ? { linkStatus: f.linkStatus } : {},
          f.relation ? { relation: f.relation } : {},
          f.oabId ? { oabId: f.oabId } : {},
          f.q ? { OR: [{ text: { contains: f.q, mode: 'insensitive' } }, { cnj: { contains: onlyDigits(f.q) || '#' } }, { organ: { contains: f.q, mode: 'insensitive' } }] } : {},
        ],
      };
      const [total, rows, counts] = await Promise.all([
        tx.publication.count({ where }),
        tx.publication.findMany({ where, orderBy: [{ availableAt: 'desc' }, { createdAt: 'desc' }], skip: (f.page - 1) * f.pageSize, take: f.pageSize, omit: { raw: true } }),
        tx.publication.groupBy({ by: ['status'], where: await linkedScope(tx, a, { process: true, case: false }), _count: true }),
      ]);
      return { total, rows: rows.map((r) => ({ ...r, text: r.text.length > 600 ? `${r.text.slice(0, 600)}…` : r.text, availableAt: iso(r.availableAt), publishedAt: r.publishedAt ? iso(r.publishedAt) : null })), counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
    });
  }

  private async get(tx: Tx, a: OrgContext, id: string) {
    const x = await tx.publication.findFirst({ where: { AND: [{ id }, await linkedScope(tx, a, { process: true, case: false })] } });
    if (!x) throw new NotFoundException('Publicação não encontrada');
    return x;
  }

  // ---------- Leitura e análise (09.03) ----------
  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      const procIds = [x.processId, x.suggestedProcessId].filter((v): v is string => !!v);
      const vis = await visibleProcesses(tx, a);
      const [procs, related, relatedBy, deadlines, tasks, events, oab, history, analyses] = await Promise.all([
        procIds.length ? tx.legalProcess.findMany({ where: { AND: [{ id: { in: procIds } }, vis] }, select: { id: true, cnj: true, nonCnjNumber: true, court: true, organ: true, caseId: true } }) : [],
        x.relatedId ? tx.publication.findFirst({ where: { id: x.relatedId }, select: { id: true, availableAt: true, source: true, kind: true, status: true } }) : null,
        tx.publication.findMany({ where: { relatedId: id }, select: { id: true, availableAt: true, source: true, relation: true, status: true } }),
        tx.deadline.findMany({ where: { publicationId: id }, select: { id: true, title: true, status: true, calculatedDate: true, validatedDate: true } }),
        tx.task.findMany({ where: { publicationId: id }, select: { id: true, title: true, status: true, dueAt: true } }),
        tx.event.findMany({ where: { publicationId: id }, select: { id: true, title: true, type: true, startsAt: true, status: true } }),
        x.oabId ? tx.monitoredOab.findFirst({ where: { id: x.oabId }, select: { number: true, uf: true, lawyerName: true } }) : null,
        tx.auditLog.findMany({ where: { entityType: 'publication', entityId: id }, orderBy: { createdAt: 'asc' }, select: { action: true, actorId: true, createdAt: true, changes: true } }),
        tx.aiAnalysis.findMany({ where: { entityType: 'publication', entityId: id }, orderBy: { createdAt: 'desc' } }),
      ]);
      const pm = new Map(procs.map((p) => [p.id, p]));
      return {
        ...x, availableAt: iso(x.availableAt), publishedAt: x.publishedAt ? iso(x.publishedAt) : null,
        process: x.processId ? pm.get(x.processId) ?? null : null,
        suggestedProcess: x.suggestedProcessId ? pm.get(x.suggestedProcessId) ?? null : null,
        related, relatedBy, activities: { deadlines, tasks, events }, oab, history, analyses,
        prefill: this.prefill(x),
      };
    });
  }

  /** Pré-preenchimento para criar prazo/tarefa/audiência a partir da publicação (09.05). */
  private prefill(x: Publication) {
    return {
      deadline: { publicationId: x.id, processId: x.processId, eventType: x.source === 'djen' ? 'disponibilizacao_dje' : 'intimacao', eventDate: iso(x.availableAt), court: x.court },
      task: { publicationId: x.id, processId: x.processId, title: `Tratar ${x.kind ?? 'publicação'}${x.cnj ? ` — ${formatCNJ(x.cnj)}` : ''}` },
      event: { publicationId: x.id, processId: x.processId, court: x.court, type: 'audiencia' },
    };
  }

  /** Registro manual (Domicílio Eletrônico, portal do tribunal, outra fonte) — 09.02. */
  create(a: OrgContext, b: { source: 'domicilio' | 'manual' | 'outro'; availableAt: string; court?: string | null; organ?: string | null; kind?: string | null; processNumber?: string | null; text: string; link?: string | null; assigneeId?: string | null; externalId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      await assertMembers(tx, [b.assigneeId]);
      const digits = onlyDigits(b.processNumber ?? '');
      const p: NormalizedPublication = {
        externalId: b.externalId?.trim() || '', availableAt: b.availableAt, court: b.court?.toUpperCase() ?? null, organ: b.organ ?? null, kind: b.kind ?? null, docType: null, className: null,
        cnj: digits.length === 20 && isValidCNJ(digits) ? digits : null, processNumberRaw: b.processNumber ?? null, text: b.text, link: b.link ?? null, recipients: [], lawyers: [],
        contentHash: contentHash(b.text, b.processNumber ?? null), raw: null,
      };
      const r = await this.ingest(tx, a.orgId, p, b.source, { assigneeId: b.assigneeId ?? a.userId, createdById: a.userId });
      if (!r.created) throw new ConflictException('Comunicação já registrada com este identificador');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'publication.create', entityType: 'publication', entityId: r.id, changes: { source: b.source, availableAt: b.availableAt }, ip: a.ip });
      return tx.publication.findFirstOrThrow({ where: { id: r.id } });
    });
  }

  markRead(a: OrgContext, id: string, read: boolean) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      return tx.publication.update({ where: { id }, data: { readAt: read ? x.readAt ?? new Date() : null, ...(read && x.status === 'recebida' ? { status: 'em_analise' } : {}) } });
    });
  }

  /** Observações do escritório: painel separado; o texto original nunca é alterado (09.03). */
  updateMeta(a: OrgContext, id: string, b: { notes?: string | null; risk?: string; assigneeId?: string | null; reviewerId?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      await assertMembers(tx, [b.assigneeId, b.reviewerId]);
      const y = await tx.publication.update({ where: { id }, data: b });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'publication.update', entityType: 'publication', entityId: id, changes: { before: { notes: x.notes, risk: x.risk, assigneeId: x.assigneeId, reviewerId: x.reviewerId }, after: b }, ip: a.ip });
      if (b.assigneeId && b.assigneeId !== x.assigneeId && b.assigneeId !== a.userId) {
        await this.notif.notify(tx, { orgId: a.orgId, userIds: [b.assigneeId], kind: 'publicacao', title: 'Publicação atribuída a você', link: `/publicacoes/${id}`, sourceType: 'publication', sourceId: id, dedupKey: `publication:${id}:assign:${b.assigneeId}:${Date.now()}` });
      }
      return y;
    });
  }

  /** Vínculo confirmado por pessoa (09.04). */
  link(a: OrgContext, id: string, processId: string | null, reason?: string | null) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      if (processId) {
        await assertLinks(tx, a, { processId });
        const p = await tx.legalProcess.findFirstOrThrow({ where: { id: processId }, select: { cnj: true } });
        if (x.cnj && p.cnj && p.cnj !== x.cnj && !reason?.trim()) throw new BadRequestException('O número do processo difere do número da publicação: informe a justificativa');
      } else if (!reason?.trim()) throw new BadRequestException('Informe o motivo para desfazer o vínculo');
      const y = await tx.publication.update({ where: { id }, data: processId ? { processId, linkStatus: 'vinculada', linkedById: a.userId, linkedAt: new Date() } : { processId: null, linkStatus: x.suggestedProcessId ? 'sugerida' : 'nao_vinculada', linkedById: null, linkedAt: null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: processId ? 'publication.link' : 'publication.unlink', entityType: 'publication', entityId: id, changes: { from: x.processId, to: processId, reason: reason ?? null }, ip: a.ip });
      return y;
    });
  }

  /** Classificação de duplicidade/republicação confirmada ou corrigida por pessoa (09.08). */
  setRelation(a: OrgContext, id: string, b: { relation: (typeof RELATIONS)[number]; relatedId?: string | null; reason: string }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      if (b.relation !== 'nova' && !b.relatedId) throw new BadRequestException('Indique a publicação relacionada');
      if (b.relatedId) {
        if (b.relatedId === id) throw new BadRequestException('Uma publicação não pode se relacionar consigo mesma');
        await this.get(tx, a, b.relatedId);
      }
      const y = await tx.publication.update({ where: { id }, data: { relation: b.relation, relatedId: b.relation === 'nova' ? null : b.relatedId, relationReason: `${b.reason} (classificação manual)` } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'publication.relation', entityType: 'publication', entityId: id, changes: { from: { relation: x.relation, relatedId: x.relatedId }, to: b }, ip: a.ip });
      return y;
    });
  }

  /**
   * Estados (09.07): Recebida → Em análise → Em tratamento → Tratada.
   * Concluir exige atividade originada (prazo/tarefa/evento) ou justificativa. Reabrir preserva histórico.
   */
  transition(a: OrgContext, id: string, b: { to: (typeof PUB_STATUS)[number]; note?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      const x = await this.get(tx, a, id);
      const note = b.note?.trim() || null;
      const order = PUB_STATUS.indexOf(b.to), cur = PUB_STATUS.indexOf(x.status as (typeof PUB_STATUS)[number]);
      if (b.to === x.status) throw new ConflictException('A publicação já está nesse estado');
      const data: Prisma.PublicationUpdateInput = { status: b.to };
      if (b.to === 'tratada') {
        const n = (await tx.deadline.count({ where: { publicationId: id } })) + (await tx.task.count({ where: { publicationId: id } })) + (await tx.event.count({ where: { publicationId: id } }));
        if (!n && !note) throw new BadRequestException('Para concluir, crie um prazo, tarefa ou compromisso a partir da publicação, ou justifique (ex.: mero expediente, sem providência)');
        if (x.relation === 'nova' && x.linkStatus !== 'vinculada' && !note) throw new BadRequestException('Vincule a publicação a um processo ou justifique a conclusão sem vínculo');
        Object.assign(data, { treatedAt: new Date(), treatedById: a.userId, treatmentNote: note, readAt: x.readAt ?? new Date() });
      } else if (order < cur) {
        if (!note) throw new BadRequestException('Informe o motivo da reabertura');
        if (x.status === 'tratada') Object.assign(data, { treatedAt: null, treatedById: null });
      }
      const y = await tx.publication.update({ where: { id }, data });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: order < cur ? 'publication.reopen' : 'publication.status', entityType: 'publication', entityId: id, changes: { from: x.status, to: b.to, note }, ip: a.ip });
      return y;
    });
  }

  /** Captura manual imediata (botão "Capturar agora"). */
  async captureNow(a: OrgContext, oabId: string) {
    const exists = await this.db.tenant(a, (tx) => tx.monitoredOab.findFirst({ where: { id: oabId }, select: { id: true } }));
    if (!exists) throw new NotFoundException('OAB não encontrada');
    if (!this.djen.enabled) throw new ConflictException('Captura DJEN desativada neste servidor (DJEN_ENABLED=0)');
    return this.captureOab(a.orgId, oabId);
  }

  /** Lista de processos visíveis para o seletor de vínculo (busca por número). */
  searchProcesses(a: OrgContext, q: string) {
    return this.db.tenant(a, async (tx) => {
      const digits = onlyDigits(q);
      return tx.legalProcess.findMany({
        where: { AND: [await visibleProcesses(tx, a), { OR: [...(digits ? [{ cnj: { contains: digits } }] : []), { nonCnjNumber: { contains: q, mode: 'insensitive' as const } }, { subject: { contains: q, mode: 'insensitive' as const } }] }] },
        select: { id: true, cnj: true, nonCnjNumber: true, court: true, subject: true }, take: 20,
      });
    });
  }
}
