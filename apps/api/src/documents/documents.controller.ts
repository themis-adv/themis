import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { maxBytes, Upload } from '../attachments/storage';
import { Auth, OrgContext, Perm, Public } from '../common/auth-context';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { CATEGORIES, DocumentsService } from './documents.service';
import { SharesService } from './shares.service';
import { TEMPLATE_KINDS, TemplatesService } from './templates.service';

const tags = z.array(z.string().trim().min(1).max(40)).max(20);
const meta = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folderId: uuid.nullable().optional(), category: z.enum(CATEGORIES).nullable().optional(), tags: tags.optional(),
  contactId: uuid.nullable().optional(), caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(),
  isEvidence: z.boolean().optional(), restricted: z.boolean().optional(), allowedUserIds: z.array(uuid).max(50).optional(), clientVisible: z.boolean().optional(),
});
const refs = z.object({ contactId: uuid.nullable().optional(), caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), lawyerId: uuid.nullable().optional(), contractId: uuid.nullable().optional(), values: z.record(z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/), z.string().max(5000)).optional() });
const tpl = z.object({ name: z.string().trim().min(2).max(160), kind: z.enum(TEMPLATE_KINDS), body: z.string().min(1).max(400_000) });

/** Campos de formulário multipart chegam como texto. */
function formMeta(b: Record<string, string>) {
  const bool = (v?: string) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1');
  const opt = (v?: string) => (v === undefined ? undefined : v === '' ? null : v);
  return parse(meta.extend({ comment: z.string().max(1000).nullable().optional() }), {
    title: b.title || undefined, folderId: opt(b.folderId), category: opt(b.category), tags: b.tags ? b.tags.split(',').map((t) => t.trim()).filter(Boolean) : undefined,
    contactId: opt(b.contactId), caseId: opt(b.caseId), processId: opt(b.processId), isEvidence: bool(b.isEvidence), restricted: bool(b.restricted), clientVisible: bool(b.clientVisible), comment: opt(b.comment),
  });
}

export function sendFile(res: Response, f: { filename: string; mime: string; data: Buffer }, inline = false) {
  const viewable = inline && (f.mime === 'application/pdf' || f.mime.startsWith('image/'));
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `${viewable ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  // Pré-visualização embutida só no próprio THEMIS; o conteúdo nunca roda script.
  if (viewable) { res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'self'"); res.removeHeader('X-Frame-Options'); }
  res.send(f.data);
}

@Controller()
export class DocumentsController {
  constructor(private s: DocumentsService, private t: TemplatesService, private sh: SharesService) {}

  // ---------- pastas ----------
  @Get('documents/folders') @Perm('documentos', 'view')
  folders(@Auth() a: OrgContext) { return this.s.folders(a); }

  @Post('documents/folders') @Perm('documentos', 'create')
  createFolder(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.createFolder(a, parse(z.object({ name: z.string().trim().min(1).max(120), parentId: uuid.nullable().optional() }), b)); }

  @Patch('documents/folders/:id') @Perm('documentos', 'edit')
  updateFolder(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.updateFolder(a, parse(uuid, id), parse(z.object({ name: z.string().trim().min(1).max(120).optional(), parentId: uuid.nullable().optional() }), b)); }

  @Delete('documents/folders/:id') @Perm('documentos', 'delete')
  deleteFolder(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.deleteFolder(a, parse(uuid, id)); }

  // ---------- modelos ----------
  @Get('document-templates') @Perm('documentos', 'view')
  templates(@Auth() a: OrgContext, @Query() q: unknown) { return this.t.list(a, parse(z.object({ kind: z.enum(TEMPLATE_KINDS).optional(), all: qbool.optional() }), q)); }

  @Get('document-templates/variables') @Perm('documentos', 'view')
  variables() { return this.t.variables(); }

  @Post('document-templates/import-docx') @Perm('documentos', 'create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  importDocx(@UploadedFile() f: Upload) { return this.t.importDocx(f); }

  @Get('document-templates/:id') @Perm('documentos', 'view')
  template(@Auth() a: OrgContext, @Param('id') id: string) { return this.t.detail(a, parse(uuid, id)); }

  @Post('document-templates') @Perm('documentos', 'approve')
  createTemplate(@Auth() a: OrgContext, @Body() b: unknown) { return this.t.create(a, parse(tpl, b)); }

  @Put('document-templates/:id') @Perm('documentos', 'approve')
  updateTemplate(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.t.update(a, parse(uuid, id), parse(tpl, b)); }

  @Post('document-templates/:id/deactivate') @Perm('documentos', 'approve')
  deactivate(@Auth() a: OrgContext, @Param('id') id: string) { return this.t.deactivate(a, parse(uuid, id)); }

  @Post('document-templates/:id/preview') @Perm('documentos', 'view')
  preview(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.t.preview(a, parse(uuid, id), parse(refs, b)); }

  // ---------- compartilhamento ----------
  @Get('shares') @Perm('documentos', 'view')
  shares(@Auth() a: OrgContext, @Query() q: unknown) { return this.sh.list(a, parse(z.object({ documentId: uuid.optional(), contactId: uuid.optional() }), q)); }

  @Get('shares/:id') @Perm('documentos', 'view')
  share(@Auth() a: OrgContext, @Param('id') id: string) { return this.sh.detail(a, parse(uuid, id)); }

  @Post('shares') @Perm('documentos', 'approve')
  createShare(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.sh.create(a, parse(z.object({
      title: z.string().trim().min(2).max(160), documentIds: z.array(uuid).max(50), contactId: uuid.nullable().optional(), recipientEmail: z.string().trim().toLowerCase().email().nullable().optional(),
      expiresInDays: z.number().int().min(1).max(30), allowUpload: z.boolean().default(false), uploadFolderId: uuid.nullable().optional(), caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), sendEmail: z.boolean().optional(),
    }), b));
  }

  @Post('shares/:id/revoke') @Perm('documentos', 'edit')
  revoke(@Auth() a: OrgContext, @Param('id') id: string) { return this.sh.revoke(a, parse(uuid, id)); }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('public/shares/:token')
  publicView(@Param('token') token: string, @Req() req: Request) { return this.sh.publicView(parse(z.string().regex(/^[A-Za-z0-9_-]{30,64}$/), token), { ip: req.ip, ua: req.headers['user-agent'] }); }

  @Public() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Get('public/shares/:token/documents/:docId')
  async publicDownload(@Param('token') token: string, @Param('docId') docId: string, @Req() req: Request, @Res() res: Response) {
    sendFile(res, await this.sh.publicDownload(parse(z.string().regex(/^[A-Za-z0-9_-]{30,64}$/), token), parse(uuid, docId), { ip: req.ip, ua: req.headers['user-agent'] }));
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('public/shares/:token/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  publicUpload(@Param('token') token: string, @UploadedFile() f: Upload, @Body() b: Record<string, string>, @Req() req: Request) {
    return this.sh.publicUpload(parse(z.string().regex(/^[A-Za-z0-9_-]{30,64}$/), token), f, b?.note ? String(b.note) : null, { ip: req.ip, ua: req.headers['user-agent'] });
  }

  // ---------- documentos ----------
  @Get('documents') @Perm('documentos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(pageSchema.extend({
      folderId: uuid.optional(), root: qbool.optional(), caseId: uuid.optional(), processId: uuid.optional(), contactId: uuid.optional(), contractId: uuid.optional(),
      category: z.enum(CATEGORIES).optional(), tag: z.string().max(40).optional(), kind: z.enum(['arquivo', 'minuta']).optional(), status: z.enum(['ativo', 'arquivado']).optional(),
      reviewStatus: z.enum(['rascunho', 'em_revisao', 'revisada']).optional(),
    }), q));
  }

  @Post('documents') @Perm('documentos', 'create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  upload(@Auth() a: OrgContext, @UploadedFile() f: Upload, @Body() b: Record<string, string>) { return this.s.upload(a, formMeta(b ?? {}), f); }

  @Post('documents/drafts') @Perm('documentos', 'create')
  draft(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.draft(a, parse(meta.merge(refs).extend({ templateId: uuid, title: z.string().trim().min(2).max(200) }), b) as any); }

  @Get('documents/:id') @Perm('documentos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Patch('documents/:id') @Perm('documentos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.update(a, parse(uuid, id), parse(meta.extend({ status: z.enum(['ativo', 'arquivado']).optional() }), b)); }

  @Post('documents/:id/versions') @Perm('documentos', 'edit')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  newVersion(@Auth() a: OrgContext, @Param('id') id: string, @UploadedFile() f: Upload, @Body() b: Record<string, string>) {
    return this.s.newVersion(a, parse(uuid, id), b?.comment ? String(b.comment).slice(0, 1000) : null, f);
  }

  @Put('documents/:id/draft') @Perm('documentos', 'edit')
  saveDraft(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.saveDraft(a, parse(uuid, id), parse(z.object({ html: z.string().min(1).max(400_000), comment: z.string().max(1000).nullable().optional(), baseVersion: z.number().int().min(1) }), b));
  }

  @Post('documents/:id/review') @Perm('documentos', 'edit')
  review(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.review(a, parse(uuid, id), parse(z.object({ decision: z.enum(['enviar', 'aprovar', 'devolver']), note: z.string().max(2000).nullable().optional() }), b));
  }

  @Get('documents/:id/export') @Perm('documentos', 'export')
  async export(@Auth() a: OrgContext, @Param('id') id: string, @Query() q: unknown, @Res() res: Response) {
    const p = parse(z.object({ format: z.enum(['pdf', 'docx']), version: z.coerce.number().int().min(1).optional() }), q);
    sendFile(res, await this.s.export(a, parse(uuid, id), p.format, p.version));
  }

  @Get('documents/:id/versions/:v/file') @Perm('documentos', 'view')
  async file(@Auth() a: OrgContext, @Param('id') id: string, @Param('v') v: string, @Query('inline') inline: string, @Res() res: Response) {
    sendFile(res, await this.s.file(a, parse(uuid, id), parse(z.coerce.number().int().min(1), v)), inline === '1');
  }

  @Get('documents/:id/versions/:v/preview') @Perm('documentos', 'view')
  previewVersion(@Auth() a: OrgContext, @Param('id') id: string, @Param('v') v: string) { return this.s.preview(a, parse(uuid, id), parse(z.coerce.number().int().min(1), v)); }

  @Post('documents/:id/versions/:v/restore') @Perm('documentos', 'edit')
  restore(@Auth() a: OrgContext, @Param('id') id: string, @Param('v') v: string, @Body() b: unknown) {
    return this.s.restore(a, parse(uuid, id), parse(z.coerce.number().int().min(1), v), parse(z.object({ comment: z.string().max(1000).nullable().optional() }), b ?? {}).comment);
  }
}
