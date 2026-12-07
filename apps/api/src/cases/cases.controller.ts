import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, uuid } from '../common/validation';
import { CASE_STATUSES, CasesService } from './cases.service';

export const caseSchema = z.object({
  title: z.string().trim().min(3).max(200),
  clientId: uuid,
  area: z.string().trim().max(80).optional(),
  objective: z.string().max(5000).optional(),
  description: z.string().max(20000).optional(),
  responsibleId: uuid,
  visibility: z.enum(['PUBLIC', 'PRIVATE', 'TEAM']).optional(),
  teamId: uuid.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

@Controller('cases')
export class CasesController {
  constructor(private s: CasesService) {}

  @Get() @Perm('casos', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(pageSchema.extend({ status: z.enum(CASE_STATUSES).optional(), area: z.string().max(80).optional(), responsibleId: uuid.optional(), teamId: uuid.optional(), tag: z.string().max(40).optional(), clientId: uuid.optional() }), q));
  }

  @Get('kanban') @Perm('casos', 'view')
  kanban(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.kanban(a, parse(z.object({ area: z.string().max(80).optional(), teamId: uuid.optional(), tag: z.string().max(40).optional() }), q));
  }

  @Get(':id') @Perm('casos', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post() @Perm('casos', 'create')
  create(@Auth() a: OrgContext, @Body() body: unknown) { return this.s.create(a, parse(caseSchema, body)); }

  @Patch(':id') @Perm('casos', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.s.update(a, parse(uuid, id), parse(caseSchema.partial(), body)); }

  @Post(':id/status') @HttpCode(200) @Perm('casos', 'edit')
  status(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ status: z.enum(CASE_STATUSES), reason: z.string().max(1000).optional(), summary: z.string().max(20000).optional() }), body);
    return this.s.changeStatus(a, parse(uuid, id), b.status, b.reason, b.summary);
  }

  @Post(':id/parties') @Perm('casos', 'edit')
  addParty(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ contactId: uuid, role: z.enum(['cliente', 'parte_contraria', 'testemunha', 'perito', 'representante', 'correspondente', 'terceiro']) }), body);
    return this.s.addParty(a, parse(uuid, id), b.contactId, b.role);
  }

  @Delete(':id/parties/:partyId') @Perm('casos', 'edit')
  async removeParty(@Auth() a: OrgContext, @Param('id') id: string, @Param('partyId') pid: string) { await this.s.removeParty(a, parse(uuid, id), parse(uuid, pid)); return { ok: true }; }

  @Put(':id/access') @Perm('casos', 'edit')
  async access(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    await this.s.setGrants(a, parse(uuid, id), parse(z.object({ userIds: z.array(uuid).max(200) }), body).userIds);
    return { ok: true };
  }
}
