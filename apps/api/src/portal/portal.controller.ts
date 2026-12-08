import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { maxBytes, Upload } from '../attachments/storage';
import { Auth, OrgContext, Perm, Portal, PortalContext, PortalRoute, Public } from '../common/auth-context';
import { PORTAL_COOKIE } from '../common/auth.guard';
import { emailSchema, parse, passwordSchema, uuid } from '../common/validation';
import { sendFile } from '../documents/documents.controller';
import { PortalClientService } from './portal-client.service';
import { PortalService } from './portal.service';

const grants = z.array(z.object({ entityType: z.enum(['case', 'process']), entityId: uuid })).max(100);
const token = z.string().regex(/^[A-Za-z0-9_-]{30,64}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const target = { caseId: uuid.nullable().optional(), processId: uuid.nullable().optional() };
const client = (req: Request) => ({ ip: req.ip ?? null, ua: req.headers['user-agent'] ?? null });

function setPortalCookie(res: Response, t: string | null) {
  if (!t) return res.clearCookie(PORTAL_COOKIE, { path: '/' });
  res.cookie(PORTAL_COOKIE, t, { httpOnly: true, secure: (process.env.APP_URL ?? '').startsWith('https://'), sameSite: 'lax', path: '/', maxAge: 12 * 3_600_000 });
}

/** Portal do cliente (16): rotas do escritório em /client-portal, do cliente em /portal. */
@Controller()
export class PortalController {
  constructor(private s: PortalService, private c: PortalClientService) {}

  // ================= escritório =================

  @Get('client-portal/accounts') @Perm('portal', 'view')
  accounts(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.accounts(a, parse(z.object({ contactId: uuid.optional() }), q).contactId); }

  @Post('client-portal/accounts') @Perm('portal', 'create')
  invite(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.invite(a, parse(z.object({ contactId: uuid, grants: grants.min(1) }), b)); }

  @Put('client-portal/accounts/:id/grants') @Perm('portal', 'edit')
  setGrants(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.setGrants(a, parse(uuid, id), parse(z.object({ grants }), b).grants); }

  @Post('client-portal/accounts/:id/status') @HttpCode(200) @Perm('portal', 'edit')
  setStatus(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(500) }), b);
    return this.s.setStatus(a, parse(uuid, id), x.active, x.reason);
  }

  @Get('client-portal/updates') @Perm('portal', 'view')
  updates(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.updates(a, parse(z.object({ caseId: uuid.optional(), processId: uuid.optional(), status: z.enum(['rascunho', 'publicado', 'retirado']).optional() }), q)); }

  @Post('client-portal/updates') @Perm('portal', 'create')
  createUpdate(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createUpdate(a, parse(z.object({ ...target, sourceType: z.enum(['movement', 'publication', 'manual']), sourceId: uuid.nullable().optional(), title: z.string().trim().min(3).max(200), body: z.string().trim().min(3).max(5000), aiAnalysisId: uuid.nullable().optional() }), b));
  }

  @Patch('client-portal/updates/:id') @Perm('portal', 'edit')
  editUpdate(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.editUpdate(a, parse(uuid, id), parse(z.object({ title: z.string().trim().min(3).max(200).optional(), body: z.string().trim().min(3).max(5000).optional() }).strict(), b));
  }

  @Post('client-portal/updates/:id/publish') @HttpCode(200) @Perm('portal', 'approve')
  publish(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.publishUpdate(a, parse(uuid, id)); }

  @Post('client-portal/updates/:id/withdraw') @HttpCode(200) @Perm('portal', 'edit')
  withdraw(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.withdrawUpdate(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(500) }), b).reason); }

  @Get('client-portal/requests') @Perm('portal', 'view')
  requests(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.requests(a, parse(z.object({ contactId: uuid.optional(), status: z.enum(['aberto', 'enviado', 'aceito', 'cancelado']).optional() }), q)); }

  @Post('client-portal/requests') @Perm('portal', 'create')
  createRequest(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createRequest(a, parse(z.object({ contactId: uuid, ...target, title: z.string().trim().min(3).max(200), description: z.string().max(2000).nullable().optional(), dueDate: date.nullable().optional(), notify: z.boolean().optional() }), b));
  }

  @Post('client-portal/requests/:id/review') @HttpCode(200) @Perm('portal', 'edit')
  review(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.reviewRequest(a, parse(uuid, id), parse(z.object({ decision: z.enum(['aceitar', 'recusar', 'cancelar']), note: z.string().max(1000).nullable().optional() }), b));
  }

  @Get('client-portal/messages/:contactId') @Perm('portal', 'view')
  thread(@Auth() a: OrgContext, @Param('contactId') id: string) { return this.s.thread(a, parse(uuid, id)); }

  @Post('client-portal/messages') @Perm('portal', 'create')
  send(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.send(a, parse(z.object({ contactId: uuid, channel: z.enum(['portal', 'email']), subject: z.string().max(200).nullable().optional(), body: z.string().max(10_000).nullable().optional(), templateId: uuid.nullable().optional(), ...target }), b));
  }

  @Get('client-portal/templates') @Perm('portal', 'view')
  templates(@Auth() a: OrgContext) { return this.s.templates(a); }

  @Post('client-portal/templates') @Perm('portal', 'approve')
  createTemplate(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.saveTemplate(a, null, parse(tpl, b)); }

  @Put('client-portal/templates/:id') @Perm('portal', 'approve')
  updateTemplate(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.saveTemplate(a, parse(uuid, id), parse(tpl, b)); }

  @Get('client-portal/links') @Perm('portal', 'view')
  links(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.links(a, parse(z.object({ caseId: uuid.optional(), processId: uuid.optional() }), q)); }

  @Post('client-portal/links') @Perm('portal', 'create')
  createLink(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createLink(a, parse(z.object({ ...target, expiresInDays: z.number().int().min(1).max(30), sections: z.object({ status: z.boolean(), updates: z.boolean(), events: z.boolean(), documentIds: z.array(uuid).max(50) }) }), b));
  }

  @Post('client-portal/links/:id/revoke') @HttpCode(200) @Perm('portal', 'edit')
  revokeLink(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.revokeLink(a, parse(uuid, id)); }

  // ================= público (link de acompanhamento) =================

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('public/case-links/:token')
  publicLink(@Param('token') t: string) { return this.c.publicLink(parse(token, t)); }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('public/case-links/:token/documents/:docId')
  async publicLinkDoc(@Param('token') t: string, @Param('docId') d: string, @Res() res: Response) { sendFile(res, await this.c.publicLinkDownload(parse(token, t), parse(uuid, d))); }

  // ================= cliente =================

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('portal/accept-invite') @HttpCode(200)
  async accept(@Body() b: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const x = parse(z.object({ token: z.string().min(10).max(100), password: passwordSchema }), b);
    setPortalCookie(res, (await this.c.acceptInvite(x.token, x.password, client(req))).token);
    return { ok: true };
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('portal/login') @HttpCode(200)
  async login(@Body() b: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const x = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200), orgId: uuid.optional() }), b);
    const r = await this.c.login(x.email, x.password, x.orgId ?? null, client(req));
    if ('chooseOrg' in r) return r;
    setPortalCookie(res, r.token!);
    return { ok: true };
  }

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } }) @Post('portal/forgot') @HttpCode(200)
  forgot(@Body() b: unknown) { return this.c.forgot(parse(z.object({ email: emailSchema }), b).email); }

  @PortalRoute() @Post('portal/logout') @HttpCode(200)
  async logout(@Portal() p: PortalContext, @Res({ passthrough: true }) res: Response) { await this.c.logout(p); setPortalCookie(res, null); return { ok: true }; }

  @PortalRoute() @Get('portal/me')
  me(@Portal() p: PortalContext) { return this.c.me(p); }

  @PortalRoute() @Get('portal/home')
  home(@Portal() p: PortalContext) { return this.c.home(p); }

  @PortalRoute() @Get('portal/processes/:id')
  process(@Portal() p: PortalContext, @Param('id') id: string) { return this.c.process(p, parse(uuid, id)); }

  @PortalRoute() @Get('portal/documents')
  documents(@Portal() p: PortalContext) { return this.c.documents(p); }

  @PortalRoute() @Get('portal/documents/:id/download')
  async download(@Portal() p: PortalContext, @Param('id') id: string, @Res() res: Response) { sendFile(res, await this.c.download(p, parse(uuid, id))); }

  @PortalRoute() @Get('portal/requests')
  myRequests(@Portal() p: PortalContext) { return this.c.requests(p); }

  @PortalRoute() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('portal/requests/:id/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  upload(@Portal() p: PortalContext, @Param('id') id: string, @UploadedFile() f: Upload) { return this.c.upload(p, parse(uuid, id), f); }

  @PortalRoute() @Get('portal/messages')
  messages(@Portal() p: PortalContext) { return this.c.messages(p); }

  @PortalRoute() @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Post('portal/messages')
  sendMessage(@Portal() p: PortalContext, @Body() b: unknown) { return this.c.sendMessage(p, parse(z.object({ body: z.string().trim().min(1).max(5000), processId: uuid.nullable().optional() }), b)); }

  @PortalRoute() @Get('portal/billing')
  billing(@Portal() p: PortalContext) { return this.c.billing(p); }
}

const tpl = z.object({ name: z.string().trim().min(2).max(120), channel: z.enum(['portal', 'email']), subject: z.string().max(200).nullable().optional(), body: z.string().trim().min(3).max(10_000), active: z.boolean().optional() });
