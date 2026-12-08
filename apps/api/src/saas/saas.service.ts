import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { AuditService } from '../common/audit.service';
import { AuthContext, OrgContext } from '../common/auth-context';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { EVENT_TYPES, EventType } from '../common/events';
import { effectiveLimits, LIMIT_LABELS, LimitKey, PLANS, usage } from '../common/plans';
import { assertSafeUrl } from '../common/safe-url';
import { NotificationsService } from '../notifications/notifications.service';

export const API_SCOPES = {
  'contatos:ler': 'Ler contatos', 'contatos:escrever': 'Criar contatos', 'processos:ler': 'Ler processos e andamentos', 'casos:ler': 'Ler casos',
  'prazos:ler': 'Ler prazos', 'tarefas:ler': 'Ler tarefas', 'tarefas:escrever': 'Criar tarefas', 'financeiro:ler': 'Ler lançamentos financeiros',
} as const;
export type ApiScope = keyof typeof API_SCOPES;

export const AUTOMATION_ACTIONS = { criar_tarefa: 'Criar tarefa', notificar: 'Notificar pessoas' } as const;
export const MAX_ATTEMPTS = 5;
const backoffMs = (attempt: number) => 60_000 * 4 ** Math.max(0, attempt - 1); // 1, 4, 16, 64 min

const isPlatformAdmin = (a: AuthContext) => (process.env.PLATFORM_ADMIN_EMAILS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).includes(a.email.toLowerCase());

/**
 * Administração SaaS (20): plano e consumo, chaves da API pública, webhooks de saída assinados,
 * automações por evento com fila de falhas. Segredos aparecem uma única vez; só o hash ou o texto
 * cifrado ficam no banco e nunca vão para logs ou auditoria.
 */
@Injectable()
export class SaasService {
  private readonly log = new Logger('Automacoes');

  constructor(private db: DbService, private audit: AuditService, private notif: NotificationsService) {}

  // ---------------- plano e consumo (20.06) ----------------

  plan(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: a.orgId }, select: { plan: true, limits: true } });
      const limits = effectiveLimits(org);
      const used = await usage(tx, a.orgId);
      const items = (Object.keys(LIMIT_LABELS) as LimitKey[]).map((k) => ({ key: k, label: LIMIT_LABELS[k], limit: limits[k], used: used[k], over: limits[k] != null && used[k] > limits[k]! }));
      return {
        plan: org.plan, planName: PLANS[org.plan]?.name ?? org.plan, items,
        plans: Object.entries(PLANS).map(([key, p]) => ({ key, name: p.name, limits: p.limits })),
        billing: 'Cobrança da assinatura ainda não integrada: o plano é definido pelo suporte.',
        canChangePlan: isPlatformAdmin(a),
      };
    });
  }

  /**
   * Troca de plano pelo operador da plataforma (PLATFORM_ADMIN_EMAILS). Rebaixamento nunca apaga nada:
   * o que passar do limite continua acessível, mas novos cadastros daquele tipo ficam bloqueados, e os
   * administradores do escritório são avisados com a lista do que excede.
   */
  async setPlan(a: AuthContext, orgId: string, plan: string, note: string) {
    if (!isPlatformAdmin(a)) throw new ForbiddenException('Somente o operador da plataforma altera planos');
    if (!PLANS[plan]) throw new BadRequestException('Plano inexistente');
    return this.db.system(async (tx) => {
      const org = await tx.organization.findUnique({ where: { id: orgId } });
      if (!org) throw new NotFoundException('Escritório não encontrado');
      const next = effectiveLimits({ plan, limits: org.limits });
      const used = await usage(tx, orgId);
      const over = (Object.keys(next) as LimitKey[]).filter((k) => next[k] != null && used[k] > next[k]!).map((k) => `${LIMIT_LABELS[k]}: ${used[k]} em uso, limite ${next[k]}`);
      await tx.organization.update({ where: { id: orgId }, data: { plan } });
      await this.audit.log(tx, { orgId, actorId: a.userId, action: 'org.plan_changed', entityType: 'organization', entityId: orgId, changes: { de: org.plan, para: plan, note, excede: over }, ip: a.ip });
      const admins = await tx.membership.findMany({ where: { organizationId: orgId, status: 'ACTIVE', role: { key: 'admin' } }, select: { userId: true } });
      await this.notif.notify(tx, {
        orgId, userIds: admins.map((m) => m.userId), kind: 'plano', title: `Plano alterado para ${PLANS[plan].name}`,
        body: over.length ? `Acima do novo limite (nada foi apagado, mas novos cadastros ficam bloqueados): ${over.join('; ')}` : 'Todos os usos estão dentro dos limites do novo plano.',
        link: '/configuracoes/plano', sourceType: 'organization', sourceId: orgId, dedupKey: `plan:${orgId}:${plan}:${Date.now()}`,
      });
      return { plan, over };
    });
  }

  // ---------------- chaves da API pública (20.08) ----------------

  apiKeys(a: OrgContext) {
    return this.db.tenant(a, (tx) => tx.apiKey.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, name: true, prefix: true, scopes: true, createdById: true, createdAt: true, expiresAt: true, lastUsedAt: true, revokedAt: true } }));
  }

  createApiKey(a: OrgContext, b: { name: string; scopes: ApiScope[]; expiresInDays?: number | null }) {
    const prefix = `thm_${randomToken(6).replace(/[-_]/g, 'x').slice(0, 8)}`;
    const secret = randomToken(32);
    return this.db.tenant(a, async (tx) => {
      const k = await tx.apiKey.create({
        data: { organizationId: a.orgId, name: b.name, prefix, keyHash: sha256(secret), scopes: [...new Set(b.scopes)], createdById: a.userId, expiresAt: b.expiresInDays ? new Date(Date.now() + b.expiresInDays * 86_400_000) : null },
      });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'apikey.created', entityType: 'api_key', entityId: k.id, changes: { name: b.name, prefix, scopes: b.scopes, expiresAt: k.expiresAt }, ip: a.ip });
      // A chave completa aparece só agora; depois, apenas o prefixo.
      return { id: k.id, prefix, key: `${prefix}.${secret}`, scopes: k.scopes, expiresAt: k.expiresAt };
    });
  }

  revokeApiKey(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
      if (!r.count) throw new NotFoundException('Chave não encontrada ou já revogada');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'apikey.revoked', entityType: 'api_key', entityId: id, changes: {}, ip: a.ip });
      return { ok: true };
    });
  }

  // ---------------- webhooks de saída (20.02) ----------------

  webhooks(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.webhookEndpoint.findMany({ orderBy: { createdAt: 'desc' }, omit: { secretEnc: true } });
      return { rows, events: EVENT_TYPES, signature: 'Cabeçalho X-Themis-Signature: t=<unix>,v1=<HMAC-SHA256 hex de "<t>.<corpo>">' };
    });
  }

  async createWebhook(a: OrgContext, b: { url: string; events: string[] }) {
    await assertSafeUrl(b.url);
    this.checkEvents(b.events);
    const secret = `whsec_${randomToken(24)}`;
    return this.db.tenant(a, async (tx) => {
      const w = await tx.webhookEndpoint.create({ data: { organizationId: a.orgId, url: b.url, events: b.events, secretEnc: encryptSecret(secret), secretHint: secret.slice(-4), createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'webhook.created', entityType: 'webhook', entityId: w.id, changes: { url: b.url, events: b.events }, ip: a.ip });
      return { id: w.id, url: w.url, events: w.events, secret };
    });
  }

  async updateWebhook(a: OrgContext, id: string, b: { url?: string; events?: string[]; active?: boolean }) {
    if (b.url) await assertSafeUrl(b.url);
    if (b.events) this.checkEvents(b.events);
    return this.db.tenant(a, async (tx) => {
      const w = await tx.webhookEndpoint.findFirst({ where: { id } });
      if (!w) throw new NotFoundException('Webhook não encontrado');
      const y = await tx.webhookEndpoint.update({ where: { id }, data: { ...b, ...(b.active ? { failures: 0 } : {}) }, omit: { secretEnc: true } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'webhook.updated', entityType: 'webhook', entityId: id, changes: b, ip: a.ip });
      return y;
    });
  }

  rotateWebhook(a: OrgContext, id: string) {
    const secret = `whsec_${randomToken(24)}`;
    return this.db.tenant(a, async (tx) => {
      const r = await tx.webhookEndpoint.updateMany({ where: { id }, data: { secretEnc: encryptSecret(secret), secretHint: secret.slice(-4) } });
      if (!r.count) throw new NotFoundException('Webhook não encontrado');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'webhook.rotated', entityType: 'webhook', entityId: id, changes: { hint: secret.slice(-4) }, ip: a.ip });
      return { id, secret };
    });
  }

  removeWebhook(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.webhookEndpoint.deleteMany({ where: { id } });
      if (!r.count) throw new NotFoundException('Webhook não encontrado');
      await tx.delivery.updateMany({ where: { target: 'webhook', targetId: id, status: 'pendente' }, data: { status: 'descartada', error: 'Webhook removido' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'webhook.removed', entityType: 'webhook', entityId: id, changes: {}, ip: a.ip });
      return { ok: true };
    });
  }

  /** Evento de teste: cria um evento real "ping" só para este destino e entrega já. */
  async pingWebhook(a: OrgContext, id: string) {
    const d = await this.db.tenant(a, async (tx) => {
      const w = await tx.webhookEndpoint.findFirst({ where: { id } });
      if (!w) throw new NotFoundException('Webhook não encontrado');
      const ev = await tx.domainEvent.create({ data: { organizationId: a.orgId, type: 'ping', data: { by: a.userId }, processedAt: new Date() } });
      return tx.delivery.create({ data: { organizationId: a.orgId, eventId: ev.id, target: 'webhook', targetId: id } });
    });
    return this.runDelivery(d.id);
  }

  private checkEvents(events: string[]) {
    const bad = events.filter((e) => e !== '*' && !(e in EVENT_TYPES));
    if (bad.length) throw new BadRequestException(`Eventos desconhecidos: ${bad.join(', ')}`);
  }

  // ---------------- automações (20.03) ----------------

  automations(a: OrgContext) {
    return this.db.tenant(a, async (tx) => ({ rows: await tx.automationRule.findMany({ orderBy: { createdAt: 'asc' } }), events: EVENT_TYPES, actions: AUTOMATION_ACTIONS }));
  }

  saveAutomation(a: OrgContext, id: string | null, b: { name: string; event: EventType; conditions?: Record<string, string>; action: keyof typeof AUTOMATION_ACTIONS; params: Record<string, unknown>; active?: boolean }) {
    return this.db.tenant(a, async (tx) => {
      await this.validateAction(tx, b.action, b.params);
      const data = { name: b.name, event: b.event, conditions: b.conditions ?? {}, action: b.action, params: b.params as never, active: b.active ?? true };
      let r;
      if (id) {
        if (!(await tx.automationRule.findFirst({ where: { id } }))) throw new NotFoundException('Automação não encontrada');
        r = await tx.automationRule.update({ where: { id }, data });
      } else r = await tx.automationRule.create({ data: { ...data, organizationId: a.orgId, createdById: a.userId } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: id ? 'automation.updated' : 'automation.created', entityType: 'automation', entityId: r.id, changes: data, ip: a.ip });
      return r;
    });
  }

  removeAutomation(a: OrgContext, id: string) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.automationRule.deleteMany({ where: { id } });
      if (!r.count) throw new NotFoundException('Automação não encontrada');
      await tx.delivery.updateMany({ where: { target: 'automation', targetId: id, status: 'pendente' }, data: { status: 'descartada', error: 'Automação removida' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'automation.removed', entityType: 'automation', entityId: id, changes: {}, ip: a.ip });
      return { ok: true };
    });
  }

  private async validateAction(tx: Tx, action: string, p: Record<string, unknown>) {
    const users = [p.assigneeId, ...((p.userIds as string[] | undefined) ?? [])].filter((x): x is string => typeof x === 'string');
    if (users.length && (await tx.membership.count({ where: { userId: { in: users }, status: 'ACTIVE' } })) !== new Set(users).size) throw new BadRequestException('Pessoa inválida na automação');
    if (action === 'criar_tarefa' && (typeof p.title !== 'string' || p.title.trim().length < 3)) throw new BadRequestException('Informe o título da tarefa');
    if (action === 'criar_tarefa' && !p.assigneeId && p.assignTo !== 'responsavel') throw new BadRequestException('Escolha quem recebe a tarefa');
    if (action === 'notificar' && !users.length && p.notify !== 'responsavel') throw new BadRequestException('Escolha quem será notificado');
  }

  // ---------------- entregas e fila de falhas ----------------

  deliveries(a: OrgContext, q: { status?: string; target?: string }) {
    return this.db.tenant(a, async (tx) => {
      const rows = await tx.delivery.findMany({ where: { ...(q.status ? { status: q.status } : {}), ...(q.target ? { target: q.target } : {}) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const events = await tx.domainEvent.findMany({ where: { id: { in: rows.map((r) => r.eventId) } }, select: { id: true, type: true, entityType: true, entityId: true, createdAt: true } });
      const counts = await tx.delivery.groupBy({ by: ['status'], _count: true });
      return { rows: rows.map((r) => ({ ...r, event: events.find((e) => e.id === r.eventId) })), counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
    });
  }

  /** Reenvio manual de item da fila de falhas: volta para pendente com tentativas zeradas. */
  async retryDelivery(a: OrgContext, id: string) {
    await this.db.tenant(a, async (tx) => {
      const r = await tx.delivery.updateMany({ where: { id, status: 'falhou' }, data: { status: 'pendente', attempts: 0, nextAttemptAt: new Date(), error: null } });
      if (!r.count) throw new ConflictException('Só entregas com falha podem ser reenviadas');
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'delivery.retry', entityType: 'delivery', entityId: id, changes: {}, ip: a.ip });
    });
    return this.runDelivery(id);
  }

  /** Distribui eventos novos para automações e webhooks (idempotente por evento + destino). */
  async dispatchPending(limit = 200) {
    const events = await this.db.system((tx) => tx.domainEvent.findMany({ where: { processedAt: null }, orderBy: { createdAt: 'asc' }, take: limit }));
    for (const ev of events) {
      await this.db.system(async (tx) => {
        const [rules, hooks] = await Promise.all([
          tx.automationRule.findMany({ where: { organizationId: ev.organizationId, event: ev.type, active: true } }),
          tx.webhookEndpoint.findMany({ where: { organizationId: ev.organizationId, active: true, OR: [{ events: { has: ev.type } }, { events: { has: '*' } }] }, select: { id: true } }),
        ]);
        const data = (ev.data ?? {}) as Record<string, unknown>;
        const matching = rules.filter((r) => Object.entries((r.conditions ?? {}) as Record<string, unknown>).every(([k, v]) => String(data[k] ?? '') === String(v)));
        await tx.delivery.createMany({
          skipDuplicates: true,
          data: [...matching.map((r) => ({ target: 'automation', targetId: r.id })), ...hooks.map((h) => ({ target: 'webhook', targetId: h.id }))].map((t) => ({ organizationId: ev.organizationId, eventId: ev.id, ...t })),
        });
        await tx.domainEvent.update({ where: { id: ev.id }, data: { processedAt: new Date() } });
      });
    }
    return events.length;
  }

  async runDue(limit = 100) {
    const due = await this.db.system((tx) => tx.delivery.findMany({ where: { status: 'pendente', nextAttemptAt: { lte: new Date() } }, orderBy: { nextAttemptAt: 'asc' }, take: limit, select: { id: true } }));
    let ok = 0;
    for (const d of due) if ((await this.runDelivery(d.id)).status === 'ok') ok++;
    return { run: due.length, ok };
  }

  /** Processa tudo o que está pendente agora (usado pelo worker e em testes). */
  async processNow() {
    await this.dispatchPending();
    return this.runDue();
  }

  async runDelivery(id: string) {
    const d = await this.db.system((tx) => tx.delivery.findUnique({ where: { id } }));
    if (!d || d.status !== 'pendente') return { status: d?.status ?? 'ausente' };
    const ev = await this.db.system((tx) => tx.domainEvent.findUniqueOrThrow({ where: { id: d.eventId } }));
    let result: unknown = null, responseStatus: number | null = null;
    try {
      if (d.target === 'webhook') responseStatus = await this.sendWebhook(d.organizationId, d.targetId, ev);
      else result = await this.runAutomation(d.organizationId, d.targetId, ev);
      await this.db.system((tx) => tx.delivery.update({ where: { id }, data: { status: 'ok', attempts: { increment: 1 }, responseStatus, result: result as never, error: null } }));
      if (d.target === 'webhook') await this.db.system((tx) => tx.webhookEndpoint.updateMany({ where: { id: d.targetId }, data: { failures: 0 } }));
      return { status: 'ok', responseStatus, result };
    } catch (e) {
      const err = e as Error & { status?: number };
      const attempts = d.attempts + 1;
      const dead = attempts >= MAX_ATTEMPTS || err.name === 'PermanentError';
      await this.db.system(async (tx) => {
        await tx.delivery.update({ where: { id }, data: { attempts, status: dead ? 'falhou' : 'pendente', nextAttemptAt: new Date(Date.now() + backoffMs(attempts)), error: err.message.slice(0, 500), responseStatus: err.status ?? null } });
        if (d.target === 'webhook') {
          const w = await tx.webhookEndpoint.update({ where: { id: d.targetId }, data: { failures: { increment: 1 } } }).catch(() => null);
          // Muitas falhas seguidas: desativa e avisa os administradores (não fica martelando um destino quebrado).
          if (w && w.failures >= 20 && w.active) {
            await tx.webhookEndpoint.update({ where: { id: w.id }, data: { active: false } });
            const admins = await tx.membership.findMany({ where: { organizationId: d.organizationId, status: 'ACTIVE', role: { key: 'admin' } }, select: { userId: true } });
            await this.notif.notify(tx, { orgId: d.organizationId, userIds: admins.map((m) => m.userId), kind: 'integration_failure', title: 'Webhook desativado após falhas seguidas', body: w.url, link: '/configuracoes/automacoes', sourceType: 'webhook', sourceId: w.id, dedupKey: `wh-off:${w.id}:${Date.now()}` });
          }
        }
      });
      if (dead) this.log.warn(`entrega ${id} (${d.target}) foi para a fila de falhas: ${err.message}`);
      return { status: dead ? 'falhou' : 'pendente', error: err.message };
    }
  }

  private async sendWebhook(orgId: string, endpointId: string, ev: { id: string; type: string; entityType: string | null; entityId: string | null; data: unknown; createdAt: Date }) {
    const w = await this.db.system((tx) => tx.webhookEndpoint.findFirst({ where: { id: endpointId, organizationId: orgId } }));
    if (!w) throw Object.assign(new Error('Webhook removido'), { name: 'PermanentError' });
    await assertSafeUrl(w.url); // de novo na entrega: o DNS pode ter mudado
    const body = JSON.stringify({ id: ev.id, type: ev.type, createdAt: ev.createdAt.toISOString(), entity: ev.entityType ? { type: ev.entityType, id: ev.entityId } : null, data: ev.data });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', decryptSecret(w.secretEnc)).update(`${t}.${body}`).digest('hex');
    const res = await fetch(w.url, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'user-agent': 'THEMIS-Webhooks/1', 'x-themis-event': ev.type, 'x-themis-delivery': ev.id, 'x-themis-signature': `t=${t},v1=${sig}` },
    });
    if (res.status < 200 || res.status >= 300) throw Object.assign(new Error(`Destino respondeu ${res.status}`), { status: res.status });
    return res.status;
  }

  private async runAutomation(orgId: string, ruleId: string, ev: { id: string; type: string; entityType: string | null; entityId: string | null; data: unknown }) {
    const rule = await this.db.system((tx) => tx.automationRule.findFirst({ where: { id: ruleId, organizationId: orgId } }));
    if (!rule) throw Object.assign(new Error('Automação removida'), { name: 'PermanentError' });
    const p = rule.params as { title?: string; description?: string; assigneeId?: string; assignTo?: string; dueInDays?: number; priority?: string; userIds?: string[]; notify?: string; message?: string };
    const data = (ev.data ?? {}) as Record<string, unknown>;
    const responsible = (data.responsibleId ?? data.assigneeId) as string | undefined;
    const processId = ev.entityType === 'process' ? ev.entityId : (data.processId as string | undefined) ?? null;
    const link = linkFor(ev.entityType, ev.entityId);
    const label = EVENT_TYPES[ev.type as EventType] ?? ev.type;
    return this.db.tenant({ orgId, userId: rule.createdById }, async (tx) => {
      if (rule.action === 'criar_tarefa') {
        const assignee = p.assignTo === 'responsavel' ? responsible ?? p.assigneeId : p.assigneeId;
        if (!assignee) throw Object.assign(new Error('Evento sem responsável e automação sem pessoa padrão'), { name: 'PermanentError' });
        const t = await tx.task.create({
          data: {
            organizationId: orgId, title: (p.title ?? 'Tarefa automática').replace('{evento}', label), description: [p.description, `Criada pela automação "${rule.name}" a partir do evento ${label}.`].filter(Boolean).join('\n\n'),
            processId: processId && (await tx.legalProcess.findFirst({ where: { id: processId }, select: { id: true } })) ? processId : null,
            assigneeId: assignee, createdById: rule.createdById, priority: p.priority ?? 'normal', dueAt: p.dueInDays ? new Date(Date.now() + p.dueInDays * 86_400_000) : null, participantIds: [],
          },
        });
        await this.audit.log(tx, { orgId, actorId: null, action: 'automation.task_created', entityType: 'task', entityId: t.id, changes: { ruleId, eventId: ev.id }, ip: null });
        await this.notif.notify(tx, { orgId, userIds: [assignee], kind: 'task', title: `Nova tarefa automática: ${t.title}`, link: `/tarefas/${t.id}`, sourceType: 'task', sourceId: t.id, dedupKey: `auto:${ev.id}:${ruleId}` });
        return { taskId: t.id };
      }
      const users = p.notify === 'responsavel' ? [responsible, ...(p.userIds ?? [])].filter((x): x is string => !!x) : p.userIds ?? [];
      if (!users.length) throw Object.assign(new Error('Ninguém para notificar'), { name: 'PermanentError' });
      await this.notif.notify(tx, { orgId, userIds: users, kind: 'automacao', title: p.message?.trim() || label, body: `Automação "${rule.name}"`, link, sourceType: ev.entityType ?? 'event', sourceId: ev.entityId ?? ev.id, dedupKey: `auto:${ev.id}:${ruleId}` });
      return { notified: users.length };
    });
  }
}

export function linkFor(type: string | null, id: string | null) {
  if (!type || !id) return undefined;
  return ({ publication: `/publicacoes/${id}`, deadline: `/prazos/${id}`, task: `/tarefas/${id}`, contract: `/contratos/${id}`, fin_entry: `/financeiro/lancamentos/${id}`, process: `/processos/${id}`, case: `/casos/${id}`, contact: `/contatos/${id}` } as Record<string, string>)[type];
}
