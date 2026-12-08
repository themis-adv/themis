import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { OrgContext } from '../common/auth-context';
import { DbService } from '../common/db.service';
import { snapshot } from '../common/metrics';
import { NotificationsService } from '../notifications/notifications.service';

export const QUEUES = ['datajud-sync', 'djen-capture', 'task-recurrence', 'deadline-alerts', 'fase4', 'fase5'];

/** Saúde operacional (20.04): filas, integrações, entregas e tempo de resposta. */
@Injectable()
export class ObservabilityService implements OnModuleDestroy {
  private readonly log = new Logger('Observabilidade');
  private conn?: IORedis;

  constructor(private db: DbService, private notif: NotificationsService) {}

  async onModuleDestroy() { await this.conn?.quit().catch(() => undefined); }

  /** Contagem das filas BullMQ. Sem Redis acessível, devolve o erro em vez de números inventados. */
  async queues() {
    try {
      this.conn ??= new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 1, lazyConnect: true, connectTimeout: 2000 });
      if (this.conn.status === 'wait') await this.conn.connect();
      const out: ({ name: string } & Record<string, number | string>)[] = [];
      for (const name of QUEUES) {
        const q = new Queue(name, { connection: this.conn });
        const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
        out.push({ name, ...c });
      }
      return { ok: true as const, queues: out };
    } catch (e) {
      return { ok: false as const, error: `Redis indisponível: ${(e as Error).message}`, queues: [] };
    }
  }

  orgHealth(a: OrgContext) {
    return this.db.tenant(a, async (tx) => {
      const since = new Date(Date.now() - 86_400_000);
      const [runs, deliveries, providerPending, providerFailed, oabs, hooks, events] = await Promise.all([
        tx.connectorRun.groupBy({ by: ['connector', 'status'], where: { startedAt: { gte: since } }, _count: true }),
        tx.delivery.groupBy({ by: ['status'], _count: true }),
        tx.providerEvent.count({ where: { processedAt: null, attempts: { lt: 10 } } }),
        tx.providerEvent.count({ where: { processedAt: null, attempts: { gte: 10 } } }),
        tx.monitoredOab.groupBy({ by: ['status'], where: { active: true }, _count: true }),
        tx.webhookEndpoint.findMany({ select: { id: true, url: true, active: true, failures: true } }),
        tx.domainEvent.count({ where: { processedAt: null } }),
      ]);
      const connectors: Record<string, { ok: number; erro: number }> = {};
      for (const r of runs) { connectors[r.connector] ??= { ok: 0, erro: 0 }; (connectors[r.connector] as Record<string, number>)[r.status] = r._count; }
      const http = snapshot();
      return {
        connectors24h: connectors,
        deliveries: Object.fromEntries(deliveries.map((d) => [d.status, d._count])),
        eventsWaiting: events,
        providerEvents: { pending: providerPending, failed: providerFailed },
        oabs: Object.fromEntries(oabs.map((o) => [o.status, o._count])),
        webhooks: hooks,
        http: a.roleKey === 'admin' ? http : { since: http.since, requests: http.requests, errors5xx: http.errors5xx, avgMs: http.avgMs },
        queues: a.roleKey === 'admin' ? await this.queues() : null,
        worker: process.env.ENABLE_WORKER === '1' ? 'ativo neste processo' : 'não roda neste processo (ENABLE_WORKER)',
      };
    });
  }

  async gauges() {
    const g = await this.db.system(async (tx) => ({
      deliveries_pending: await tx.delivery.count({ where: { status: 'pendente' } }),
      deliveries_failed: await tx.delivery.count({ where: { status: 'falhou' } }),
      domain_events_unprocessed: await tx.domainEvent.count({ where: { processedAt: null } }),
      provider_events_unprocessed: await tx.providerEvent.count({ where: { processedAt: null } }),
      connector_errors_1h: await tx.connectorRun.count({ where: { status: 'erro', startedAt: { gte: new Date(Date.now() - 3_600_000) } } }),
    }));
    const q = await this.queues();
    const out: Record<string, number> = { ...g, redis_up: q.ok ? 1 : 0 };
    for (const x of q.queues) { out[`queue_failed{queue="${x.name}"}`] = Number(x.failed ?? 0); out[`queue_waiting{queue="${x.name}"}`] = Number(x.waiting ?? 0); }
    return out;
  }

  /**
   * Alertas operacionais (worker, a cada 15 min): avisa os administradores quando algo trava —
   * entregas na fila de falhas, eventos de provedor sem processar ou conector com erro em série.
   */
  async alerts() {
    const orgs = await this.db.system((tx) => tx.organization.findMany({ select: { id: true } }));
    const hour = new Date().toISOString().slice(0, 13);
    let sent = 0;
    for (const o of orgs) {
      await this.db.system(async (tx) => {
        const [failed, stuck, errs] = await Promise.all([
          tx.delivery.count({ where: { organizationId: o.id, status: 'falhou', updatedAt: { gte: new Date(Date.now() - 86_400_000) } } }),
          tx.providerEvent.count({ where: { organizationId: o.id, processedAt: null, receivedAt: { lt: new Date(Date.now() - 3_600_000) } } }),
          tx.connectorRun.count({ where: { organizationId: o.id, status: 'erro', startedAt: { gte: new Date(Date.now() - 3_600_000) } } }),
        ]);
        const issues = [failed && `${failed} entrega(s) na fila de falhas`, stuck && `${stuck} evento(s) de provedor sem processar há mais de 1 h`, errs >= 5 && `${errs} erros de conector na última hora`].filter(Boolean) as string[];
        if (!issues.length) return;
        const admins = await tx.membership.findMany({ where: { organizationId: o.id, status: 'ACTIVE', role: { key: 'admin' } }, select: { userId: true } });
        await this.notif.notify(tx, { orgId: o.id, userIds: admins.map((m) => m.userId), kind: 'integration_failure', title: 'Atenção: rotinas automáticas com problema', body: issues.join('; '), link: '/configuracoes/saude', sourceType: 'organization', sourceId: o.id, dedupKey: `ops:${o.id}:${hour.slice(0, 10)}` });
        sent++;
      });
    }
    if (sent) this.log.warn(`alertas operacionais enviados para ${sent} escritório(s)`);
    return sent;
  }
}
