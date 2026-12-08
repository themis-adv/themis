import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { BillingService } from './billing.service';
import { EXPENSE_CLASSES, FinanceService, METHODS, NATURES } from './finance.service';
import { TimesheetService } from './timesheet.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use AAAA-MM');
const money = z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use o formato 1234.56');
const pct = z.string().regex(/^\d{1,3}(\.\d{1,2})?$/);
const text = (max: number) => z.string().trim().min(2).max(max);
const reason = z.object({ reason: text(500) });
const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional();

const entry = z.object({
  type: z.enum(['receita', 'despesa']), nature: z.enum(NATURES).optional(), expenseClass: opt(z.enum(EXPENSE_CLASSES)), description: text(300),
  contactId: opt(uuid), caseId: opt(uuid), processId: opt(uuid), categoryId: uuid, accountId: opt(uuid), costCenterId: opt(uuid),
  competence: month, dueDate: date, amount: money, installments: z.number().int().min(1).max(120).optional(),
});
const time = z.object({
  startedAt: z.string().datetime({ offset: true }), endedAt: opt(z.string().datetime({ offset: true })), minutes: opt(z.number().int().min(1).max(960)),
  description: text(1000), billable: z.boolean().optional(), rate: opt(money), caseId: opt(uuid), processId: opt(uuid), taskId: opt(uuid), contactId: opt(uuid),
});
const invoice = z.object({
  contactId: uuid, caseId: opt(uuid), dueDate: date, timeEntryIds: z.array(uuid).max(500).optional(), expenseIds: z.array(uuid).max(500).optional(),
  items: z.array(z.object({ description: text(300), quantity: z.string().regex(/^\d{1,6}(\.\d{1,2})?$/), unitPrice: money })).max(100).optional(),
  discount: money.optional(), taxes: z.array(z.object({ name: text(60), rate: pct, withheld: z.boolean() })).max(10).optional(), notes: opt(z.string().max(2000)),
});
const rule = z.object({
  name: text(100), offsets: z.array(z.number().int().min(-30).max(90)).min(1).max(10), subject: text(200), body: z.string().trim().min(10).max(5000),
  minIntervalDays: z.number().int().min(1).max(30), maxPerEntry: z.number().int().min(1).max(10), active: z.boolean(),
});

function send(res: Response, f: { filename: string; mime: string; data: Buffer | string }) {
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(f.data);
}

@Controller('finance')
export class FinanceController {
  constructor(private s: FinanceService, private b: BillingService) {}

  // ---- cadastros ----
  @Get('setup') @Perm('financeiro', 'view')
  setup(@Auth() a: OrgContext) { return this.s.setup(a); }

  @Post('accounts') @Perm('financeiro', 'edit')
  createAccount(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createAccount(a, parse(z.object({ name: text(100), kind: z.enum(['banco', 'caixa', 'provedor']), bank: opt(z.string().max(60)), agency: opt(z.string().max(20)), number: opt(z.string().max(30)), openingBalance: z.string().regex(/^-?\d{1,12}(\.\d{1,2})?$/).optional() }), b));
  }

  @Patch('accounts/:id') @Perm('financeiro', 'edit')
  updateAccount(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.updateAccount(a, parse(uuid, id), parse(z.object({ name: text(100).optional(), bank: opt(z.string().max(60)), agency: opt(z.string().max(20)), number: opt(z.string().max(30)), active: z.boolean().optional() }), b));
  }

  @Post('categories') @Perm('financeiro', 'edit')
  createCategory(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createCategory(a, parse(z.object({ name: text(100), type: z.enum(['receita', 'despesa']), parentKey: opt(z.string().max(80)) }), b));
  }

  @Post('categories/:id/revise') @Perm('financeiro', 'edit')
  reviseCategory(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.reviseCategory(a, parse(uuid, id), parse(z.object({ name: text(100), parentKey: opt(z.string().max(80)) }), b));
  }

  @Post('categories/:id/deactivate') @Perm('financeiro', 'edit')
  deactivateCategory(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.deactivateCategory(a, parse(uuid, id)); }

  @Delete('categories/:id') @Perm('financeiro', 'delete')
  deleteCategory(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.deleteCategory(a, parse(uuid, id)); }

  @Post('centers') @Perm('financeiro', 'edit')
  createCenter(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.createCenter(a, parse(z.object({ name: text(100), teamId: opt(uuid) }), b)); }

  @Patch('centers/:id') @Perm('financeiro', 'edit')
  updateCenter(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.updateCenter(a, parse(uuid, id), parse(z.object({ name: text(100).optional(), teamId: opt(uuid), active: z.boolean().optional() }), b));
  }

  // ---- lançamentos e movimentos ----
  @Get('entries') @Perm('financeiro', 'view')
  entries(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.entries(a, parse(pageSchema.extend({
      type: z.enum(['receita', 'despesa']).optional(), status: z.string().max(20).optional(), overdue: qbool.optional(), contactId: uuid.optional(), caseId: uuid.optional(), processId: uuid.optional(),
      contractId: uuid.optional(), categoryKey: z.string().max(80).optional(), nature: z.enum(NATURES).optional(), accountId: uuid.optional(), costCenterId: uuid.optional(),
      from: date.optional(), to: date.optional(), competence: month.optional(), reimbursable: qbool.optional(),
    }), q));
  }

  @Post('entries') @Perm('financeiro', 'create')
  createEntry(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.createEntry(a, parse(entry, b)); }

  @Get('entries/:id') @Perm('financeiro', 'view')
  entryDetail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.entryDetail(a, parse(uuid, id)); }

  @Patch('entries/:id') @Perm('financeiro', 'edit')
  updateEntry(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.updateEntry(a, parse(uuid, id), parse(entry.partial().omit({ installments: true }), b)); }

  @Post('entries/:id/cancel') @Perm('financeiro', 'edit')
  cancelEntry(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.cancelEntry(a, parse(uuid, id), parse(reason, b).reason); }

  @Post('entries/:id/settle') @Perm('financeiro', 'approve')
  settle(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.settle(a, parse(uuid, id), parse(z.object({ amount: money, occurredAt: date, accountId: opt(uuid), method: z.enum(METHODS), note: opt(z.string().max(500)) }), b));
  }

  @Post('entries/reimburse') @Perm('financeiro', 'create')
  reimburse(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.reimburse(a, parse(z.object({ entryIds: z.array(uuid).min(1).max(200), dueDate: date }), b)); }

  @Get('movements') @Perm('financeiro', 'view')
  movements(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.movements(a, parse(z.object({ accountId: uuid.optional(), from: date.optional(), to: date.optional(), reconciled: qbool.optional(), kind: z.enum(['pagamento', 'estorno', 'credito']).optional() }), q));
  }

  @Post('movements/:id/reverse') @Perm('financeiro', 'approve')
  reverse(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.reverse(a, parse(uuid, id), parse(z.object({ reason: text(500), occurredAt: date.optional() }), b)); }

  // ---- honorários ----
  @Get('fees') @Perm('financeiro', 'view')
  fees(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.fees(a, parse(z.object({ contactId: uuid.optional(), caseId: uuid.optional(), successStatus: z.string().max(20).optional() }), q)); }

  @Post('fees') @Perm('financeiro', 'create')
  createFee(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createFee(a, parse(z.object({
      contactId: uuid, caseId: opt(uuid), processId: opt(uuid), modality: z.enum(['fixo', 'parcelado', 'exito', 'hora', 'misto']), description: text(300),
      totalAmount: opt(money), installments: opt(z.number().int().min(1).max(120)), firstDueDate: opt(date), successPercent: opt(pct), successTrigger: opt(z.string().trim().max(500)),
      hourlyRate: opt(money), financialResponsible: opt(z.string().max(160)), generate: z.boolean().optional(),
    }), b));
  }

  @Post('fees/:id/success') @Perm('financeiro', 'approve')
  confirmSuccess(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.confirmSuccess(a, parse(uuid, id), parse(z.object({ baseAmount: money, evidence: text(2000), dueDate: date, documentId: opt(uuid) }), b));
  }

  // ---- faturas ----
  @Get('invoices') @Perm('financeiro', 'view')
  invoices(@Auth() a: OrgContext, @Query() q: unknown) { return this.b.invoices(a, parse(z.object({ contactId: uuid.optional(), status: z.string().max(20).optional() }), q)); }

  @Post('invoices') @Perm('financeiro', 'create')
  createInvoice(@Auth() a: OrgContext, @Body() b: unknown) { return this.b.createInvoice(a, parse(invoice, b)); }

  @Get('invoices/:id') @Perm('financeiro', 'view')
  invoice(@Auth() a: OrgContext, @Param('id') id: string) { return this.b.invoice(a, parse(uuid, id)); }

  @Post('invoices/:id/issue') @Perm('financeiro', 'approve')
  issueInvoice(@Auth() a: OrgContext, @Param('id') id: string) { return this.b.issueInvoice(a, parse(uuid, id)); }

  @Post('invoices/:id/cancel') @Perm('financeiro', 'approve')
  cancelInvoice(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.b.cancelInvoice(a, parse(uuid, id), parse(reason, b).reason); }

  @Get('invoices/:id/pdf') @Perm('financeiro', 'view')
  async invoicePdf(@Auth() a: OrgContext, @Param('id') id: string, @Res() res: Response) { send(res, await this.b.invoicePdf(a, parse(uuid, id))); }

  // ---- cobranças (Asaas) ----
  @Post('entries/:id/charge') @Perm('financeiro', 'approve')
  createCharge(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.b.createCharge(a, parse(uuid, id), parse(z.object({ method: z.enum(['boleto', 'pix', 'cartao', 'indefinido']), dueDate: opt(date) }), b));
  }

  @Post('charges/:id/refresh') @Perm('financeiro', 'view')
  refreshCharge(@Auth() a: OrgContext, @Param('id') id: string) { return this.b.refreshCharge(a, parse(uuid, id)); }

  @Post('charges/:id/cancel') @Perm('financeiro', 'approve')
  cancelCharge(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.b.cancelCharge(a, parse(uuid, id), parse(reason, b).reason); }

  @Post('charges/:id/refund') @Perm('financeiro', 'approve')
  refundCharge(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.b.refundCharge(a, parse(uuid, id), parse(reason, b).reason); }

  // ---- régua de cobrança ----
  @Get('dunning-rules') @Perm('financeiro', 'view')
  rules(@Auth() a: OrgContext) { return this.b.rules(a); }

  @Post('dunning-rules') @Perm('financeiro', 'edit')
  createRule(@Auth() a: OrgContext, @Body() b: unknown) { return this.b.saveRule(a, null, parse(rule, b)); }

  @Put('dunning-rules/:id') @Perm('financeiro', 'edit')
  updateRule(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.b.saveRule(a, parse(uuid, id), parse(rule, b)); }

  // ---- extratos e conciliação ----
  @Post('accounts/:id/statements') @Perm('financeiro', 'edit') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  importStatement(@Auth() a: OrgContext, @Param('id') id: string, @UploadedFile() f: Express.Multer.File | undefined) { return this.s.importStatement(a, parse(uuid, id), f); }

  @Get('accounts/:id/statement') @Perm('financeiro', 'view')
  statement(@Auth() a: OrgContext, @Param('id') id: string, @Query() q: unknown) { return this.s.statement(a, parse(uuid, id), parse(z.object({ status: z.enum(['pendente', 'conciliado', 'ignorado']).optional() }), q)); }

  @Post('statement-lines/:id/reconcile') @Perm('financeiro', 'approve')
  reconcile(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.reconcile(a, parse(uuid, id), parse(z.object({ movementId: opt(uuid), entryId: opt(uuid), note: opt(z.string().max(500)) }), b));
  }

  @Post('statement-lines/:id/ignore') @Perm('financeiro', 'approve')
  ignore(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.ignoreLine(a, parse(uuid, id), parse(z.object({ note: text(500) }), b).note); }

  @Post('statement-lines/:id/undo') @Perm('financeiro', 'approve')
  undo(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.undoReconcile(a, parse(uuid, id), parse(reason, b).reason); }

  // ---- visão geral e exportação ----
  @Get('summary') @Perm('financeiro', 'view')
  summary(@Auth() a: OrgContext, @Query('month') m: string | undefined) { return this.s.summary(a, parse(month, m ?? new Date().toISOString().slice(0, 7))); }

  @Get('export.csv') @Perm('financeiro', 'export')
  async exportCsv(@Auth() a: OrgContext, @Query() q: unknown, @Res() res: Response) {
    const p = parse(z.object({ from: date, to: date }), q);
    send(res, { filename: `financeiro-${p.from}-a-${p.to}.csv`, mime: 'text/csv; charset=utf-8', data: await this.s.exportCsv(a, p) });
  }
}

@Controller('timesheet')
export class TimesheetController {
  constructor(private s: TimesheetService) {}

  @Get() @Perm('timesheet', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(z.object({ userId: uuid.optional(), status: z.string().max(20).optional(), from: date.optional(), to: date.optional(), caseId: uuid.optional(), contactId: uuid.optional(), billable: qbool.optional(), invoiceable: qbool.optional() }), q));
  }

  @Post() @Perm('timesheet', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.create(a, parse(time, b)); }

  @Post('start') @Perm('timesheet', 'create')
  start(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.start(a, parse(time.omit({ startedAt: true, endedAt: true, minutes: true }), b)); }

  @Post('stop') @Perm('timesheet', 'create')
  stop(@Auth() a: OrgContext) { return this.s.stop(a); }

  @Patch(':id') @Perm('timesheet', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.update(a, parse(uuid, id), parse(time.partial(), b)); }

  @Delete(':id') @Perm('timesheet', 'edit')
  remove(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.remove(a, parse(uuid, id)); }

  @Post('submit') @Perm('timesheet', 'edit')
  submit(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.submit(a, parse(z.object({ ids: z.array(uuid).min(1).max(200) }), b).ids); }

  @Post('review') @Perm('timesheet', 'approve')
  review(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.review(a, parse(z.object({ ids: z.array(uuid).min(1).max(200), decision: z.enum(['aprovar', 'rejeitar']), note: opt(z.string().max(500)) }), b));
  }
}
