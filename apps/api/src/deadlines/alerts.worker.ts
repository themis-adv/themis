import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DbService } from '../common/db.service';
import { DeadlinesService } from './deadlines.service';

/** Verificação horária dos alertas graduados de prazo (10.06). Ativado com ENABLE_WORKER=1. */
@Injectable()
export class DeadlineAlertsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('AlertasPrazo');
  private conn?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private deadlines: DeadlinesService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1') return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue('deadline-alerts', { connection: this.conn });
    await this.queue.upsertJobScheduler('alerts-all', { every: 3_600_000 }, { name: 'alerts' });
    this.worker = new Worker('deadline-alerts', async () => {
      const orgs = await this.db.system((tx) => tx.deadline.findMany({ where: { status: { notIn: ['cumprido', 'cancelado', 'protocolado'] } }, distinct: ['organizationId'], select: { organizationId: true } }));
      let alerted = 0;
      for (const o of orgs) alerted += (await this.deadlines.runAlerts(o.organizationId)).alerted;
      return { alerted };
    }, { connection: this.conn, concurrency: 1 });
    this.worker.on('failed', (_j, err) => this.log.warn(`alertas falharam: ${err.message}`));
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }
}
