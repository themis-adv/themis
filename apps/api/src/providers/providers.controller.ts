import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { Auth, OrgContext, Perm, Webhook } from '../common/auth-context';
import { sha256 } from '../common/crypto';
import { parse, uuid } from '../common/validation';
import { ContractsService } from '../contracts/contracts.service';
import { BillingService } from '../finance/billing.service';
import { dispatchEvent } from './dispatch';
import { PROVIDERS, ProvidersService, WEBHOOK_HEADER } from './providers.service';

const provider = z.enum(PROVIDERS);

/** Conexão das contas de provedores (Configurações › Integrações) e recepção de webhooks. */
@Controller()
export class ProvidersController {
  private readonly log = new Logger('Webhooks');
  constructor(private s: ProvidersService, private contracts: ContractsService, private finance: BillingService) {}

  @Get('providers/:p') @Perm('integracoes', 'view')
  status(@Auth() a: OrgContext, @Param('p') p: string) { return this.s.status(a, parse(provider, p)); }

  @Post('providers/:p') @Perm('configuracoes', 'edit')
  connect(@Auth() a: OrgContext, @Param('p') p: string, @Body() b: unknown) {
    return this.s.connect(a, parse(provider, p), parse(z.object({ environment: z.enum(['sandbox', 'producao']), apiKey: z.string().min(16).max(500) }), b));
  }

  @Post('providers/:p/check') @Perm('integracoes', 'view')
  check(@Auth() a: OrgContext, @Param('p') p: string) { return this.s.check(a, parse(provider, p)); }

  @Delete('providers/:p') @Perm('configuracoes', 'edit')
  revoke(@Auth() a: OrgContext, @Param('p') p: string) { return this.s.revoke(a, parse(provider, p)); }

  /**
   * Webhooks: autenticados pelo token da credencial; o corpo é guardado (idempotente) e o estado é
   * conferido na API do provedor antes de mudar qualquer coisa. Falha de processamento => 500
   * para o provedor reenviar; reenvio de evento já processado => 200 sem efeito.
   */
  @Webhook() @Throttle({ default: { limit: 120, ttl: 60_000 } }) @HttpCode(200) @Post('webhooks/:p/:credentialId')
  async webhook(@Param('p') p: string, @Param('credentialId') cid: string, @Req() req: Request, @Body() body: unknown) {
    const prov = parse(provider, p);
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, any>;
    const token = req.headers[WEBHOOK_HEADER[prov]] as string | undefined;
    let meta: { eventKey: string; type: string; externalId: string | null };
    if (prov === 'asaas') {
      const pay = b.payment ?? {};
      meta = { eventKey: String(b.id ?? sha256(JSON.stringify([b.event, pay.id, pay.status, b.dateCreated]))), type: String(b.event ?? 'desconhecido'), externalId: pay.id ? String(pay.id) : null };
    } else {
      const docToken = b.token ?? b.doc_token ?? b.document?.token ?? b.data?.document?.token ?? null;
      meta = { eventKey: sha256(JSON.stringify(body)), type: String(b.event_type ?? b.event ?? 'desconhecido'), externalId: docToken ? String(docToken) : null };
    }
    const { event, duplicate } = await this.s.receive(prov, parse(uuid, cid), token, { ...meta, payload: body });
    if (duplicate) return { ok: true, duplicate: true };
    try {
      const r = await dispatchEvent(this.contracts, this.finance, event);
      await this.s.markEvent(event.id, null);
      return { ok: true, result: r };
    } catch (e) {
      await this.s.markEvent(event.id, (e as Error).message);
      this.log.warn(`${prov} ${meta.type}: ${(e as Error).message}`);
      throw e;
    }
  }
}
