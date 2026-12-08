import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DbService } from '../common/db.service';
import { ContractsService } from '../contracts/contracts.service';
import { dispatchEvent } from '../providers/dispatch';
import { BillingService } from './billing.service';

const MAX_ATTEMPTS = 10;

/**
 * Rotinas de fundo da fase 4 (ENABLE_WORKER=1):
 * - régua de cobrança diária (15.09), com registro de cada envio;
 * - a cada 30 min: reprocessa eventos de webhook que falharam e consulta no provedor pedidos de
 *   assinatura e cobranças em aberto (caso um webhook não tenha chegado). O provedor é a autoridade.
 */
@Injectable()
export class FinanceWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('RotinasFase4');
  private conn?: IORedis;
  private queue?: Queue;
  private worker?: Worker;

  constructor(private db: DbService, private billing: BillingService, private contracts: ContractsService) {}

  async onModuleInit() {
    if (process.env.ENABLE_WORKER !== '1') return;
    this.conn = new IORedis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    this.queue = new Queue('fase4', { connection: this.conn });
    // 09:00 de Brasília (12:00 UTC), fora da madrugada para não enviar lembrete em horário impróprio.
    await this.queue.upsertJobScheduler('dunning', { pattern: '0 12 * * *' }, { name: 'dunning' });
    await this.queue.upsertJobScheduler('provider-sync', { every: 30 * 60_000 }, { name: 'sync' });
    this.worker = new Worker('fase4', (job) => (job.name === 'dunning' ? this.dunning() : this.sync()), { connection: this.conn, concurrency: 1 });
    this.worker.on('failed', (j, err) => this.log.warn(`${j?.name} falhou: ${err.message}`));
  }

  async dunning() {
    const orgs = await this.db.system((tx) => tx.dunningRule.findMany({ where: { active: true }, distinct: ['organizationId'], select: { organizationId: true } }));
    let sent = 0;
    for (const o of orgs) {
      try { sent += (await this.billing.runDunning(o.organizationId)).sent; } catch (e) { this.log.warn(`régua ${o.organizationId}: ${(e as Error).message}`); }
    }
    return { sent };
  }

  async sync() {
    const stale = new Date(Date.now() - 5 * 60_000);
    const events = await this.db.system((tx) => tx.providerEvent.findMany({ where: { processedAt: null, attempts: { lt: MAX_ATTEMPTS }, receivedAt: { lt: stale } }, orderBy: { receivedAt: 'asc' }, take: 200 }));
    let retried = 0;
    for (const ev of events) {
      try {
        await dispatchEvent(this.contracts, this.billing, ev);
        await this.db.system((tx) => tx.providerEvent.update({ where: { id: ev.id }, data: { processedAt: new Date(), error: null, attempts: { increment: 1 } } }));
        retried++;
      } catch (e) {
        await this.db.system((tx) => tx.providerEvent.update({ where: { id: ev.id }, data: { error: (e as Error).message.slice(0, 500), attempts: { increment: 1 } } }));
      }
    }
    const sigs = await this.db.system((tx) => tx.signatureRequest.findMany({ where: { provider: 'zapsign', status: 'aguardando', externalId: { not: null }, updatedAt: { lt: stale } }, select: { organizationId: true, externalId: true }, take: 200 }));
    for (const s of sigs) await this.contracts.syncByToken(s.organizationId, s.externalId!).catch((e) => this.log.warn(`assinatura: ${(e as Error).message}`));
    const charges = await this.db.system((tx) => tx.charge.findMany({ where: { provider: 'asaas', status: { in: ['pendente', 'vencida'] }, externalId: { not: null }, updatedAt: { lt: stale } }, select: { organizationId: true, externalId: true }, take: 500 }));
    for (const c of charges) await this.billing.applyAsaasEvent(c.organizationId, 'PAYMENT_SYNC', c.externalId!, '').catch((e) => this.log.warn(`cobrança: ${(e as Error).message}`));
    return { retried, signatures: sigs.length, charges: charges.length };
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.conn?.quit();
  }
}
