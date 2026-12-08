import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, OrgContext, Perm } from '../common/auth-context';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { PRIORITIES, TASK_STATUS, TasksService } from './tasks.service';
import { WorkflowsService } from './workflows.service';

const dt = z.string().datetime({ offset: true });
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD');
const item = z.object({ text: z.string().trim().min(1).max(300), critical: z.boolean().optional(), assigneeId: uuid.nullable().optional() });
export const task = z.object({
  title: z.string().trim().min(2).max(200), description: z.string().max(10_000).nullable().optional(),
  caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), publicationId: uuid.nullable().optional(), deadlineId: uuid.nullable().optional(), eventId: uuid.nullable().optional(),
  assigneeId: uuid, participantIds: z.array(uuid).max(30).optional(), priority: z.enum(PRIORITIES).optional(), startAt: dt.nullable().optional(), dueAt: dt.nullable().optional(),
  requiresApproval: z.boolean().optional(), approverId: uuid.nullable().optional(), effortMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  dependsOn: z.array(uuid).max(30).optional(), checklist: z.array(item).max(100).optional(),
});
const step = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,40}$/), title: z.string().trim().min(2).max(200), description: z.string().max(2000).nullable().optional(), role: z.string().trim().min(2).max(40),
  offsetDays: z.number().int().min(0).max(365), dependsOn: z.array(z.string()).max(20).default([]), requiresApproval: z.boolean().optional(), approverRole: z.string().trim().max(40).nullable().optional(),
});

@Controller()
export class TasksController {
  constructor(private s: TasksService, private wf: WorkflowsService) {}

  @Get('tasks') @Perm('tarefas', 'view')
  list(@Auth() a: OrgContext, @Query() q: unknown) {
    return this.s.list(a, parse(pageSchema.extend({
      pageSize: z.coerce.number().int().min(1).max(500).default(50),
      status: z.enum(TASK_STATUS).optional(), open: qbool.optional(), assigneeId: uuid.optional(), mine: qbool.optional(), participant: qbool.optional(), processId: uuid.optional(), caseId: uuid.optional(),
      publicationId: uuid.optional(), deadlineId: uuid.optional(), eventId: uuid.optional(), priority: z.enum(PRIORITIES).optional(), overdue: qbool.optional(), from: date.optional(), to: date.optional(), workflowRunId: uuid.optional(),
    }), q));
  }

  @Get('tasks/workload') @Perm('tarefas', 'view')
  workload(@Auth() a: OrgContext, @Query() q: unknown) { return this.s.workload(a, parse(z.object({ teamId: uuid.optional() }), q)); }

  @Get('tasks/recurrences') @Perm('tarefas', 'view')
  recurrences(@Auth() a: OrgContext) { return this.s.listRecurrences(a); }

  @Post('tasks/recurrences') @Perm('tarefas', 'create')
  createRecurrence(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.s.createRecurrence(a, parse(z.object({
      title: z.string().trim().min(2).max(200), description: z.string().max(5000).nullable().optional(), assigneeId: uuid, priority: z.enum(PRIORITIES).optional(),
      caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), freq: z.enum(['diaria', 'semanal', 'mensal']), interval: z.number().int().min(1).max(12).optional(),
      weekday: z.number().int().min(0).max(6).nullable().optional(), monthDay: z.number().int().min(1).max(31).nullable().optional(), startDate: date, endDate: date.nullable().optional(),
      maxCount: z.number().int().min(1).max(1000).nullable().optional(), businessDaysOnly: z.boolean().optional(), dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), timezone: z.string().max(60).optional(),
    }), b));
  }

  @Post('tasks/recurrences/:id/active') @HttpCode(200) @Perm('tarefas', 'edit')
  recurrenceActive(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.setRecurrenceActive(a, parse(uuid, id), parse(z.object({ active: z.boolean() }), b).active); }

  // workflows (11.07)
  @Get('workflows') @Perm('tarefas', 'view')
  workflows(@Auth() a: OrgContext) { return this.wf.list(a); }

  @Get('workflows/runs') @Perm('tarefas', 'view')
  runs(@Auth() a: OrgContext, @Query() q: unknown) { return this.wf.runs(a, parse(z.object({ caseId: uuid.optional(), processId: uuid.optional() }), q)); }

  @Get('workflows/:id') @Perm('tarefas', 'view')
  workflow(@Auth() a: OrgContext, @Param('id') id: string) { return this.wf.get(a, parse(uuid, id)); }

  @Post('workflows') @Perm('tarefas', 'approve')
  saveWorkflow(@Auth() a: OrgContext, @Body() b: unknown) {
    return this.wf.save(a, parse(z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/).nullable().optional(), name: z.string().trim().min(2).max(120), description: z.string().max(2000).nullable().optional(), steps: z.array(step).min(1).max(50) }), b));
  }

  @Post('workflows/:id/start') @Perm('tarefas', 'create')
  start(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    const x = parse(z.object({ caseId: uuid.nullable().optional(), processId: uuid.nullable().optional(), baseDate: date.optional(), assignments: z.record(z.string(), uuid), dueTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional() }), b);
    return this.wf.start(a, { ...x, templateId: parse(uuid, id) });
  }

  // tarefa
  @Get('tasks/:id') @Perm('tarefas', 'view')
  detail(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.detail(a, parse(uuid, id)); }

  @Post('tasks') @Perm('tarefas', 'create')
  create(@Auth() a: OrgContext, @Body() b: unknown) { return this.s.create(a, parse(task, b)); }

  @Patch('tasks/:id') @Perm('tarefas', 'edit')
  update(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) {
    return this.s.update(a, parse(uuid, id), parse(task.omit({ assigneeId: true, checklist: true }).partial().extend({ blockedReason: z.string().trim().max(500).nullable().optional() }).strict(), b));
  }

  @Post('tasks/:id/reassign') @HttpCode(200) @Perm('tarefas', 'edit')
  reassign(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.reassign(a, parse(uuid, id), parse(z.object({ assigneeId: uuid, reason: z.string().trim().max(500).nullable().optional() }), b)); }

  @Post('tasks/:id/accept') @HttpCode(200) @Perm('tarefas', 'view')
  accept(@Auth() a: OrgContext, @Param('id') id: string) { return this.s.accept(a, parse(uuid, id)); }

  @Post('tasks/:id/move') @HttpCode(200) @Perm('tarefas', 'edit')
  move(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.move(a, parse(uuid, id), parse(z.object({ to: z.enum(TASK_STATUS), note: z.string().trim().max(2000).nullable().optional() }), b)); }

  @Post('tasks/:id/review') @HttpCode(200) @Perm('tarefas', 'view')
  review(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.review(a, parse(uuid, id), parse(z.object({ decision: z.enum(['aprovar', 'devolver']), note: z.string().trim().max(2000).nullable().optional() }), b)); }

  @Post('tasks/:id/checklist') @Perm('tarefas', 'edit')
  addItem(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.addItem(a, parse(uuid, id), parse(item, b)); }

  @Patch('tasks/:id/checklist/:itemId') @Perm('tarefas', 'edit')
  updateItem(@Auth() a: OrgContext, @Param('id') id: string, @Param('itemId') itemId: string, @Body() b: unknown) {
    return this.s.updateItem(a, parse(uuid, id), parse(uuid, itemId), parse(item.partial().extend({ done: z.boolean().optional(), position: z.number().int().min(0).max(1000).optional() }), b));
  }

  @Delete('tasks/:id/checklist/:itemId') @Perm('tarefas', 'edit')
  removeItem(@Auth() a: OrgContext, @Param('id') id: string, @Param('itemId') itemId: string) { return this.s.removeItem(a, parse(uuid, id), parse(uuid, itemId)); }

  @Post('tasks/:id/comments') @Perm('tarefas', 'view')
  comment(@Auth() a: OrgContext, @Param('id') id: string, @Body() b: unknown) { return this.s.comment(a, parse(uuid, id), parse(z.object({ body: z.string().trim().min(1).max(10_000), mentions: z.array(uuid).max(20).optional() }), b)); }
}
