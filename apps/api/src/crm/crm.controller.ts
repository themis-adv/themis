import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { CrmService, SOURCES, STAGES } from './crm.service';

const opt = (s: z.ZodTypeAny) => s.nullable().optional();
const leadSchema = z.object({
  name: z.string().trim().min(2).max(200),
  email: opt(z.string().trim().toLowerCase().email().max(254)),
  phone: opt(z.string().trim().max(30)),
  contactId: opt(uuid),
  source: z.enum(SOURCES),
  sourceDetail: opt(z.string().trim().max(200)),
  area: opt(z.string().trim().max(80)),
  story: opt(z.string().max(10000)),
  ownerId: opt(uuid),
  nextAction: opt(z.string().trim().max(300)),
  nextActionAt: opt(z.coerce.date()),
});
const attendanceSchema = z.object({
  contactId: opt(uuid),
  leadId: opt(uuid),
  professionalId: uuid,
  scheduledAt: z.coerce.date(),
  modality: z.enum(['presencial', 'video', 'telefone']),
  paid: z.boolean().default(false),
  amountCents: opt(z.number().int().min(0).max(1e10)),
  summary: opt(z.string().max(20000)),
  guidance: opt(z.string().max(20000)),
  nextSteps: opt(z.string().max(5000)),
  confidentialNotes: opt(z.string().max(20000)),
  status: z.enum(['agendado', 'realizado', 'cancelado']).optional(),
});

@Controller('crm')
export class CrmController {
  constructor(private s: CrmService) {}

  @Get('leads') @Perm('crm', 'view')
  leads(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.listLeads(a, parse(z.object({ q: z.string().max(200).optional(), stage: z.enum(STAGES).optional(), ownerId: uuid.optional(), source: z.enum(SOURCES).optional() }), q));
  }

  @Get('leads/:id') @Perm('crm', 'view')
  lead(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.getLead(a, parse(uuid, id)); }

  @Post('leads') @Perm('crm', 'create')
  createLead(@Auth() a: OrgContext, @Body() body: unknown) { return this.s.createLead(a, parse(leadSchema, body) as any); }

  @Patch('leads/:id') @Perm('crm', 'edit')
  updateLead(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.s.updateLead(a, parse(uuid, id), parse(leadSchema.partial(), body) as any); }

  @Post('leads/:id/move') @HttpCode(200) @Perm('crm', 'edit')
  move(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ stage: z.enum(STAGES), reason: z.string().max(500).optional() }), body);
    return this.s.moveLead(a, parse(uuid, id), b.stage, b.reason);
  }

  @Post('leads/:id/convert') @Perm('casos', 'create')
  convert(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ contactId: uuid.optional(), title: z.string().trim().min(3).max(200), area: z.string().max(80).optional(), responsibleId: uuid, description: z.string().max(20000).optional() }), body);
    return this.s.convertLead(a, parse(uuid, id), b);
  }

  @Get('attendances') @Perm('crm', 'view')
  attendances(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.listAttendances(a, parse(z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), professionalId: uuid.optional(), contactId: uuid.optional() }), q));
  }

  @Post('attendances') @Perm('crm', 'create')
  createAttendance(@Auth() a: OrgContext, @Body() body: unknown) { return this.s.createAttendance(a, parse(attendanceSchema, body) as any); }

  @Patch('attendances/:id') @Perm('crm', 'edit')
  updateAttendance(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) { return this.s.updateAttendance(a, parse(uuid, id), parse(attendanceSchema.partial(), body) as any); }

  @Post('proposals') @Perm('crm', 'create')
  createProposal(@Auth() a: OrgContext, @Body() body: unknown) {
    const b = parse(z.object({
      leadId: uuid.optional(), contactId: uuid.optional(), scope: z.string().trim().min(10, 'Descreva o escopo').max(20000), exclusions: z.string().max(10000).optional(),
      amountCents: z.number().int().min(0).max(1e11), installments: z.number().int().min(1).max(120), validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }), body);
    return this.s.createProposal(a, b);
  }

  @Post('proposals/:id/status') @HttpCode(200) @Perm('crm', 'approve')
  proposalStatus(@Auth() a: OrgContext, @Param('id') id: string, @Body() body: unknown) {
    return this.s.setProposalStatus(a, parse(uuid, id), parse(z.object({ status: z.enum(['enviada', 'aceita', 'recusada']) }), body).status);
  }

  @Get('report') @Perm('crm', 'view')
  report(@Auth() a: OrgContext, @Query() q: unknown) {
    const f = parse(z.object({ from: z.coerce.date().default(() => new Date(Date.now() - 90 * 86_400_000)), to: z.coerce.date().default(() => new Date()) }), q);
    return this.s.funnelReport(a, f.from, f.to);
  }
}
