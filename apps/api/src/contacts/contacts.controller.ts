import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, uuid } from '../common/validation';
import { ContactsService } from './contacts.service';

export const contactSchema = z.object({
  kind: z.enum(['PF', 'PJ']),
  name: z.string().trim().min(2, 'Nome obrigatório').max(200),
  document: z.string().max(20).nullable().optional(),
  email: z.string().trim().email('E-mail inválido').max(254).nullable().optional().or(z.literal('').transform(() => null)),
  phone: z.string().trim().max(30).nullable().optional(),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida').nullable().optional().or(z.literal('').transform(() => null)),
  address: z.record(z.string(), z.string().max(200)).optional(),
  representative: z.string().trim().max(200).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
  isClient: z.boolean().optional(),
  birthdayReminder: z.boolean().optional(),
  billingOptOut: z.boolean().optional(),
  consentNotes: z.string().max(1000).nullable().optional(),
  messagingOptOut: z.boolean().optional(),
});

const FIELDS = ['kind', 'name', 'document', 'email', 'phone', 'birthDate', 'isClient', 'notes'] as const;
const mappingSchema = z.object(Object.fromEntries(FIELDS.map((f) => [f, z.string().max(100).optional()]))).refine((m) => !!m.name, 'Mapeie a coluna de nome');
const upload = FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } });

@Controller('contacts')
export class ContactsController {
  constructor(private s: ContactsService) {}

  @Get() @Perm('contatos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    const f = parse(pageSchema.extend({ kind: z.enum(['PF', 'PJ']).optional(), isClient: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')) }), q);
    return this.s.list(a, f);
  }

  @Get('duplicates') @Perm('contatos', 'edit')
  duplicates(@Auth() a: OrgContext) { return this.s.duplicates(a); }

  @Get('export.csv') @Perm('contatos', 'export')
  async export(@Auth() a: OrgContext, @Res() res: Response) {
    const csv = await this.s.exportCsv(a);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="contatos-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }

  @Get(':id') @Perm('contatos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post() @Perm('contatos', 'create')
  create(@Auth() a: OrgContext, @Body() body: unknown) { return this.s.create(a, parse(contactSchema, body)); }

  @Patch(':id') @Perm('contatos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.s.update(a, parse(uuid, id), parse(contactSchema.partial(), body)); }

  @Delete(':id') @Perm('contatos', 'delete')
  async remove(@Auth() a: OrgContext, @Param('id') id: string) { await this.s.remove(a, parse(uuid, id)); return { ok: true }; }

  @Post('merge') @HttpCode(200) @Perm('contatos', 'edit')
  merge(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({ targetId: uuid, sourceId: uuid, fields: contactSchema.partial().default({}) }), body);
    return this.s.merge(a, b.targetId, b.sourceId, b.fields);
  }

  @Post(':id/undo-merge') @HttpCode(200) @Perm('contatos', 'edit')
  undoMerge(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.undoMerge(a, parse(uuid, id)); }

  @Post('import/headers') @HttpCode(200) @Perm('contatos', 'create') @UseInterceptors(upload)
  async headers(@UploadedFile() file?: Express.Multer.File) {
    const f = await this.file(file);
    return { headers: f.headers, rows: f.rows.length, sample: f.rows.slice(0, 5), fields: FIELDS };
  }

  @Post('import/preview') @HttpCode(200) @Perm('contatos', 'create') @UseInterceptors(upload)
  async preview(@Auth() a: OrgContext, @UploadedFile() file: Express.Multer.File | undefined, @Body('mapping') mapping: string) {
    const { _all, ...r } = await this.s.previewImport(a, await this.file(file), this.mapping(mapping));
    return r;
  }

  @Post('import/commit') @HttpCode(200) @Perm('contatos', 'create') @UseInterceptors(upload)
  async commit(@Auth() a: OrgContext, @UploadedFile() file: Express.Multer.File | undefined, @Body('mapping') mapping: string) {
    return this.s.commitImport(a, await this.file(file), this.mapping(mapping));
  }

  private async file(file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Envie um arquivo CSV ou XLSX');
    if (!/\.(csv|xlsx)$/i.test(file.originalname)) throw new BadRequestException('Formato aceito: CSV ou XLSX');
    return this.s.parseFile(file.buffer, file.originalname);
  }

  private mapping(raw: string) {
    let m: unknown;
    try { m = JSON.parse(raw ?? '{}'); } catch { throw new BadRequestException('Mapeamento inválido'); }
    return parse(mappingSchema, m) as Record<string, string>;
  }
}
