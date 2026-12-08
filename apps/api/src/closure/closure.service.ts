import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService, Tx } from '../common/db.service';
import { can } from '../common/permissions';
import { visibleCases, visibleProcesses } from '../common/visibility';
import { CasesService } from '../cases/cases.service';
import { ProcessesService } from '../processes/processes.service';

type Entity = 'case' | 'process';
export type ManualItem = { key: string; label: string };
export type Item = { key: string; label: string; auto: boolean; ok: boolean; detail: string; link?: string; exception?: string | null; confirmed?: boolean };

/** Itens manuais padrão (o escritório pode trocar em Configurações). */
export const DEFAULT_MANUAL: ManualItem[] = [
  { key: 'recursos', label: 'Prazos recursais transcorridos / trânsito em julgado conferido na decisão' },
  { key: 'autorizacao', label: 'Encerramento autorizado pelo responsável/cliente' },
];
const OPEN_TASK = ['a_fazer', 'em_andamento', 'em_revisao'];
const OPEN_DEADLINE = { notIn: ['protocolado', 'cumprido', 'cancelado'] };

/** Encerramento (19.01–19.04): checklist com exceção justificada, registro imutável e arquivamento sem apagar. */
@Injectable()
export class ClosureService {
  constructor(private db: DbService, private audit: AuditService, private processes: ProcessesService, private cases: CasesService) {}

  private async target(tx: Tx, a: OrgContext, type: Entity, id: string) {
    if (type === 'process') {
      const p = await tx.legalProcess.findFirst({ where: { AND: [{ id }, await visibleProcesses(tx, a)] }, select: { id: true, status: true, caseId: true } });
      if (!p) throw new NotFoundException('Processo não encontrado');
      return { status: p.status, processIds: [p.id], caseId: p.caseId as string | null };
    }
    const c = await tx.case.findFirst({ where: { AND: [{ id }, await visibleCases(tx, a)] }, select: { id: true, status: true, clientId: true } });
    if (!c) throw new NotFoundException('Caso não encontrado');
    const pids = (await tx.legalProcess.findMany({ where: { caseId: id }, select: { id: true } })).map((p) => p.id);
    return { status: c.status, processIds: pids, caseId: id, clientId: c.clientId };
  }

  /** Verificação automática do que está pendente + itens manuais do escritório. */
  async items(tx: Tx, a: OrgContext, type: Entity, id: string): Promise<Item[]> {
    const t = await this.target(tx, a, type, id);
    const link = type === 'process' ? { processId: id } : { OR: [{ caseId: id }, { processId: { in: t.processIds } }] };
    const [deadlines, tasks, receivable, drafts, requests, activeProcs, lastMsg, org] = await Promise.all([
      tx.deadline.count({ where: { ...link, status: OPEN_DEADLINE } }),
      tx.task.count({ where: { ...link, status: { in: OPEN_TASK } } }),
      tx.finEntry.count({ where: { ...link, type: 'receita', status: { in: ['previsto', 'parcial'] } } }),
      tx.document.count({ where: { ...link, kind: 'minuta', status: 'ativo', reviewStatus: { not: 'revisada' } } }),
      tx.docRequest.count({ where: { ...link, status: { in: ['aberto', 'enviado'] } } }),
      type === 'case' ? tx.legalProcess.count({ where: { caseId: id, status: 'ativo' } }) : Promise.resolve(0),
      tx.message.findFirst({ where: { ...(type === 'process' ? { processId: id } : { OR: [{ caseId: id }, { processId: { in: t.processIds } }] }), direction: 'saida', status: 'enviada', createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { createdAt: true } }),
      tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { closureChecklist: true } }),
    ]);
    const published = await tx.portalUpdate.findFirst({ where: { ...(type === 'process' ? { processId: id } : { caseId: id }), status: 'publicado', publishedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, select: { id: true } });
    const auto: Item[] = [
      { key: 'prazos', label: 'Prazos', auto: true, ok: deadlines === 0, detail: deadlines ? `${deadlines} prazo(s) em aberto` : 'Nenhum prazo em aberto', link: '/prazos' },
      { key: 'tarefas', label: 'Tarefas', auto: true, ok: tasks === 0, detail: tasks ? `${tasks} tarefa(s) em aberto` : 'Nenhuma tarefa em aberto', link: '/tarefas' },
      { key: 'honorarios', label: 'Honorários e valores a receber', auto: true, ok: receivable === 0, detail: receivable ? `${receivable} lançamento(s) a receber — continuam ativos após o encerramento` : 'Nada a receber' },
      { key: 'documentos', label: 'Documentos', auto: true, ok: drafts + requests === 0, detail: drafts + requests ? `${drafts} minuta(s) não revisada(s), ${requests} pedido(s) ao cliente em aberto` : 'Sem minutas ou pedidos pendentes' },
      { key: 'comunicacao', label: 'Comunicação ao cliente', auto: true, ok: !!lastMsg || !!published, detail: lastMsg || published ? 'Cliente comunicado nos últimos 30 dias' : 'Nenhuma mensagem ou andamento publicado ao cliente nos últimos 30 dias' },
    ];
    if (type === 'case') auto.push({ key: 'processos', label: 'Processos do caso', auto: true, ok: activeProcs === 0, detail: activeProcs ? `${activeProcs} processo(s) ainda ativo(s)` : 'Todos os processos encerrados' });
    const manual = ((org.closureChecklist as ManualItem[] | null)?.length ? (org.closureChecklist as ManualItem[]) : DEFAULT_MANUAL).map((m) => ({ ...m, auto: false, ok: false, detail: 'Confirmação manual' }));
    return [...auto, ...manual];
  }

  checklist(a: OrgContext, type: Entity, id: string) {
    return this.db.tenant(a, async (tx) => {
      const items = await this.items(tx, a, type, id);
      const history = await tx.closureRecord.findMany({ where: { entityType: type, entityId: id }, orderBy: { createdAt: 'desc' } });
      return { items, history };
    });
  }

  /**
   * Encerrar: cada item não atendido precisa de confirmação (manual) ou exceção justificada.
   * Grava ClosureRecord (imutável: sem UPDATE/DELETE no banco) e então encerra pelo fluxo normal.
   */
  async close(a: OrgContext, type: Entity, id: string, b: { answers: { key: string; confirmed?: boolean; exception?: string | null }[]; process?: Parameters<ProcessesService['close']>[2]; caseSummary?: string | null; reason: string }) {
    if (!can(a.permissions, type === 'process' ? 'processos' : 'casos', 'approve')) throw new ForbiddenException('Encerrar exige permissão de aprovação');
    const items = await this.db.tenant(a, async (tx) => {
      const t = await this.target(tx, a, type, id);
      if (type === 'process' && t.status !== 'ativo') throw new ConflictException('Processo já encerrado');
      if (type === 'case' && ['concluido', 'arquivado'].includes(t.status)) throw new ConflictException('Caso já encerrado');
      return this.items(tx, a, type, id);
    });
    const missing: string[] = [];
    const final = items.map((it) => {
      const ans = b.answers.find((x) => x.key === it.key);
      const ok = it.auto ? it.ok : !!ans?.confirmed;
      const exception = ans?.exception?.trim() || null;
      if (!ok && (!exception || exception.length < 5)) missing.push(it.label);
      return { ...it, ok, confirmed: !it.auto ? !!ans?.confirmed : undefined, exception: ok ? null : exception };
    });
    if (missing.length) throw new BadRequestException({ message: 'Resolva ou justifique os itens pendentes antes de encerrar', missing, items: final });
    if (type === 'process' && !b.process) throw new BadRequestException('Informe o resultado do processo');
    const rec = await this.db.tenant(a, async (tx) => {
      const r = await tx.closureRecord.create({ data: { organizationId: a.orgId, entityType: type, entityId: id, items: final as never, closedById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'closure.checklist', entityType: type, entityId: id, changes: { recordId: r.id, exceptions: final.filter((x) => x.exception).map((x) => ({ item: x.key, motivo: x.exception })) }, ip: a.ip });
      return r;
    });
    const result = type === 'process' ? await this.processes.close(a, id, { ...b.process!, reason: b.reason }) : await this.cases.changeStatus(a, id, 'concluido', b.reason, b.caseSummary ?? undefined);
    return { record: rec, result };
  }

  /** Arquivamento administrativo (19.03): sai da carteira ativa, nada é apagado; cobranças seguem. */
  archive(a: OrgContext, type: Entity, id: string, b: { reason: string; stopMonitoring: boolean }) {
    if (type === 'case') return this.cases.changeStatus(a, id, 'arquivado', b.reason);
    if (!can(a.permissions, 'processos', 'approve')) throw new ForbiddenException('Arquivar exige permissão de aprovação');
    return this.db.tenant(a, async (tx) => {
      const p = await tx.legalProcess.findFirst({ where: { AND: [{ id }, await visibleProcesses(tx, a)] } });
      if (!p) throw new NotFoundException('Processo não encontrado');
      if (p.status === 'arquivado') throw new ConflictException('Processo já arquivado');
      const u = await tx.legalProcess.update({ where: { id }, data: { status: 'arquivado', closedAt: p.closedAt ?? new Date(), ...(b.stopMonitoring && !['nao_monitorado', 'pausado'].includes(p.monitoring) ? { monitoring: 'pausado', monitoringReason: 'Processo arquivado internamente' } : {}) } });
      const receivable = await tx.finEntry.count({ where: { processId: id, type: 'receita', status: { in: ['previsto', 'parcial'] } } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'process.archived', entityType: 'process', entityId: id, changes: { motivo: b.reason, de: p.status, monitoramento: u.monitoring }, ip: a.ip });
      return { process: u, note: receivable ? `${receivable} valor(es) a receber continuam ativos no financeiro.` : 'Arquivado. Nada foi apagado.' };
    });
  }

  settings(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const o = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { closureChecklist: true } });
      const items = o.closureChecklist as ManualItem[];
      return { items: items?.length ? items : DEFAULT_MANUAL, isDefault: !items?.length };
    });
  }

  saveSettings(a: OrgContext, items: ManualItem[]) {
    if (new Set(items.map((i) => i.key)).size !== items.length) throw new BadRequestException('Chaves repetidas');
    if (items.some((i) => ['prazos', 'tarefas', 'honorarios', 'documentos', 'comunicacao', 'processos'].includes(i.key))) throw new BadRequestException('Essas chaves são verificações automáticas');
    return this.db.tenant(a, async (tx) => {
      const before = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { closureChecklist: true } });
      await tx.organization.update({ where: { id: a.orgId }, data: { closureChecklist: items } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'closure.settings', entityType: 'organization', entityId: a.orgId, changes: { antes: before.closureChecklist, depois: items }, ip: a.ip });
      return { items };
    });
  }
}
