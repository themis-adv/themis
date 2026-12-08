import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DbService } from '../common/db.service';
import { PublicationsService } from './publications.service';

const QUEUE = 'djen-capture';
const INTERVAL_MS = Number(process.env.DJEN_CAPTURE_INTERVAL_HOURS ?? 4) * 3_600_000;

/**
 * Captura periódica de publicações no DJEN por OAB monitorada (09.01/09.02).
 * Job idempotente por OAB e janela; 429 do DJEN => retentativa com backoff. Ativado com ENABLE_WORKER=1.
 */
@Injectable()
export class PublicationsWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('CapturaDJEN');
  private conn?: IORedis;
  queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private pubs: PublicationsService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1' || !this.pubs.djen.enabled) return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue(QUEUE, { connection: this.conn });
    await this.queue.upsertJobScheduler('enqueue-all', { every: INTERVAL_MS }, { name: 'enqueue' });
    this.worker = new Worker(QUEUE, (job) => this.handle(job), { connection: this.conn, concurrency: 1, limiter: { max: Number(process.env.DJEN_RATE_PER_MIN ?? 10), duration: 60_000 } });
    this.worker.on('failed', (job, err) => this.log.warn(`job ${job?.id} falhou: ${err.message}`));
    this.log.log(`Captura DJEN ativa; a cada ${INTERVAL_MS / 3_600_000}h`);
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }

  private async handle(job: Job) {
    if (job.name === 'enqueue') {
      const rows = await this.db.system((tx) => tx.monitoredOab.findMany({ where: { active: true }, select: { id: true, organizationId: true } }));
      const slot = Math.floor(Date.now() / INTERVAL_MS);
      await this.queue!.addBulk(rows.map((r) => ({
        name: 'capture', data: { orgId: r.organizationId, oabId: r.id },
        opts: { jobId: `cap-${r.id}-${slot}`, attempts: 4, backoff: { type: 'exponential', delay: 120_000 }, removeOnComplete: 1000, removeOnFail: false },
      })));
      return { enqueued: rows.length };
    }
    const r = await this.pubs.captureOab(job.data.orgId, job.data.oabId);
    if (r.status === 'erro' && (r.kind === 'rate' || r.kind === 'network')) throw new Error(r.error); // retentativa
    return r;
  }
}
