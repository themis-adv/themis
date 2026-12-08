import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { emailSchema, parse, uuid } from '../common/validation';
import { sendFile } from '../documents/documents.controller';
import { DSR_KINDS, LgpdService, RECORD_KINDS } from './lgpd.service';

const record = z.object({ kind: z.enum(RECORD_KINDS), title: z.string().trim().min(2).max(200), data: z.record(z.string().max(60), z.string().max(2000)), active: z.boolean().optional() });

@Controller('lgpd')
export class LgpdController {
  constructor(private s: LgpdService) {}

  @Get('panel') @Perm('lgpd', 'view')
  panel(@Auth() a: OrgContext) { return this.s.panel(a); }

  @Post('records') @Perm('lgpd', 'edit')
  createRecord(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.saveRecord(a, null, parse(record, b)); }

  @Put('records/:id') @Perm('lgpd', 'edit')
  updateRecord(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.saveRecord(a, parse(uuid, id), parse(record, b)); }

  @Get('requests') @Perm('lgpd', 'view')
  requests(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.requests(a, parse(z.object({ status: z.enum(['recebida', 'em_analise', 'concluida', 'recusada']).optional() }), q)); }

  @Post('requests') @Perm('lgpd', 'create')
  createRequest(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createRequest(a, parse(z.object({ contactId: uuid.nullable().optional(), requesterName: z.string().trim().min(2).max(200), requesterEmail: emailSchema.nullable().optional(), kind: z.enum(DSR_KINDS), description: z.string().max(5000).nullable().optional() }), b));
  }

  @Post('requests/:id/assess') @HttpCode(200) @Perm('lgpd', 'edit')
  assess(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.assess(a, parse(uuid, id), parse(z.object({ assessment: z.string().trim().min(10).max(5000), retention: z.array(z.string().max(500)).max(20).default([]) }), b));
  }

  @Post('requests/:id/execute') @HttpCode(200) @Perm('lgpd', 'approve')
  execute(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.execute(a, parse(uuid, id), parse(z.object({ action: z.enum(['anonimizar', 'oposicao', 'exportar']), partial: z.boolean().optional() }), b));
  }

  @Post('requests/:id/respond') @HttpCode(200) @Perm('lgpd', 'approve')
  respond(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.respond(a, parse(uuid, id), parse(z.object({ status: z.enum(['concluida', 'recusada']), response: z.string().trim().min(10).max(10_000), notify: z.boolean().default(true) }), b));
  }

  @Get('exports') @Perm('lgpd', 'export')
  exports(@Auth() a: OrgContext) { return this.s.exports(a); }

  @Post('portability') @Perm('lgpd', 'export')
  portability(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.startPortability(a, parse(z.object({ includeFiles: z.boolean().default(true) }), b)); }

  @Get('exports/:id/download') @Perm('lgpd', 'export')
  async download(@Auth() a: OrgContext, @Param('id') id: string, @Res() res: Response) { sendFile(res, await this.s.download(a, parse(uuid, id))); }
}
