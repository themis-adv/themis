# Arquitetura

## Visão geral

```
Navegador ──HTTPS──▶ Web (Next.js 15, React 19)  ──/api/* (mesma origem)──▶  API (NestJS 11)
                                                                             │   ├─ PostgreSQL 16 (Prisma 6, RLS)
                                                                             │   ├─ Redis 7 (BullMQ: fila de monitoramento)
                                                                             │   ├─ SMTP (e-mails transacionais)
                                                                             │   ├─ DataJud — API Pública do CNJ (HTTPS)
                                                                             │   ├─ DJEN — comunicaapi.pje.jus.br (HTTPS, só de servidor no Brasil)
                                                                             │   ├─ Claude API — triagem de publicações (HTTPS, opcional)
                                                                             │   └─ Disco/volume de anexos (STORAGE_DIR)
                                                                             └─ Workers (mesmo processo; ENABLE_WORKER=1): monitoramento DataJud,
                                                                                captura DJEN, tarefas recorrentes, alertas de prazo
```

Monorepo pnpm:

| Pasta | Conteúdo |
|---|---|
| `apps/api` | API NestJS: módulos `auth`, `org`, `contacts`, `crm`, `cases`, `processes`, `integrations`, `dashboard`, `notifications`, `publications`, `deadlines`, `tasks`, `agenda`, `ai`, `attachments`, `common` |
| `apps/api/prisma` | Esquema, migrações (inclui o SQL de RLS) e seed de demonstração |
| `apps/api/test` | Testes unitários e de integração (API real + PostgreSQL real) |
| `apps/web` | Next.js (App Router), Tailwind v4, componentes acessíveis próprios |
| `apps/web/e2e` | Teste de fumaça ponta a ponta no navegador (Playwright) |
| `infra/` | Inicialização do PostgreSQL (papéis) |
| `docs/` | Esta documentação |

## Decisões

- **Multi-tenant por linha com RLS no banco**, não só no código: um erro de filtro na aplicação não vaza dados de outro escritório. Detalhes em `seguranca.md`.
- **Dois papéis de banco:** `themis_owner` (dono, só migrações) e `themis_app` (aplicação, sem `BYPASSRLS`). `FORCE ROW LEVEL SECURITY` vale até para o dono.
- **Contexto por transação:** `DbService.tenant(ctx, fn)` abre uma transação e define `app.org_id` e `app.user_id` com `set_config(..., true)`; o valor morre com a transação, então conexões do pool nunca carregam contexto de outra requisição.
- **Sessão opaca em cookie** em vez de JWT: revogação imediata (suspensão de membro, “sair de todas as sessões”).
- **Auditoria encadeada** com hash SHA-256 sobre JSON canônico; a aplicação não tem `UPDATE`/`DELETE` na tabela.
- **Visibilidade por registro** (`common/visibility.ts`): público interno, privado, equipe, segredo de justiça. Usada em listas, fichas, busca, painel e contagens.
- **Integrações como conectores com status honesto:** sem chave/provedor, o sistema mostra “não configurado”/“não suportado”. Nada é simulado.
- **Monitoramento assíncrono:** BullMQ com job repetível, `jobId` idempotente por janela de tempo, 3 tentativas com backoff exponencial, limite de taxa e fila de falhas preservada.
- **Front-end sem biblioteca de componentes:** componentes próprios com rótulos, foco visível, `dialog` nativo, `aria-*` e contraste AA nas cores do catálogo (azul-marinho #0B1F3A, ação #2563EB, crítico #DC2626, urgente #EA580C, atenção #D97706).

- **Motor de prazos determinístico** (`deadlines/engine.ts`): funções puras sobre datas `AAAA-MM-DD`, sem fuso nem relógio. Regras CPC/CLT/JEC (dias úteis, recesso de 20/12 a 20/01), CPP (dias corridos, Súmula 310, art. 798-A) e corridos. Feriados nacionais calculados (inclui Sexta-feira Santa e 20/11 desde 2024); feriados locais e suspensões só entram após aprovação no calendário forense do escritório. O resultado traz passo a passo, dias pulados, fundamentos, avisos e versão do motor (`ENGINE_VERSION`). O cálculo é **provisório** até existir uma entrada “calendário conferido” aprovada para o tribunal em cada ano envolvido.
- **IA só sugere:** a triagem por IA nunca cria prazo nem altera a publicação. Os trechos citados são conferidos literalmente contra o texto original; quando não batem, a confiança cai para “baixa”. Datas sugeridas são recalculadas pelo motor. A decisão (aceitar/rejeitar) é humana e auditada.
- **Fuso horário:** datas de calendário em `DATE` sem fuso; compromissos e vencimentos de tarefa em UTC, exibidos em `America/Sao_Paulo` (`ORG_TIMEZONE`).

## Modelo de dados (principais tabelas)

| Tabela | Escopo | Observação |
|---|---|---|
| `User`, `Session`, `UserToken` | global | Sem RLS de tenant; acesso só por fluxos de autenticação |
| `Organization`, `OrganizationVersion` | escritório | Versões guardam o estado anterior dos dados institucionais |
| `Role`, `Membership`, `Invite`, `Team`, `TeamMember` | escritório | RBAC e equipes |
| `AuditLog` | escritório | `seq`, `prevHash`, `hash`; só `SELECT`/`INSERT` |
| `Contact`, `Lead`, `Attendance`, `Proposal` | escritório | Contatos PF/PJ, funil, atendimentos, propostas versionadas |
| `Case`, `CaseParty` | escritório | Número interno via `Counter` |
| `LegalProcess`, `ProcessParty`, `ProcessLink`, `ProcessMovement` | escritório | CNJ único por escritório; movimentos com `dedupHash` único por processo |
| `AccessGrant` | escritório | Concessões explícitas para registros privados/equipe/sigilo |
| `ConnectorRun` | escritório | Histórico de execuções do conector |
| `Notification`, `SavedView`, `Tag`, `Counter` | escritório | |
| `MonitoredOab`, `Publication` | escritório | Texto original imutável; `(source, externalId)` único; `contentHash` para duplicidade; vínculo com processo só por confirmação humana |
| `Deadline`, `DeadlineVersion`, `CalendarEntry` | escritório | Datas sugerida/calculada/validada/interna separadas; versões nunca apagadas; calendário com status pendente/aprovado/revogado |
| `Task`, `TaskChecklistItem`, `TaskComment`, `TaskRecurrence`, `WorkflowTemplate`, `WorkflowRun` | escritório | Recorrência idempotente por `(recurrenceId, cycleKey)`; modelos versionados; execuções guardam a versão usada |
| `Event`, `CalendarFeed` | escritório | Ata em `minutes` (sem gravação); feed ICS guarda só o hash do token |
| `Attachment` | escritório | Arquivo em `STORAGE_DIR/{org}/{aaaa-mm}/{uuid}` com SHA-256 |
| `AiAnalysis` | escritório | Sugestões de IA com modelo, versão do prompt, hash da entrada e decisão humana; sem `DELETE` |

## Fluxo do monitoramento DataJud

1. O worker agenda, a cada `DATAJUD_SYNC_INTERVAL_HOURS` (padrão 6), um job que enfileira todos os processos com monitoramento ativo/pendente/falha.
2. Cada job chama `syncProcess`: registra `ConnectorRun`, consulta o DataJud pelo número CNJ (alias do tribunal derivado dos dígitos J.TR), normaliza e grava movimentos com `createMany(skipDuplicates)`.
3. Sucesso: status `ativo`, `lastSyncOkAt` atualizado, notificação de novos movimentos ao responsável.
4. Falha: status `falha` (ou `nao_suportado`), motivo gravado, **última captura válida preservada**, notificação diária ao responsável e item na central de urgências.

## Fluxo de publicações (DJEN)

1. O worker `djen-capture` roda a cada `DJEN_CAPTURE_INTERVAL_HOURS` (padrão 4) para cada OAB ativa, com limite `DJEN_RATE_PER_MIN`.
2. A janela vai de `capturedUntil` (ou 7 dias atrás) até hoje, paginada (máx. 20 páginas).
3. Cada item é normalizado e gravado de forma idempotente por `(source, externalId)`. Conteúdo idêntico vira registro “duplicada”; termos de republicação/retificação geram a relação correspondente. Os dois registros são sempre preservados.
4. O número CNJ sugere um processo (`sugerida`) ou, havendo mais de um, marca `ambigua` e cria tarefa de conciliação. Nada é vinculado sem confirmação.
5. Falha (ex.: bloqueio geográfico — a API só responde a IPs do Brasil) deixa a OAB em `falha` com o motivo, sem simular dados.

## Alertas de prazo

O worker `deadline-alerts` roda de hora em hora. Para cada prazo aberto, calcula dias úteis restantes até a data efetiva (validada, ou calculada se ainda não validada) e notifica responsável e revisor uma vez por nível (atenção, urgente, crítico, vencido), conforme `Organization.urgencyRules` (padrão 5/3/1 dias úteis). Se a data mudar, o ciclo recomeça.
