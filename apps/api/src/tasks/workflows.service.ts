import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { OrgContext } from '../common/auth-context';
import { DbService } from '../common/db.service';
import { assertLinks, assertMembers, memberCanSee } from '../common/scope';
import { todayIso, zonedToUtc } from '../common/urgency';
import { addBusinessDays } from '../deadlines/engine';
import { approvedCalendar } from '../deadlines/deadlines.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface WorkflowStep {
  key: string;
  title: string;
  description?: string | null;
  role: string; // papel no fluxo (ex.: responsavel, revisor, protocolo) — mapeado a pessoas ao iniciar
  offsetDays: number; // dias úteis a partir da data-base
  dependsOn: string[];
  requiresApproval?: boolean;
  approverRole?: string | null;
}

/** Valida etapas: chaves únicas, dependências existentes e anteriores (sem ciclos). */
export function validateSteps(steps: WorkflowStep[]) {
  if (!steps.length) throw new BadRequestException('O modelo precisa de ao menos uma etapa');
  const seen = new Set<string>();
  for (const s of steps) {
    if (!/^[a-z0-9_]{2,40}$/.test(s.key)) throw new BadRequestException(`Chave inválida: ${s.key}`);
    if (seen.has(s.key)) throw new BadRequestException(`Etapa repetida: ${s.key}`);
    for (const dep of s.dependsOn) if (!seen.has(dep)) throw new BadRequestException(`"${s.key}" depende de "${dep}", que não é uma etapa anterior`);
    if (s.requiresApproval && !s.approverRole) throw new BadRequestException(`"${s.key}" exige aprovação: defina o papel aprovador`);
    if (s.requiresApproval && s.approverRole === s.role) throw new BadRequestException(`"${s.key}": aprovador deve ter papel diferente do executor`);
    seen.add(s.key);
  }
}

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'modelo';

/**
 * Workflows reutilizáveis (11.07): cada alteração cria NOVA versão (a aplicação não tem DELETE na tabela
 * e nunca altera as etapas de uma versão). Execuções guardam a versão exata usada e não mudam depois.
 */
@Injectable()
export class WorkflowsService {
  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  list(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const all = await tx.workflowTemplate.findMany({ orderBy: [{ key: 'asc' }, { version: 'desc' }] });
      const runs = await tx.workflowRun.groupBy({ by: ['templateId'], _count: true });
      const rc = new Map(runs.map((r) => [r.templateId, r._count]));
      const latest = new Map<string, (typeof all)[number] & { versions: { id: string; version: number; createdAt: Date; runs: number }[] }>();
      for (const t of all) {
        if (!latest.has(t.key)) latest.set(t.key, { ...t, versions: [] });
        latest.get(t.key)!.versions.push({ id: t.id, version: t.version, createdAt: t.createdAt, runs: rc.get(t.id) ?? 0 });
      }
      return [...latest.values()];
    });
  }

  get(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const t = await tx.workflowTemplate.findFirst({ where: { id } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      return t;
    });
  }

  save(a: OrgContext, b: { key?: string | null; name: string; description?: string | null; steps: WorkflowStep[] }) {
    validateSteps(b.steps);
    return this.db.tenant(a, async (tx) => {
      const key = b.key ?? slug(b.name);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wf:${a.orgId}:${key}`}))`;
      const prev = await tx.workflowTemplate.findFirst({ where: { key }, orderBy: { version: 'desc' } });
      if (b.key && !prev) throw new NotFoundException('Modelo não encontrado');
      if (!b.key && prev) throw new BadRequestException('Já existe um modelo com esse nome');
      if (prev) await tx.workflowTemplate.updateMany({ where: { key, active: true }, data: { active: false } });
      const t = await tx.workflowTemplate.create({ data: { organizationId: a.orgId, key, name: b.name, description: b.description, version: (prev?.version ?? 0) + 1, steps: b.steps as never, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: prev ? 'workflow.version' : 'workflow.create', entityType: 'workflow_template', entityId: t.id, changes: { key, version: t.version, steps: b.steps.length }, ip: a.ip });
      return t;
    });
  }

  /** Inicia execução com versão EXPLÍCITA: gera tarefas com dependências, prazos e aprovadores. */
  start(a: OrgContext, b: { templateId: string; caseId?: string | null; processId?: string | null; baseDate?: string; assignments: Record<string, string>; dueTime?: string }) {
    return this.db.tenant(a, async (tx) => {
      const t = await tx.workflowTemplate.findFirst({ where: { id: b.templateId } });
      if (!t) throw new NotFoundException('Modelo não encontrado');
      if (!b.caseId && !b.processId) throw new BadRequestException('Vincule o fluxo a um caso ou processo');
      await assertLinks(tx, a, b);
      const steps = t.steps as unknown as WorkflowStep[];
      const roles = [...new Set(steps.flatMap((s) => [s.role, ...(s.approverRole ? [s.approverRole] : [])]))];
      const missing = roles.filter((r) => !b.assignments[r]);
      if (missing.length) throw new BadRequestException(`Defina quem assume os papéis: ${missing.join(', ')}`);
      await assertMembers(tx, Object.values(b.assignments));
      for (const u of new Set(Object.values(b.assignments))) {
        if (!(await memberCanSee(tx, a.orgId, u, b))) throw new BadRequestException('Uma das pessoas designadas não tem acesso ao caso/processo');
      }
      const run = await tx.workflowRun.create({ data: { organizationId: a.orgId, templateId: t.id, caseId: b.caseId, processId: b.processId, startedById: a.userId } });
      const cal = (await approvedCalendar(tx, a.orgId)).filter((c) => c.scope === 'nacional_extra');
      const base = b.baseDate ?? todayIso();
      const ids = new Map<string, string>();
      for (const s of steps) {
        const task = await tx.task.create({
          data: {
            organizationId: a.orgId, title: s.title, description: s.description, caseId: b.caseId, processId: b.processId, assigneeId: b.assignments[s.role], createdById: a.userId,
            dueAt: zonedToUtc(addBusinessDays(base, s.offsetDays, cal), b.dueTime ?? '18:00'), dependsOn: s.dependsOn.map((k) => ids.get(k)!),
            requiresApproval: !!s.requiresApproval, approverId: s.requiresApproval ? b.assignments[s.approverRole!] : null, workflowRunId: run.id, workflowStep: s.key,
            blockedReason: s.dependsOn.length ? `Aguardando: ${s.dependsOn.join(', ')}` : null,
          },
        });
        ids.set(s.key, task.id);
      }
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'workflow.start', entityType: 'workflow_run', entityId: run.id, changes: { templateId: t.id, key: t.key, version: t.version, assignments: b.assignments }, ip: a.ip });
      const people = [...new Set(Object.values(b.assignments))].filter((u) => u !== a.userId);
      await this.notif.notify(tx, { orgId: a.orgId, userIds: people, kind: 'tarefa', title: `Fluxo iniciado: ${t.name} (v${t.version})`, body: `${steps.length} etapas criadas`, link: `/tarefas?workflowRunId=${run.id}`, sourceType: 'workflow_run', sourceId: run.id, dedupKey: `wfrun:${run.id}` });
      return { run, tasks: [...ids.values()] };
    });
  }

  runs(a: OrgContext, f: { caseId?: string; processId?: string }) {
    return this.db.tenant(a, async (tx) => {
      const runs = await tx.workflowRun.findMany({ where: { ...(f.caseId ? { caseId: f.caseId } : {}), ...(f.processId ? { processId: f.processId } : {}) }, orderBy: { createdAt: 'desc' }, take: 100 });
      const tpl = await tx.workflowTemplate.findMany({ where: { id: { in: runs.map((r) => r.templateId) } }, select: { id: true, name: true, version: true } });
      const tasks = await tx.task.groupBy({ by: ['workflowRunId', 'status'], where: { workflowRunId: { in: runs.map((r) => r.id) } }, _count: true });
      const tm = new Map(tpl.map((t) => [t.id, t]));
      return runs.map((r) => ({ ...r, template: tm.get(r.templateId), tasks: Object.fromEntries(tasks.filter((x) => x.workflowRunId === r.id).map((x) => [x.status, x._count])) }));
    });
  }
}
