# Arquitetura

## Visão geral

```
Navegador ──HTTPS──▶ Web (Next.js 15, React 19)  ──/api/* (mesma origem)──▶  API (NestJS 11)
                                                                             │   ├─ PostgreSQL 16 (Prisma 6, RLS)
                                                                             │   ├─ Redis 7 (BullMQ: fila de monitoramento)
                                                                             │   ├─ SMTP (e-mails transacionais)
                                                                             │   └─ DataJud — API Pública do CNJ (HTTPS)
                                                                             └─ Worker de monitoramento (mesmo processo; ENABLE_WORKER=1)
```

Monorepo pnpm:

| Pasta | Conteúdo |
|---|---|
| `apps/api` | API NestJS: módulos `auth`, `org`, `contacts`, `crm`, `cases`, `processes`, `integrations`, `dashboard`, `notifications`, `common` |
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

## Fluxo do monitoramento DataJud

1. O worker agenda, a cada `DATAJUD_SYNC_INTERVAL_HOURS` (padrão 6), um job que enfileira todos os processos com monitoramento ativo/pendente/falha.
2. Cada job chama `syncProcess`: registra `ConnectorRun`, consulta o DataJud pelo número CNJ (alias do tribunal derivado dos dígitos J.TR), normaliza e grava movimentos com `createMany(skipDuplicates)`.
3. Sucesso: status `ativo`, `lastSyncOkAt` atualizado, notificação de novos movimentos ao responsável.
4. Falha: status `falha` (ou `nao_suportado`), motivo gravado, **última captura válida preservada**, notificação diária ao responsável e item na central de urgências.
