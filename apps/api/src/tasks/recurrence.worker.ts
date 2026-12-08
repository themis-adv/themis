import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DbService } from '../common/db.service';
import { TasksService } from './tasks.service';

/** Geração periódica de tarefas recorrentes (11.06). Idempotente por ciclo. Ativado com ENABLE_WORKER=1. */
@Injectable()
export class RecurrenceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Recorrencia');
  private conn?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private tasks: TasksService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1') return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue('task-recurrence', { connection: this.conn });
    await this.queue.upsertJobScheduler('generate-all', { every: 3_600_000 }, { name: 'generate' });
    this.worker = new Worker('task-recurrence', async () => {
      const orgs = await this.db.system((tx) => tx.taskRecurrence.findMany({ where: { active: true }, distinct: ['organizationId'], select: { organizationId: true } }));
      let created = 0;
      for (const o of orgs) created += await this.tasks.generate(o.organizationId);
      return { created };
    }, { connection: this.conn, concurrency: 1 });
    this.worker.on('failed', (_j, err) => this.log.warn(`geração falhou: ${err.message}`));
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }
}
