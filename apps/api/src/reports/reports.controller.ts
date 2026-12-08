import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { parse, uuid } from '../common/validation';
import { sendFile } from '../documents/documents.controller';
import { ReportKey, REPORTS, ReportsService } from './reports.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const filters = z.object({ responsibleId: uuid.optional(), status: z.string().max(40).optional(), area: z.string().max(80).optional(), court: z.string().max(20).optional(), basis: z.enum(['criados', 'encerrados', 'ativos']).optional() });
const params = filters.extend({ from: date, to: date });
const key = z.enum(Object.keys(REPORTS) as [ReportKey, ...ReportKey[]]);
const fmt = z.enum(['csv', 'xlsx', 'pdf']);

@Controller('reports')
export class ReportsController {
  constructor(private s: ReportsService) {}

  @Get() @Perm('relatorios', 'view')
  list() { return Object.entries(REPORTS).map(([k, v]) => ({ key: k, title: v.title, module: v.module })); }

  @Get('exports') @Perm('relatorios', 'view')
  exports(@Auth() a: OrgContext) { return this.s.exports(a); }

  @Get('exports/:id/download') @Perm('relatorios', 'view')
  async download(@Auth() a: OrgContext, @Param('id') id: string, @Res() res: Response) { sendFile(res, await this.s.download(a, parse(uuid, id))); }

  @Get('schedules') @Perm('relatorios', 'view')
  schedules(@Auth() a: OrgContext) { return this.s.schedules(a); }

  @Post('schedules') @Perm('relatorios', 'export')
  createSchedule(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.saveSchedule(a, null, parse(schedule, b)); }

  @Put('schedules/:id') @Perm('relatorios', 'export')
  updateSchedule(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.saveSchedule(a, parse(uuid, id), parse(schedule, b)); }

  @Delete('schedules/:id') @Perm('relatorios', 'export')
  removeSchedule(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.removeSchedule(a, parse(uuid, id)); }

  @Get(':key') @Perm('relatorios', 'view')
  run(@Auth() a: OrgContext, @Param('key') k: string, @Query() q: unknown) { return this.s.run(a, parse(key, k), parse(params, q)); }

  @Post(':key/export') @Perm('relatorios', 'export') @Throttle({ default: { limit: 10, ttl: 60_000 } })
  export(@Auth() a: OrgContext, @Param('key') k: string, @Body() b: unknown) {
    const x = parse(params.extend({ format: fmt }), b);
    const { format, ...p } = x;
    return this.s.export(a, parse(key, k), p, format);
  }
}

const schedule = z.object({ name: z.string().trim().min(3).max(120), report: key, format: fmt, frequency: z.enum(['semanal', 'mensal']), recipientIds: z.array(uuid).min(1).max(20), params: filters, active: z.boolean().optional() });
