import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { LegalAiService } from '../ai/legal-ai.service';
import { DbService } from '../common/db.service';
import { ReportsService } from '../reports/reports.service';
import { ObservabilityService } from './observability.service';
import { SaasService } from './saas.service';

/**
 * Rotinas de fundo da fase 5 (ENABLE_WORKER=1):
 * - a cada 30 s: eventos do domínio → automações e webhooks, com novas tentativas e fila de falhas;
 * - a cada 15 min: alertas operacionais para administradores;
 * - a cada hora: relatórios agendados;
 * - diário: limpeza de exportações vencidas, sessões do portal expiradas e retenção das saídas de IA.
 */
@Injectable()
export class Fase5Worker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('RotinasFase5');
  private conn?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private saas: SaasService, private obs: ObservabilityService, private reports: ReportsService, private ai: LegalAiService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1') return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue('fase5', { connection: this.conn });
    await this.queue.upsertJobScheduler('deliveries', { every: 30_000 }, { name: 'deliveries' });
    await this.queue.upsertJobScheduler('alerts', { every: 15 * 60_000 }, { name: 'alerts' });
    await this.queue.upsertJobScheduler('reports', { pattern: '5 * * * *' }, { name: 'reports' });
    await this.queue.upsertJobScheduler('cleanup', { pattern: '30 6 * * *' }, { name: 'cleanup' }); // 03:30 Brasília
    this.worker = new Worker('fase5', (job) => this.run(job.name), { connection: this.conn, concurrency: 1 });
    this.worker.on('failed', (j, err) => this.log.warn(`${j?.name} falhou: ${err.message}`));
  }

  run(name: string) {
    switch (name) {
      case 'deliveries': return this.saas.processNow();
      case 'alerts': return this.obs.alerts();
      case 'reports': return this.reports.runDue();
      default: return this.cleanup();
    }
  }

  async cleanup() {
    const exports = await this.reports.cleanupExports();
    const sessions = await this.db.system((tx) => tx.portalSession.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date(Date.now() - 7 * 86_400_000) } }, { revokedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } }] } }));
    const tokens = await this.db.system((tx) => tx.portalToken.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } }));
    const ai = await this.ai.purgeExpired();
    this.log.log(`limpeza: ${exports} exportação(ões), ${sessions.count} sessão(ões), ${tokens.count} token(s), ${ai} saída(s) de IA expurgada(s)`);
    return { exports, sessions: sessions.count, tokens: tokens.count, ai };
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }
}
