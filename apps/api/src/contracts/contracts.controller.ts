import { Body, Controller, Get, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { maxBytes, Upload } from '../attachments/storage';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, uuid } from '../common/validation';
import { CONTRACT_KINDS, ContractsService, LEVELS } from './contracts.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use o formato 1234.56');
const fees = z.object({
  modality: z.enum(['fixo', 'parcelado', 'exito', 'hora', 'misto']), total: money.nullable().optional(), installments: z.number().int().min(1).max(120).nullable().optional(),
  firstDueDate: date.nullable().optional(), successPercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional(), successTrigger: z.string().trim().max(500).nullable().optional(), hourlyRate: money.nullable().optional(),
});
const signer = z.object({ name: z.string().trim().min(2).max(160), email: z.string().trim().toLowerCase().email().nullable().optional(), phone: z.string().max(30).nullable().optional(), cpf: z.string().regex(/^\d{11}$/).nullable().optional(), role: z.string().max(60).nullable().optional() });
const base = z.object({
  kind: z.enum(CONTRACT_KINDS), title: z.string().trim().min(2).max(200), contactId: uuid, caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), responsibleId: uuid,
  scope: z.string().max(10_000).nullable().optional(), signatureLevel: z.enum(LEVELS).optional(), signers: z.array(signer).max(20).optional(), fees: fees.nullable().optional(),
  effectiveFrom: date.nullable().optional(), effectiveTo: date.nullable().optional(),
});

@Controller('contracts')
export class ContractsController {
  constructor(private s: ContractsService) {}

  @Get() @Perm('contratos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(pageSchema.extend({ status: z.string().max(20).optional(), contactId: uuid.optional(), caseId: uuid.optional(), processId: uuid.optional(), kind: z.enum(CONTRACT_KINDS).optional() }), q));
  }

  @Post() @Perm('contratos', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.create(a, parse(base.extend({ templateId: uuid.nullable().optional(), html: z.string().max(400_000).nullable().optional(), values: z.record(z.string(), z.string().max(5000)).optional(), parentId: uuid.nullable().optional(), relation: z.enum(['aditivo', 'distrato']).optional() }), b));
  }

  @Get(':id') @Perm('contratos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Patch(':id') @Perm('contratos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.update(a, parse(uuid, id), parse(base.partial(), b)); }

  @Put(':id/text') @Perm('contratos', 'edit')
  text(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.saveVersion(a, parse(uuid, id), parse(z.object({ html: z.string().min(1).max(400_000), baseVersion: z.number().int().min(1), note: z.string().max(1000).nullable().optional() }), b));
  }

  @Get(':id/versions/:v') @Perm('contratos', 'view')
  version(@Auth() a: OrgContext, @Param('id') id: string, @Param('v') v: string) { return this.s.version(a, parse(uuid, id), parse(z.coerce.number().int().min(1), v)); }

  @Get(':id/pdf') @Perm('contratos', 'view')
  async pdf(@Auth() a: OrgContext, @Param('id') id: string, @Query('version') v: string | undefined, @Res() res: Response) {
    const f = await this.s.pdf(a, parse(uuid, id), v ? parse(z.coerce.number().int().min(1), v) : undefined);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(f.data);
  }

  @Post(':id/transition') @Perm('contratos', 'edit')
  transition(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.transition(a, parse(uuid, id), parse(z.object({ to: z.enum(['em_revisao', 'rascunho', 'aprovado', 'arquivado', 'cancelado']), note: z.string().max(2000).nullable().optional() }), b));
  }

  @Post(':id/send') @Perm('contratos', 'approve')
  send(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.send(a, parse(uuid, id), parse(z.object({ expiresInDays: z.number().int().min(1).max(90).default(15), message: z.string().max(500).nullable().optional() }), b));
  }

  @Post(':id/manual-signature') @Perm('contratos', 'approve')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  manual(@Auth() a: OrgContext, @Param('id') id: string, @UploadedFile() f: Upload, @Body() b: unknown) {
    return this.s.registerManual(a, parse(uuid, id), f, parse(z.object({ level: z.enum(LEVELS), signedAt: date, note: z.string().max(1000).nullable().optional() }), b));
  }

  @Post(':id/installments') @Perm('contratos', 'view')
  installments(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.installments(a, parse(uuid, id), parse(z.object({ confirm: z.boolean(), accountId: uuid.nullable().optional(), costCenterId: uuid.nullable().optional() }), b));
  }

  @Post('signatures/:reqId/sync') @Perm('contratos', 'view')
  sync(@Auth() a: OrgContext, @Param('reqId') id: string) { return this.s.sync(a, parse(uuid, id)); }

  @Post('signatures/:reqId/cancel') @Perm('contratos', 'approve')
  cancel(@Auth() a: OrgContext, @Param('reqId') id: string, @Body() b: unknown) { return this.s.cancelSignature(a, parse(uuid, id), parse(z.object({ reason: z.string().trim().min(3).max(500) }), b).reason); }

  @Post('signatures/:reqId/remind') @Perm('contratos', 'edit')
  remind(@Auth() a: OrgContext, @Param('reqId') id: string) { return this.s.remind(a, parse(uuid, id)); }
}
