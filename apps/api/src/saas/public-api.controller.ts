import { Body, Controller, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ApiScope, Auth, OrgContext, Public } from '../common/auth-context';
import { can, Module } from '../common/permissions';
import { pageSchema, parse, qbool, uuid } from '../common/validation';
import { CasesService } from '../cases/cases.service';
import { contactSchema } from '../contacts/contacts.controller';
import { ContactsService } from '../contacts/contacts.service';
import { DeadlinesService } from '../deadlines/deadlines.service';
import { FinanceService } from '../finance/finance.service';
import { ProcessesService } from '../processes/processes.service';
import { task } from '../tasks/tasks.controller';
import { TasksService } from '../tasks/tasks.service';
import { openApiSpec } from './openapi';

const page = pageSchema.pick({ page: true, pageSize: true, q: true });
/** A chave nunca vai além do perfil de quem a criou: além do escopo, confere a permissão do módulo. */
const need = (a: OrgContext, m: Module, act: 'view' | 'create') => { if (!can(a.permissions, m, act)) throw new ForbiddenException('O criador da chave não tem permissão para isto'); };

/**
 * API pública v1 (20.08). Autenticação: Authorization: Bearer thm_xxxxxxxx.segredo.
 * Limite: 120 requisições por minuto por IP. Mesmas regras de visibilidade das telas.
 */
@Controller('v1')
@Throttle({ default: { limit: 120, ttl: 60_000 } })
export class PublicApiController {
  constructor(private contacts: ContactsService, private processes: ProcessesService, private cases: CasesService, private deadlines: DeadlinesService, private tasks: TasksService, private fin: FinanceService) {}

  @Public() @Get('openapi.json')
  spec() { return openApiSpec(); }

  @Get('contacts') @ApiScope('contatos:ler')
  listContacts(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'contatos', 'view'); return this.contacts.list(a, parse(page, q) as never); }

  @Get('contacts/:id') @ApiScope('contatos:ler')
  contact(@Auth() a: OrgContext, @Param('id') id: string) { need(a, 'contatos', 'view'); return this.contacts.detail(a, parse(uuid, id)).then((d: any) => d.contact); }

  @Post('contacts') @ApiScope('contatos:escrever')
  createContact(@Auth() a: OrgContext, @Body() b: unknown) { need(a, 'contatos', 'create'); return this.contacts.create(a, parse(contactSchema, b)); }

  @Get('processes') @ApiScope('processos:ler')
  listProcesses(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'processos', 'view'); return this.processes.list(a, parse(page.extend({ status: z.enum(['ativo', 'encerrado', 'arquivado']).optional() }), q) as never); }

  @Get('processes/:id') @ApiScope('processos:ler')
  async process(@Auth() a: OrgContext, @Param('id') id: string) {
    need(a, 'processos', 'view');
    const d: any = await this.processes.detail(a, parse(uuid, id));
    return { process: d.process, movements: d.movements, parties: d.parties };
  }

  @Get('cases') @ApiScope('casos:ler')
  listCases(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'casos', 'view'); return this.cases.list(a, parse(page, q) as never); }

  @Get('deadlines') @ApiScope('prazos:ler')
  listDeadlines(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'prazos', 'view'); return this.deadlines.list(a, parse(page.extend({ open: qbool.optional(), processId: uuid.optional() }), q) as never); }

  @Get('tasks') @ApiScope('tarefas:ler')
  listTasks(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'tarefas', 'view'); return this.tasks.list(a, parse(page.extend({ pageSize: z.coerce.number().int().min(1).max(100).default(25), open: qbool.optional(), processId: uuid.optional() }), q) as never); }

  @Post('tasks') @ApiScope('tarefas:escrever')
  createTask(@Auth() a: OrgContext, @Body() b: unknown) { need(a, 'tarefas', 'create'); return this.tasks.create(a, parse(task, b)); }

  @Get('finance/entries') @ApiScope('financeiro:ler')
  listEntries(@Auth() a: OrgContext, @Query() q: unknown) { need(a, 'financeiro', 'view'); return this.fin.entries(a, parse(page.extend({ type: z.enum(['receita', 'despesa']).optional(), overdue: qbool.optional() }), q) as never); }
}
