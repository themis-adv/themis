import { Controller, Get, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, OrgContext } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { AttachmentsService, ENTITY_TYPES } from './attachments.service';
import { maxBytes, Upload } from './storage';

/** Permissão verificada no serviço conforme o tipo do registro (tarefa, prazo, publicação, evento). */
@Controller('attachments')
export class AttachmentsController {
  constructor(private s: AttachmentsService) {}

  @Get('file/:attId')
  async download(@Auth() a: OrgContext, @Param('attId') attId: string, @Res() res: Response) {
    const { row, data } = await this.s.download(a, parse(uuid, attId));
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(data);
  }

  @Get(':type/:id')
  list(@Auth() a: OrgContext, @Param('type') t: string, @Param('id') id: string) {
    return this.s.list(a, parse(z.enum(ENTITY_TYPES), t), parse(uuid, id));
  }

  @Post(':type/:id')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: maxBytes(), files: 1 } }))
  upload(@Auth() a: OrgContext, @Param('type') t: string, @Param('id') id: string, @UploadedFile() f: Upload) {
    return this.s.upload(a, parse(z.enum(ENTITY_TYPES), t), parse(uuid, id), f);
  }

}
