import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { OrgContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { decryptSecret, encryptSecret, randomToken, safeEqual, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { ASAAS_URLS, AsaasClient } from './asaas';
import { ProviderError } from './http';
import { ZAPSIGN_URLS, ZapSignClient } from './zapsign';

export const PROVIDERS = ['zapsign', 'asaas'] as const;
export type Provider = (typeof PROVIDERS)[number];
export type Env = 'sandbox' | 'producao';

const NAMES: Record<Provider, string> = { zapsign: 'ZapSign', asaas: 'Asaas' };
/** Cabeçalho que o provedor envia com o token do webhook. */
export const WEBHOOK_HEADER: Record<Provider, string> = { zapsign: 'x-themis-webhook-token', asaas: 'asaas-access-token' };

/**
 * Credenciais de provedores por escritório (14.03 / 15.08):
 * - a chave é testada contra a API antes de ser aceita e fica criptografada (AES-256-GCM);
 * - nunca volta para o navegador (só os 4 últimos caracteres);
 * - conectar de novo = rotação: a credencial anterior é revogada na mesma transação;
 * - cada credencial tem seu próprio token de webhook, mostrado uma única vez.
 */
@Injectable()
export class ProvidersService {
  constructor(private db: DbService, private audit: AuditService) {}

  webhookUrl(p: Provider, credentialId: string) {
    const base = process.env.WEBHOOK_BASE_URL ?? process.env.APP_URL ?? 'http://localhost:3000';
    return `${base.replace(/\/$/, '')}/api/webhooks/${p}/${credentialId}`;
  }

  private client(p: Provider, env: Env, key: string) {
    return p === 'zapsign' ? new ZapSignClient(ZAPSIGN_URLS[env](), key) : new AsaasClient(ASAAS_URLS[env](), key);
  }

  async status(a: OrgContext, p: Provider) {
    const c = await this.db.tenant(a, (tx) => tx.providerCredential.findFirst({ where: { provider: p, revokedAt: null } }));
    const history = await this.db.tenant(a, (tx) => tx.providerCredential.findMany({ where: { provider: p }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, environment: true, secretHint: true, status: true, createdAt: true, revokedAt: true, createdById: true } }));
    const events = c ? await this.db.tenant(a, (tx) => tx.providerEvent.findMany({ where: { credentialId: c.id }, orderBy: { receivedAt: 'desc' }, take: 20, select: { id: true, type: true, externalId: true, receivedAt: true, processedAt: true, error: true, attempts: true } })) : [];
    return {
      provider: p, name: NAMES[p], configured: !!c && c.status === 'ativo',
      credential: c ? { id: c.id, environment: c.environment, secretHint: c.secretHint, status: c.status, statusReason: c.statusReason, lastCheckAt: c.lastCheckAt, createdAt: c.createdAt, webhookUrl: this.webhookUrl(p, c.id), webhookHeader: WEBHOOK_HEADER[p] } : null,
      history, events,
    };
  }

  async connect(a: OrgContext, p: Provider, b: { environment: Env; apiKey: string }) {
    const key = b.apiKey.trim();
    if (key.length < 16) throw new BadRequestException('Chave de API inválida');
    try {
      await this.client(p, b.environment, key).ping();
    } catch (e) {
      // Chave não verificada não é guardada.
      throw new UnprocessableEntityException(`Não foi possível validar a chave: ${(e as Error).message}`);
    }
    const token = randomToken(32);
    const row = await this.db.tenant(a, async (tx) => {
      const prev = await tx.providerCredential.updateMany({ where: { provider: p, revokedAt: null }, data: { revokedAt: new Date(), status: 'revogado' } });
      const c = await tx.providerCredential.create({ data: {
        organizationId: a.orgId, provider: p, environment: b.environment, secretEnc: encryptSecret(key), secretHint: key.slice(-4),
        webhookTokenHash: sha256(token), status: 'ativo', lastCheckAt: new Date(), createdById: a.userId,
      } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: prev.count ? 'provider.rotate' : 'provider.connect', entityType: 'provider', entityId: c.id, changes: { provider: p, environment: b.environment, hint: c.secretHint }, ip: a.ip });
      return c;
    });
    return { id: row.id, environment: row.environment, secretHint: row.secretHint, webhookUrl: this.webhookUrl(p, row.id), webhookHeader: WEBHOOK_HEADER[p], webhookToken: token };
  }

  async check(a: OrgContext, p: Provider) {
    const c = await this.db.tenant(a, (tx) => tx.providerCredential.findFirst({ where: { provider: p, revokedAt: null } }));
    if (!c) throw new NotFoundException(`${NAMES[p]} não configurado`);
    let ok = true;
    let reason: string | null = null;
    try { await this.client(p, c.environment as Env, decryptSecret(c.secretEnc)).ping(); } catch (e) { ok = false; reason = (e as Error).message; }
    await this.db.tenant(a, (tx) => tx.providerCredential.update({ where: { id: c.id }, data: { status: ok ? 'ativo' : 'falha', statusReason: reason, lastCheckAt: new Date() } }));
    return { ok, reason };
  }

  revoke(a: OrgContext, p: Provider) {
    return this.db.tenant(a, async (tx) => {
      const r = await tx.providerCredential.updateMany({ where: { provider: p, revokedAt: null }, data: { revokedAt: new Date(), status: 'revogado' } });
      await this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'provider.revoke', entityType: 'provider', changes: { provider: p }, ip: a.ip });
      return { revoked: r.count };
    });
  }

  /** Credencial ativa do escritório, já decriptada. Sem credencial => 503 com mensagem clara. */
  async active(tx: Tx, orgId: string, p: Provider) {
    const c = await tx.providerCredential.findFirst({ where: { organizationId: orgId, provider: p, revokedAt: null } });
    if (!c) throw new ServiceUnavailableException(`${NAMES[p]} não configurado. Conecte a conta em Configurações › Integrações.`);
    return { id: c.id, environment: c.environment as Env, key: decryptSecret(c.secretEnc) };
  }

  zapsign(c: { environment: Env; key: string }) { return new ZapSignClient(ZAPSIGN_URLS[c.environment](), c.key); }
  asaas(c: { environment: Env; key: string }) { return new AsaasClient(ASAAS_URLS[c.environment](), c.key); }

  /**
   * Webhook: autentica pelo token da credencial (comparação em tempo constante) e grava o evento
   * na caixa de entrada. Reentrega idêntica não duplica; evento não processado é reprocessado.
   */
  async receive(p: Provider, credentialId: string, token: string | undefined, b: { eventKey: string; type: string; externalId: string | null; payload: unknown }) {
    return this.db.system(async (tx) => {
      const c = await tx.providerCredential.findFirst({ where: { id: credentialId, provider: p } });
      if (!c || !token || !safeEqual(sha256(token), c.webhookTokenHash)) throw new UnauthorizedException('Webhook não autenticado');
      if (c.revokedAt) throw new UnauthorizedException('Credencial revogada');
      const existing = await tx.providerEvent.findUnique({ where: { provider_eventKey: { provider: p, eventKey: b.eventKey } } });
      if (existing) {
        if (existing.organizationId !== c.organizationId) throw new UnauthorizedException('Webhook não autenticado');
        return { event: existing, duplicate: !!existing.processedAt };
      }
      const event = await tx.providerEvent.create({ data: { organizationId: c.organizationId, provider: p, credentialId: c.id, eventKey: b.eventKey, type: b.type.slice(0, 80), externalId: b.externalId, payload: b.payload as object } });
      return { event, duplicate: false };
    });
  }

  async markEvent(id: string, error: string | null) {
    await this.db.system((tx) => tx.providerEvent.update({ where: { id }, data: { attempts: { increment: 1 }, ...(error ? { error: error.slice(0, 500) } : { processedAt: new Date(), error: null }) } }));
  }
}

export const isProviderError = (e: unknown): e is ProviderError => e instanceof ProviderError;
