import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, NoOrg, OrgContext, Perm, Public } from '../common/auth-context';
import { safeEqual, sha256 } from '../common/crypto';
import { EVENT_TYPES } from '../common/events';
import { parse, uuid } from '../common/validation';
import { API_SCOPES, AUTOMATION_ACTIONS, SaasService } from './saas.service';
import { ObservabilityService } from './observability.service';
import { prometheus } from '../common/metrics';

const eventKey = z.enum(Object.keys(EVENT_TYPES) as [keyof typeof EVENT_TYPES, ...(keyof typeof EVENT_TYPES)[]]);
const automation = z.object({
  name: z.string().trim().min(2).max(120), event: eventKey, conditions: z.record(z.string().max(40), z.string().max(80)).optional(),
  action: z.enum(Object.keys(AUTOMATION_ACTIONS) as ['criar_tarefa', 'notificar']), active: z.boolean().optional(),
  params: z.object({
    title: z.string().trim().max(200).optional(), description: z.string().max(2000).optional(), assigneeId: uuid.optional(), assignTo: z.enum(['responsavel', 'fixo']).optional(),
    dueInDays: z.number().int().min(0).max(365).optional(), priority: z.enum(['baixa', 'normal', 'alta', 'urgente']).optional(),
    userIds: z.array(uuid).max(20).optional(), notify: z.enum(['responsavel', 'pessoas']).optional(), message: z.string().max(300).optional(),
  }).strict(),
});

@Controller()
export class SaasController {
  constructor(private s: SaasService, private obs: ObservabilityService) {}

  // plano e consumo
  @Get('saas/plan') @Perm('configuracoes', 'view')
  plan(@Auth() a: OrgContext) { return this.s.plan(a); }

  @Put('platform/organizations/:id/plan') @NoOrg()
  setPlan(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(z.object({ plan: z.string().max(40), note: z.string().trim().min(3).max(500) }), b);
    return this.s.setPlan(a, parse(uuid, id), x.plan, x.note);
  }

  // chaves da API pública
  @Get('saas/api-keys') @Perm('configuracoes', 'view')
  apiKeys(@Auth() a: OrgContext) { return this.s.apiKeys(a).then((rows) => ({ rows, scopes: API_SCOPES })); }

  @Post('saas/api-keys') @Perm('configuracoes', 'edit')
  createKey(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createApiKey(a, parse(z.object({ name: z.string().trim().min(2).max(80), scopes: z.array(z.enum(Object.keys(API_SCOPES) as [keyof typeof API_SCOPES])).min(1), expiresInDays: z.number().int().min(1).max(730).nullable().optional() }), b));
  }

  @Post('saas/api-keys/:id/revoke') @HttpCode(200) @Perm('configuracoes', 'edit')
  revokeKey(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.revokeApiKey(a, parse(uuid, id)); }

  // webhooks de saída
  @Get('saas/webhooks') @Perm('configuracoes', 'view')
  webhooks(@Auth() a: OrgContext) { return this.s.webhooks(a); }

  @Post('saas/webhooks') @Perm('configuracoes', 'edit')
  createWebhook(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createWebhook(a, parse(z.object({ url: z.string().trim().max(500), events: z.array(z.string().max(60)).min(1).max(30) }), b));
  }

  @Patch('saas/webhooks/:id') @Perm('configuracoes', 'edit')
  updateWebhook(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.updateWebhook(a, parse(uuid, id), parse(z.object({ url: z.string().trim().max(500).optional(), events: z.array(z.string().max(60)).min(1).max(30).optional(), active: z.boolean().optional() }).strict(), b));
  }

  @Post('saas/webhooks/:id/rotate') @HttpCode(200) @Perm('configuracoes', 'edit')
  rotate(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.rotateWebhook(a, parse(uuid, id)); }

  @Post('saas/webhooks/:id/ping') @HttpCode(200) @Perm('configuracoes', 'edit')
  ping(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.pingWebhook(a, parse(uuid, id)); }

  @Delete('saas/webhooks/:id') @Perm('configuracoes', 'edit')
  removeWebhook(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.removeWebhook(a, parse(uuid, id)); }

  // automações
  @Get('saas/automations') @Perm('configuracoes', 'view')
  automations(@Auth() a: OrgContext) { return this.s.automations(a); }

  @Post('saas/automations') @Perm('configuracoes', 'edit')
  createAutomation(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.saveAutomation(a, null, parse(automation, b)); }

  @Put('saas/automations/:id') @Perm('configuracoes', 'edit')
  updateAutomation(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.saveAutomation(a, parse(uuid, id), parse(automation, b)); }

  @Delete('saas/automations/:id') @Perm('configuracoes', 'edit')
  removeAutomation(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.removeAutomation(a, parse(uuid, id)); }

  // entregas e fila de falhas
  @Get('saas/deliveries') @Perm('configuracoes', 'view')
  deliveries(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.deliveries(a, parse(z.object({ status: z.enum(['pendente', 'ok', 'falhou', 'descartada']).optional(), target: z.enum(['automation', 'webhook']).optional() }), q));
  }

  @Post('saas/deliveries/:id/retry') @HttpCode(200) @Perm('configuracoes', 'edit')
  retry(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.retryDelivery(a, parse(uuid, id)); }

  // saúde e observabilidade
  @Get('saas/health') @Perm('integracoes', 'view')
  health(@Auth() a: OrgContext) { return this.obs.orgHealth(a); }

  /** Métricas para Prometheus/Grafana. Exige METRICS_TOKEN (Bearer); sem ele configurado, fica desligado. */
  @Public() @Get('metrics')
  async metrics(@Req() req: Request, @Res() res: Response) {
    const token = process.env.METRICS_TOKEN;
    const got = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!token || !got || !safeEqual(sha256(got), sha256(token))) throw new UnauthorizedException('Métricas desativadas ou token inválido');
    res.type('text/plain; version=0.0.4').send(prometheus(await this.obs.gauges()));
  }
}
