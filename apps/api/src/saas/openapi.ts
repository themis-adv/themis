import { API_SCOPES } from './saas.service';

/** Especificação OpenAPI 3.1 da API pública v1 (20.08). */
export function openApiSpec() {
  const list = (summary: string, scope: string, extra: object[] = []) => ({
    summary, security: [{ chave: [scope] }],
    parameters: [
      { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
      { name: 'q', in: 'query', schema: { type: 'string', maxLength: 200 } }, ...extra,
    ],
    responses: { 200: { description: 'Página de resultados', content: { 'application/json': { schema: { $ref: '#/components/schemas/Page' } } } }, ...errors },
  });
  const one = (summary: string, scope: string) => ({
    summary, security: [{ chave: [scope] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
    responses: { 200: { description: 'Registro', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Não encontrado ou não visível' }, ...errors },
  });
  const errors = {
    400: { description: 'Validação', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
    401: { description: 'Chave ausente, inválida, revogada ou expirada' },
    403: { description: 'Escopo insuficiente, sem permissão ou limite do plano' },
    429: { description: 'Limite de requisições (120/min)' },
  };
  return {
    openapi: '3.1.0',
    info: {
      title: 'THEMIS — API pública', version: '1.0.0',
      description: 'Acesso programático aos dados do escritório. A chave age com o perfil e a visibilidade de quem a criou, limitada aos escopos concedidos. Processos em segredo de justiça e registros privados seguem as mesmas regras das telas.',
    },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: { chave: { type: 'http', scheme: 'bearer', bearerFormat: 'thm_xxxxxxxx.segredo', description: `Escopos: ${Object.entries(API_SCOPES).map(([k, v]) => `${k} (${v})`).join('; ')}` } },
      schemas: {
        Page: { type: 'object', properties: { total: { type: 'integer' }, rows: { type: 'array', items: { type: 'object' } } } },
        Error: { type: 'object', properties: { message: { type: 'string' }, issues: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } } } },
        ContactInput: {
          type: 'object', required: ['kind', 'name'],
          properties: { kind: { enum: ['PF', 'PJ'] }, name: { type: 'string' }, document: { type: 'string', description: 'CPF/CNPJ (validado)' }, email: { type: 'string', format: 'email' }, phone: { type: 'string' }, isClient: { type: 'boolean' } },
        },
        TaskInput: {
          type: 'object', required: ['title', 'assigneeId'],
          properties: { title: { type: 'string' }, description: { type: 'string' }, assigneeId: { type: 'string', format: 'uuid' }, processId: { type: 'string', format: 'uuid' }, caseId: { type: 'string', format: 'uuid' }, dueAt: { type: 'string', format: 'date-time' }, priority: { enum: ['baixa', 'normal', 'alta', 'urgente'] } },
        },
      },
    },
    paths: {
      '/contacts': {
        get: list('Listar contatos', 'contatos:ler'),
        post: { summary: 'Criar contato', security: [{ chave: ['contatos:escrever'] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ContactInput' } } } }, responses: { 201: { description: 'Criado' }, 409: { description: 'CPF/CNPJ já cadastrado' }, ...errors } },
      },
      '/contacts/{id}': { get: one('Ler contato', 'contatos:ler') },
      '/processes': { get: list('Listar processos', 'processos:ler', [{ name: 'status', in: 'query', schema: { enum: ['ativo', 'encerrado', 'arquivado'] } }]) },
      '/processes/{id}': { get: one('Ler processo com andamentos e partes', 'processos:ler') },
      '/cases': { get: list('Listar casos', 'casos:ler') },
      '/deadlines': { get: list('Listar prazos', 'prazos:ler', [{ name: 'open', in: 'query', schema: { type: 'boolean' } }, { name: 'processId', in: 'query', schema: { type: 'string', format: 'uuid' } }]) },
      '/tasks': {
        get: list('Listar tarefas', 'tarefas:ler', [{ name: 'open', in: 'query', schema: { type: 'boolean' } }, { name: 'processId', in: 'query', schema: { type: 'string', format: 'uuid' } }]),
        post: { summary: 'Criar tarefa', security: [{ chave: ['tarefas:escrever'] }], requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/TaskInput' } } } }, responses: { 201: { description: 'Criada' }, ...errors } },
      },
      '/finance/entries': { get: list('Listar lançamentos financeiros', 'financeiro:ler', [{ name: 'type', in: 'query', schema: { enum: ['receita', 'despesa'] } }, { name: 'overdue', in: 'query', schema: { type: 'boolean' } }]) },
    },
    'x-webhooks': {
      description: 'Webhooks de saída são configurados em Configurações › Automações. Cada entrega leva X-Themis-Event, X-Themis-Delivery e X-Themis-Signature (t=<unix>,v1=<HMAC-SHA256 hex de "<t>.<corpo>"> com o segredo do webhook). Rejeite assinaturas com mais de 5 minutos.',
    },
  };
}
