import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DbService } from '../common/db.service';
import { ProcessesService } from '../processes/processes.service';

const QUEUE = 'datajud-sync';
const INTERVAL_MS = Number(process.env.DATAJUD_SYNC_INTERVAL_HOURS ?? 6) * 3_600_000;

/**
 * Agendador de consultas periódicas (08.02) e fila de eventos (20.03):
 * - job repetitivo "enqueue" lista processos monitorados de todos os escritórios
 * - um job por processo, com id idempotente por janela, 3 tentativas com backoff exponencial
 * - limite de taxa global no worker; jobs que esgotam tentativas ficam na fila de falhas (dead-letter)
 * Ativado com ENABLE_WORKER=1.
 */
@Injectable()
export class MonitoringWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Monitoramento');
  private conn?: IORedis;
  queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private processes: ProcessesService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1') return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue(QUEUE, { connection: this.conn });
    await this.queue.upsertJobScheduler('enqueue-all', { every: INTERVAL_MS }, { name: 'enqueue' });
    this.worker = new Worker(QUEUE, (job) => this.handle(job), {
      connection: this.conn,
      concurrency: 2,
      limiter: { max: Number(process.env.DATAJUD_RATE_PER_MIN ?? 30), duration: 60_000 },
    });
    this.worker.on('failed', (job, err) => this.log.warn(`job ${job?.id} falhou: ${err.message}`));
    this.log.log(`Worker ativo; consulta a cada ${INTERVAL_MS / 3_600_000}h`);
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }

  private async handle(job: Job) {
    if (job.name === 'enqueue') {
      if (!this.processes.datajud.configured) {
        this.log.warn('DATAJUD_API_KEY ausente: consultas não executadas');
        return { skipped: true };
      }
      const rows = await this.db.system((tx) =>
        tx.legalProcess.findMany({ where: { status: 'ativo', cnj: { not: null }, monitoring: { in: ['ativo', 'pendente', 'falha'] } }, select: { id: true, organizationId: true } }));
      const slot = Math.floor(Date.now() / INTERVAL_MS);
      await this.queue!.addBulk(rows.map((r) => ({
        name: 'sync',
        data: { orgId: r.organizationId, processId: r.id },
        opts: { jobId: `sync-${r.id}-${slot}`, attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 1000, removeOnFail: false },
      })));
      return { enqueued: rows.length };
    }
    const r = await this.processes.syncProcess(job.data.orgId, job.data.processId);
    if (r.status === 'erro') throw new Error(r.error); // aciona retentativa
    return r;
  }

  /** Enfileira uma consulta imediata (ação "Atualizar agora"). */
  async enqueueNow(orgId: string, processId: string) {
    if (!this.queue) return this.processes.syncProcess(orgId, processId);
    await this.queue.add('sync', { orgId, processId }, { jobId: `sync-${processId}-now-${Math.floor(Date.now() / 60_000)}`, attempts: 1, removeOnComplete: 1000, removeOnFail: false });
    return { status: 'enfileirado' };
  }

  async stats() {
    if (!this.queue) return { enabled: false };
    const counts = await this.queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
    return { enabled: true, counts };
  }
}
