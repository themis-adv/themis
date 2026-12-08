import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Visibility } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AuditService, diff } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { formatCNJ, isValidCNJ, onlyDigits } from '../common/br-docs';
import { DbService, Tx } from '../common/db.service';
import { visibleCases, visibleProcesses } from '../common/visibility';
import { DatajudClient, DatajudError, NormalizedProcess } from '../integrations/datajud';
import { NotificationsService } from '../notifications/notifications.service';
import { OrgService } from '../org/org.service';
import { emit } from '../common/events';

export const PARTY_ROLES = ['cliente', 'parte_contraria', 'testemunha', 'perito', 'representante', 'correspondente', 'advogado', 'terceiro'] as const;
export const LINK_KINDS = ['recurso', 'incidente', 'apenso', 'dependente', 'conexo'] as const;
export const OUTCOMES = ['procedente', 'parcialmente_procedente', 'improcedente', 'acordo', 'extinto_sem_merito', 'desistencia', 'outro'] as const;

export interface ProcessInput {
  cnj?: string | null;
  nonCnjNumber?: string | null;
  caseId?: string | null;
  court?: string | null;
  organ?: string | null;
  className?: string | null;
  subject?: string | null;
  phase?: string | null;
  area?: string | null;
  claimValueCents?: number | null;
  secret?: boolean;
  visibility?: Visibility;
  teamId?: string | null;
  responsibleId: string;
  priority?: string;
  tags?: string[];
  isPrimary?: boolean;
}

function pick<T extends object, K extends keyof T>(o: T, keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) as Pick<T, K>;
}

@Injectable()
export class ProcessesService {
  datajud = new DatajudClient();

  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService, private org: OrgService) {}

  async getVisible(tx: Tx, a: OrgContext, id: string) {
    const p = await tx.legalProcess.findFirst({ where: { AND: [{ id }, await visibleProcesses(tx, a)] } });
    if (!p) throw new NotFoundException('Processo não encontrado');
    return p;
  }

  private normalizeNumber(d: Partial<ProcessInput>) {
    if (d.cnj) {
      const c = onlyDigits(d.cnj);
      if (!isValidCNJ(c)) throw new BadRequestException({ message: 'Número CNJ inválido (dígito verificador não confere)', issues: [{ path: 'cnj', message: 'Número CNJ inválido' }] });
      return { cnj: c, nonCnjNumber: null };
    }
    if (d.nonCnjNumber?.trim()) return { cnj: null, nonCnjNumber: d.nonCnjNumber.trim() };
    return null;
  }

  private async validateRefs(tx: Tx, a: OrgContext, d: Partial<ProcessInput>) {
    if (d.caseId) {
      const c = await tx.case.findFirst({ where: { AND: [{ id: d.caseId }, await visibleCases(tx, a)] } });
      if (!c) throw new BadRequestException('Caso inválido');
    }
    if (d.responsibleId && !(await tx.membership.findFirst({ where: { organizationId: a.orgId, userId: d.responsibleId, status: 'ACTIVE' } }))) {
      throw new BadRequestException('Responsável não pertence ao escritório');
    }
    if (d.teamId && !(await tx.team.findUnique({ where: { id: d.teamId } }))) throw new BadRequestException('Equipe inválida');
    if (d.visibility === 'TEAM' && !d.teamId) throw new BadRequestException('Selecione a equipe para compartilhar');
  }

  async createInTx(tx: Tx, a: OrgContext, d: ProcessInput, source: 'manual' | 'datajud' = 'manual') {
    const num = this.normalizeNumber(d);
    if (!num) throw new BadRequestException({ message: 'Informe o número CNJ ou marque a exceção de processo sem padrão CNJ', issues: [{ path: 'cnj', message: 'Obrigatório' }] });
    await this.validateRefs(tx, a, d);
    await this.org.checkLimit(tx, a, 'processes');
    if (num.cnj && (await tx.legalProcess.findFirst({ where: { cnj: num.cnj } }))) {
      throw new ConflictException({ message: 'Este processo já está cadastrado no escritório', code: 'DUPLICATE_CNJ' });
    }
    const fields = pick(d, ['caseId', 'court', 'organ', 'className', 'subject', 'phase', 'area', 'secret', 'visibility', 'teamId', 'responsibleId', 'priority', 'tags', 'isPrimary']);
    const p = await tx.legalProcess.create({
      data: { ...fields, responsibleId: d.responsibleId, ...num, claimValueCents: d.claimValueCents != null ? BigInt(d.claimValueCents) : null, organizationId: a.orgId, source },
    });
    await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.created', entityType: 'process', entityId: p.id, changes: { cnj: p.cnj ?? p.nonCnjNumber, source, caseId: p.caseId }, ip: a.ip });
    if (d.caseId) {
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.process_linked', entityType: 'case', entityId: d.caseId, changes: { processId: p.id, cnj: p.cnj }, ip: a.ip });
      const c = await tx.case.findUniqueOrThrow({ where: { id: d.caseId } });
      // Cliente do caso entra como parte (cliente) do processo
      await tx.processParty.create({ data: { organizationId: a.orgId, processId: p.id, contactId: c.clientId, role: 'cliente', isClient: true } });
    }
    return p;
  }

  create(a: OrgContext, d: ProcessInput) {
    return this.db.tenant(a, (tx) => this.createInTx(tx, a, d));
  }

  /** Judicializar caso (06.04): cria processo vinculado, preserva histórico e mantém o caso rastreável. */
  judicialize(a: OrgContext, caseId: string, d: Omit<ProcessInput, 'caseId'> & { filedAt?: string }) {
    return this.db.tenant(a, async (tx) => {
      const c = await tx.case.findFirst({ where: { AND: [{ id: caseId }, await visibleCases(tx, a)] } });
      if (!c) throw new NotFoundException('Caso não encontrado');
      if (['concluido', 'arquivado'].includes(c.status)) throw new BadRequestException('Reabra o caso antes de judicializar');
      const hasPrimary = await tx.legalProcess.count({ where: { caseId, isPrimary: true } });
      const p = await this.createInTx(tx, a, { ...d, caseId, isPrimary: !hasPrimary, visibility: d.visibility ?? c.visibility, teamId: d.teamId ?? c.teamId, area: d.area ?? c.area });
      if (c.status === 'aberto') await tx.case.update({ where: { id: caseId }, data: { status: 'em_andamento' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'case.judicialized', entityType: 'case', entityId: caseId, changes: { processId: p.id, cnj: p.cnj, ajuizamento: d.filedAt ?? null }, ip: a.ip });
      return p;
    });
  }

  list(a: OrgContext, f: { q?: string; court?: string; area?: string; phase?: string; status?: string; responsibleId?: string; teamId?: string; clientId?: string; priority?: string; tag?: string; monitoring?: string; page: number; pageSize: number }) {
    return this.db.tenant(a, async (tx) => {
      const digits = f.q ? onlyDigits(f.q) : '';
      const where: Prisma.LegalProcessWhereInput = {
        AND: [
          await visibleProcesses(tx, a),
          {
            court: f.court, area: f.area, phase: f.phase, status: f.status, responsibleId: f.responsibleId, teamId: f.teamId, priority: f.priority, monitoring: f.monitoring,
            ...(f.tag ? { tags: { has: f.tag } } : {}),
            ...(f.clientId ? { parties: { some: { contactId: f.clientId, isClient: true, endedAt: null } } } : {}),
            ...(f.q ? { OR: [
              ...(digits.length >= 4 ? [{ cnj: { contains: digits } }] : []),
              { nonCnjNumber: { contains: f.q, mode: 'insensitive' as const } },
              { className: { contains: f.q, mode: 'insensitive' as const } },
              { subject: { contains: f.q, mode: 'insensitive' as const } },
            ] } : {}),
          },
        ],
      };
      const [rows, total] = await Promise.all([
        tx.legalProcess.findMany({ where, orderBy: { updatedAt: 'desc' }, skip: (f.page - 1) * f.pageSize, take: f.pageSize, include: { parties: { where: { isClient: true, endedAt: null }, select: { contactId: true } } } }),
        tx.legalProcess.count({ where }),
      ]);
      const contacts = await tx.contact.findMany({ where: { id: { in: rows.flatMap((r) => r.parties.map((p) => p.contactId)) } }, select: { id: true, name: true } });
      return {
        total,
        rows: rows.map(({ parties, ...r }) => ({ ...r, cnjFormatted: r.cnj ? formatCNJ(r.cnj) : null, clients: parties.map((p) => contacts.find((c) => c.id === p.contactId)?.name).filter(Boolean) })),
      };
    });
  }

  /** Ficha completa (07.05). */
  detail(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const p = await this.getVisible(tx, a, id);
      const procWhere = await visibleProcesses(tx, a);
      const [parties, movements, linksFrom, linksTo, grants, runs, history] = await Promise.all([
        tx.processParty.findMany({ where: { processId: id }, orderBy: [{ endedAt: 'asc' }, { startedAt: 'asc' }] }),
        tx.processMovement.findMany({ where: { processId: id }, orderBy: { occurredAt: 'desc' }, take: 500, omit: { raw: true } }),
        tx.processLink.findMany({ where: { fromId: id } }),
        tx.processLink.findMany({ where: { toId: id } }),
        tx.accessGrant.findMany({ where: { entityType: 'process', entityId: id } }),
        tx.connectorRun.findMany({ where: { processId: id }, orderBy: { startedAt: 'desc' }, take: 10 }),
        tx.auditLog.findMany({ where: { entityType: 'process', entityId: id }, orderBy: { seq: 'desc' }, take: 100 }),
      ]);
      const relatedIds = [...linksFrom.map((l) => l.toId), ...linksTo.map((l) => l.fromId)];
      const related = await tx.legalProcess.findMany({ where: { AND: [{ id: { in: relatedIds } }, procWhere] }, select: { id: true, cnj: true, nonCnjNumber: true, className: true, status: true } });
      const contacts = await tx.contact.findMany({ where: { id: { in: parties.map((x) => x.contactId) } }, select: { id: true, name: true, kind: true, document: true } });
      const theCase = p.caseId ? await tx.case.findFirst({ where: { AND: [{ id: p.caseId }, await visibleCases(tx, a)] }, select: { id: true, number: true, title: true } }) : null;
      return {
        process: { ...p, cnjFormatted: p.cnj ? formatCNJ(p.cnj) : null },
        case: theCase,
        parties: parties.map((x) => ({ ...x, contact: contacts.find((c) => c.id === x.contactId) })),
        movements,
        links: [
          ...linksFrom.map((l) => ({ id: l.id, kind: l.kind, direction: 'dependente', process: related.find((r) => r.id === l.toId) ?? null })),
          ...linksTo.map((l) => ({ id: l.id, kind: l.kind, direction: 'principal', process: related.find((r) => r.id === l.fromId) ?? null })),
        ],
        grants,
        runs,
        history: history.map((h) => ({ ...h, seq: h.seq.toString() })),
        indicators: {
          movimentos: movements.length,
          ultimoMovimento: movements[0]?.occurredAt ?? null,
          diasSemMovimento: movements[0] ? Math.floor((Date.now() - movements[0].occurredAt.getTime()) / 86_400_000) : null,
        },
      };
    });
  }

  update(a: OrgContext, id: string, d: Partial<ProcessInput>) {
    return this.db.tenant(a, async (tx) => {
      const before = await this.getVisible(tx, a, id);
      if ((d.secret !== undefined || d.visibility !== undefined) && before.responsibleId !== a.userId && a.roleKey !== 'admin') {
        throw new ForbiddenException('Só o responsável ou um administrador altera sigilo e acesso');
      }
      const num: { cnj?: string | null; nonCnjNumber?: string | null } | null = d.cnj !== undefined || d.nonCnjNumber !== undefined ? this.normalizeNumber({ cnj: d.cnj ?? null, nonCnjNumber: d.nonCnjNumber ?? null }) : {};
      if (num === null) throw new BadRequestException('Número do processo obrigatório');
      await this.validateRefs(tx, a, { ...d, teamId: d.teamId ?? before.teamId, visibility: d.visibility ?? before.visibility });
      if (num.cnj && num.cnj !== before.cnj && (await tx.legalProcess.findFirst({ where: { cnj: num.cnj } }))) throw new ConflictException('Número já cadastrado');
      const data = { ...d, ...num, claimValueCents: d.claimValueCents !== undefined ? (d.claimValueCents == null ? null : BigInt(d.claimValueCents)) : undefined };
      const p = await tx.legalProcess.update({ where: { id }, data });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.updated', entityType: 'process', entityId: id, changes: diff(before, data), ip: a.ip });
      return p;
    });
  }

  // ---------- Partes e polos (07.04) ----------

  addParty(a: OrgContext, id: string, d: { contactId: string; role: string; pole?: string | null }) {
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, id);
      if (!(await tx.contact.findFirst({ where: { id: d.contactId, mergedIntoId: null } }))) throw new BadRequestException('Contato inválido');
      const dup = await tx.processParty.findFirst({ where: { processId: id, contactId: d.contactId, role: d.role, endedAt: null } });
      if (dup) throw new ConflictException('Esta pessoa já está no processo com este papel');
      // Conflito de interesse: mesma pessoa como cliente e parte contrária
      const opposite = await tx.processParty.findFirst({ where: { processId: id, contactId: d.contactId, endedAt: null, role: d.role === 'cliente' ? 'parte_contraria' : d.role === 'parte_contraria' ? 'cliente' : '__none__' } });
      if (opposite) throw new ConflictException('Conflito: a mesma pessoa não pode ser cliente e parte contrária no processo');
      const party = await tx.processParty.create({ data: { organizationId: a.orgId, processId: id, contactId: d.contactId, role: d.role, pole: d.pole ?? null, isClient: d.role === 'cliente' } });
      if (d.role === 'cliente') await tx.contact.update({ where: { id: d.contactId }, data: { isClient: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.party_added', entityType: 'process', entityId: id, changes: { contactId: d.contactId, role: d.role, pole: d.pole }, ip: a.ip });
      return party;
    });
  }

  /** Encerra a participação (ex.: troca de procurador) mantendo o histórico. */
  endParty(a: OrgContext, id: string, partyId: string) {
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, id);
      const p = await tx.processParty.findFirst({ where: { id: partyId, processId: id, endedAt: null } });
      if (!p) throw new NotFoundException('Participação não encontrada');
      await tx.processParty.update({ where: { id: partyId }, data: { endedAt: new Date() } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.party_ended', entityType: 'process', entityId: id, changes: { contactId: p.contactId, role: p.role }, ip: a.ip });
    });
  }

  // ---------- Relações processuais (07.06, 06.05) ----------

  async link(a: OrgContext, fromId: string, toId: string, kind: string) {
    if (fromId === toId) throw new BadRequestException('Um processo não pode depender de si mesmo');
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, fromId);
      await this.getVisible(tx, a, toId);
      // Impede ciclos: toId não pode alcançar fromId
      const reach: { id: string }[] = await tx.$queryRaw`
        WITH RECURSIVE r(id) AS (SELECT ${toId}::uuid UNION SELECT l."toId" FROM "ProcessLink" l JOIN r ON l."fromId" = r.id)
        SELECT id::text FROM r WHERE id = ${fromId}::uuid`;
      if (reach.length) throw new BadRequestException('Vínculo criaria ciclo entre processos');
      const l = await tx.processLink.create({ data: { organizationId: a.orgId, fromId, toId, kind } });
      await tx.legalProcess.update({ where: { id: toId }, data: { isPrimary: false } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.linked', entityType: 'process', entityId: fromId, changes: { toId, kind }, ip: a.ip });
      return l;
    });
  }

  unlink(a: OrgContext, id: string, linkId: string) {
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, id);
      const l = await tx.processLink.findFirst({ where: { id: linkId, OR: [{ fromId: id }, { toId: id }] } });
      if (!l) throw new NotFoundException('Vínculo não encontrado');
      await tx.processLink.delete({ where: { id: linkId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.unlinked', entityType: 'process', entityId: l.fromId, changes: { toId: l.toId, kind: l.kind }, ip: a.ip });
    });
  }

  // ---------- Acesso e sigilo (03.03, 07.08) ----------

  setGrants(a: OrgContext, id: string, userIds: string[]) {
    return this.db.tenant(a, async (tx) => {
      const p = await this.getVisible(tx, a, id);
      if (p.responsibleId !== a.userId && a.roleKey !== 'admin') throw new ForbiddenException('Só o responsável ou um administrador altera o acesso');
      const valid = await tx.membership.count({ where: { organizationId: a.orgId, userId: { in: userIds } } });
      if (valid !== new Set(userIds).size) throw new BadRequestException('Usuário inválido');
      const before = await tx.accessGrant.findMany({ where: { entityType: 'process', entityId: id } });
      await tx.accessGrant.deleteMany({ where: { entityType: 'process', entityId: id, userId: { notIn: userIds } } });
      for (const userId of userIds) {
        await tx.accessGrant.upsert({ where: { entityType_entityId_userId: { entityType: 'process', entityId: id, userId } }, create: { organizationId: a.orgId, entityType: 'process', entityId: id, userId }, update: {} });
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.access_changed', entityType: 'process', entityId: id, changes: { antes: before.map((g) => g.userId), depois: userIds }, ip: a.ip });
    });
  }

  // ---------- Encerramento (07.10) ----------

  close(a: OrgContext, id: string, d: { outcome: string; success: 'exito' | 'parcial' | 'sem_exito' | 'nao_aplicavel'; decidedAt: string; finalJudgmentAt?: string | null; amountCents?: number | null; reason: string; notes?: string; stopMonitoring: boolean }) {
    return this.db.tenant(a, async (tx) => {
      const p = await this.getVisible(tx, a, id);
      if (p.status !== 'ativo') throw new BadRequestException('Processo já encerrado');
      const outcome = { ...d, closedById: a.userId };
      const u = await tx.legalProcess.update({
        where: { id },
        data: { status: 'encerrado', outcome, closedAt: new Date(), ...(d.stopMonitoring && p.monitoring !== 'nao_monitorado' ? { monitoring: 'pausado', monitoringReason: 'Processo encerrado internamente' } : {}) },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.closed', entityType: 'process', entityId: id, changes: outcome, ip: a.ip });
      return { process: u, note: 'Encerramento interno registrado. Ele não equivale ao arquivamento judicial, e eventuais pendências financeiras continuam ativas.' };
    });
  }

  reopen(a: OrgContext, id: string, reason: string) {
    return this.db.tenant(a, async (tx) => {
      const p = await this.getVisible(tx, a, id);
      if (p.status === 'ativo') throw new BadRequestException('Processo já está ativo');
      const u = await tx.legalProcess.update({ where: { id }, data: { status: 'ativo', closedAt: null } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.reopened', entityType: 'process', entityId: id, changes: { motivo: reason, resultadoAnterior: p.outcome }, ip: a.ip });
      return u;
    });
  }

  // ---------- Movimentações ----------

  addManualMovement(a: OrgContext, id: string, d: { occurredAt: string; description: string }) {
    return this.db.tenant(a, async (tx) => {
      await this.getVisible(tx, a, id);
      const dedupHash = createHash('sha256').update(JSON.stringify(['manual', d.occurredAt, d.description.trim()])).digest('hex');
      const m = await tx.processMovement.create({ data: { organizationId: a.orgId, processId: id, occurredAt: new Date(d.occurredAt), description: d.description.trim(), source: 'manual', dedupHash } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.movement_added', entityType: 'process', entityId: id, changes: { occurredAt: d.occurredAt }, ip: a.ip });
      return m;
    });
  }

  // ---------- DataJud (07.02, 07.09, 08.x) ----------

  /** Prévia da consulta: nada é gravado até a confirmação. */
  async lookup(a: OrgContext, cnjRaw: string) {
    const cnj = onlyDigits(cnjRaw);
    if (!isValidCNJ(cnj)) throw new BadRequestException('Número CNJ inválido');
    const existing = await this.db.tenant(a, (tx) => tx.legalProcess.findFirst({ where: { cnj }, select: { id: true } }));
    try {
      const r = await this.datajud.fetchByCnj(cnj);
      return {
        found: true,
        source: 'DataJud (CNJ) — API pública',
        consultedAt: r.fetchedAt,
        alreadyRegistered: existing?.id ?? null,
        process: { ...r.process, cnjFormatted: formatCNJ(cnj), movements: r.process.movements.slice(-30).reverse().map(({ raw, ...m }) => m), movementsTotal: r.process.movements.length },
        limitations: ['A API pública não informa as partes: cadastre-as manualmente.', 'Processos em segredo de justiça não são retornados.', 'A atualização depende do envio de dados pelo tribunal ao CNJ.'],
      };
    } catch (e) {
      if (e instanceof DatajudError) {
        return { found: false, source: 'DataJud (CNJ) — API pública', consultedAt: new Date(), alreadyRegistered: existing?.id ?? null, error: { kind: e.kind, message: e.message }, fallback: 'Cadastre o processo manualmente.' };
      }
      throw e;
    }
  }

  /** Importa a partir do DataJud após confirmação do usuário. */
  async importFromDatajud(a: OrgContext, cnjRaw: string, extra: Omit<ProcessInput, 'cnj' | 'nonCnjNumber'> & { monitor: boolean }) {
    const cnj = onlyDigits(cnjRaw);
    const r = await this.datajud.fetchByCnj(cnj).catch((e) => {
      if (e instanceof DatajudError) throw new BadRequestException({ message: e.message, code: `DATAJUD_${e.kind.toUpperCase()}` });
      throw e;
    });
    return this.db.tenant(a, async (tx) => {
      const p = await this.createInTx(tx, a, {
        ...extra, cnj,
        court: extra.court ?? r.process.court, organ: extra.organ ?? r.process.organ, className: extra.className ?? r.process.className, subject: extra.subject ?? r.process.subject,
      }, 'datajud');
      const imported = await this.persistMovements(tx, a.orgId, p.id, r.process);
      await tx.legalProcess.update({ where: { id: p.id }, data: { monitoring: extra.monitor ? 'ativo' : 'nao_monitorado', lastSyncAt: r.fetchedAt, lastSyncOkAt: r.fetchedAt } });
      await tx.connectorRun.create({ data: { organizationId: a.orgId, connector: 'datajud', processId: p.id, status: 'ok', imported, finishedAt: new Date() } });
      return { ...p, imported };
    });
  }

  async persistMovements(tx: Tx, orgId: string, processId: string, np: NormalizedProcess) {
    const r = await tx.processMovement.createMany({
      data: np.movements.map((m) => ({ organizationId: orgId, processId, occurredAt: m.occurredAt, code: m.code, description: m.description, source: 'datajud', sourceId: m.sourceId, dedupHash: m.dedupHash, raw: m.raw as object })),
      skipDuplicates: true, // dedup por (processo, hash)
    });
    if (r.count) await emit(tx, orgId, 'processo.andamento', { type: 'process', id: processId }, { novos: r.count });
    return r.count;
  }

  setMonitoring(a: OrgContext, id: string, on: boolean) {
    return this.db.tenant(a, async (tx) => {
      const p = await this.getVisible(tx, a, id);
      if (on && !p.cnj) throw new BadRequestException('Monitoramento exige número CNJ');
      let monitoring = on ? 'pendente' : 'pausado';
      let reason: string | null = on ? 'Aguardando primeira consulta' : 'Monitoramento suspenso pelo usuário. Não há atualização automática.';
      if (on && !this.datajud.configured) { monitoring = 'falha'; reason = 'Conector DataJud não configurado'; }
      const u = await tx.legalProcess.update({ where: { id }, data: { monitoring, monitoringReason: reason } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: on ? 'process.monitoring_on' : 'process.monitoring_off', entityType: 'process', entityId: id, ip: a.ip });
      return u;
    });
  }

  /**
   * Sincroniza um processo (08.02). Executado pelo agendador ou sob demanda.
   * Falhas marcam o status e notificam o responsável; o sistema nunca finge atualização (08.04, 08.07).
   */
  async syncProcess(orgId: string, processId: string, actorId: string | null = null) {
    const ctx = { orgId, userId: actorId ?? '00000000-0000-0000-0000-000000000000' };
    const p = await this.db.tenant(ctx, (tx) => tx.legalProcess.findUnique({ where: { id: processId } }));
    if (!p?.cnj) return { status: 'ignorado' as const };
    const run = await this.db.tenant(ctx, (tx) => tx.connectorRun.create({ data: { organizationId: orgId, connector: 'datajud', processId, status: 'executando' } }));
    try {
      const r = await this.datajud.fetchByCnj(p.cnj);
      return await this.db.tenant(ctx, async (tx) => {
        const before = await tx.processMovement.count({ where: { processId } });
        const imported = await this.persistMovements(tx, orgId, processId, r.process);
        await tx.legalProcess.update({ where: { id: processId }, data: { monitoring: 'ativo', monitoringReason: null, lastSyncAt: r.fetchedAt, lastSyncOkAt: r.fetchedAt } });
        await tx.connectorRun.update({ where: { id: run.id }, data: { status: 'ok', imported, finishedAt: new Date() } });
        if (imported > 0 && before > 0) {
          await this.notif.notify(tx, {
            orgId, userIds: [p.responsibleId], kind: 'movement', title: `${imported} nova(s) movimentação(ões)`, body: p.cnj ? formatCNJ(p.cnj) : undefined,
            link: `/processos/${processId}`, sourceType: 'process', sourceId: processId, dedupKey: `mov:${processId}:${r.process.movements.at(-1)?.dedupHash}`,
          });
        }
        return { status: 'ok' as const, imported };
      });
    } catch (e) {
      const kind = e instanceof DatajudError ? e.kind : 'upstream';
      const message = (e as Error).message;
      const monitoring = kind === 'unsupported' ? 'nao_suportado' : 'falha';
      await this.db.tenant(ctx, async (tx) => {
        await tx.legalProcess.update({ where: { id: processId }, data: { monitoring, monitoringReason: message, lastSyncAt: new Date() } });
        await tx.connectorRun.update({ where: { id: run.id }, data: { status: 'erro', error: message.slice(0, 1000), finishedAt: new Date() } });
        if (p.monitoring !== monitoring) await emit(tx, orgId, 'integracao.falha', { type: 'process', id: processId }, { conector: 'datajud', tipo: kind });
        await this.notif.notify(tx, {
          orgId, userIds: [p.responsibleId], kind: 'integration_failure', title: 'Falha no monitoramento do processo',
          body: `${message} Última captura válida: ${p.lastSyncOkAt ? p.lastSyncOkAt.toISOString() : 'nunca'}. Confira diretamente no tribunal.`,
          link: `/processos/${processId}`, sourceType: 'process', sourceId: processId, dedupKey: `fail:${processId}:${new Date().toISOString().slice(0, 10)}`,
        });
      });
      return { status: 'erro' as const, error: message };
    }
  }
}
