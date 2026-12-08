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
                                                                             │   ├─ ZapSign — assinatura eletrônica (HTTPS + webhook)
                                                                             │   ├─ Asaas — boleto, Pix e cartão (HTTPS + webhook)
                                                                             │   ├─ ClamAV — antivírus dos uploads (TCP, opcional)
                                                                             │   └─ Disco/volume de anexos e documentos (STORAGE_DIR)
                                                                             └─ Workers (mesmo processo; ENABLE_WORKER=1): monitoramento DataJud,
                                                                                captura DJEN, tarefas recorrentes, alertas de prazo,
                                                                                régua de cobrança, sincronização com provedores e
                                                                                fila fase5 (automações/webhooks, alertas, relatórios, limpeza)
```

Monorepo pnpm:

| Pasta | Conteúdo |
|---|---|
| `apps/api` | API NestJS: módulos `auth`, `org`, `contacts`, `crm`, `cases`, `processes`, `integrations`, `dashboard`, `notifications`, `publications`, `deadlines`, `tasks`, `agenda`, `ai`, `attachments`, `documents`, `contracts`, `finance`, `providers`, `portal`, `reports`, `closure`, `lgpd`, `saas`, `common` |
| `apps/api/prisma` | Esquema, migrações (inclui o SQL de RLS) e seed de demonstração |
| `apps/api/test` | Testes unitários e de integração (API real + PostgreSQL real) |
| `apps/web` | Next.js (App Router), Tailwind v4, componentes acessíveis próprios |
| `apps/web/e2e` | Teste de fumaça ponta a ponta no navegador (Playwright) |
| `infra/` | Inicialização do PostgreSQL (papéis) e scripts de backup cifrado e teste de restauração |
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
- **Portal do cliente como outro tipo de sessão:** conta (`PortalAccount`) e sessão (`PortalSession`) separadas das da equipe, com seu próprio guarda (`@PortalRoute`). As consultas do portal rodam no contexto RLS do escritório da conta, com um usuário nulo, e sempre filtradas pelas liberações (`PortalGrant`).
- **Eventos de domínio com outbox:** serviços gravam `DomainEvent` na mesma transação da mudança (`emit`); o worker transforma cada evento em `Delivery` para webhooks e automações, com novas tentativas (1, 4, 16, 64 min) e fila de falhas. Nada se perde se a entrega falhar.
- **IA genérica com saída estruturada:** `AiService.callStructured(esquema, …)` usa o SDK oficial com esquema Zod; cada função do módulo 17 monta fontes delimitadas, valida a resposta e confere as citações no servidor. Tudo fica em `AiAnalysis` (modelo, versão do prompt, hash da entrada, consumo) para a governança.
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
| `DocFolder`, `Document`, `DocumentVersion`, `DocumentTemplate` | escritório | Versões imutáveis com SHA-256 e estado do antivírus; texto extraído para busca (nunca devolvido); modelos versionados |
| `ShareLink`, `ShareEvent` | escritório | Link com hash do token, expiração, lista explícita de documentos e registro de cada acesso |
| `Contract`, `ContractVersion`, `ContractEvent`, `SignatureRequest` | escritório | Fluxo com eventos; versão travada no envio; aditivo/distrato por `parentId` |
| `ProviderCredential`, `ProviderEvent` | escritório | Chave criptografada (AES-256-GCM), hash do token de webhook; eventos com chave única para idempotência |
| `FinAccount`, `FinCategory`, `CostCenter` | escritório | Categorias versionadas; desativar em vez de apagar quando há lançamentos |
| `FinEntry`, `FinMovement`, `StatementLine` | escritório | Previsto × realizado × conciliado; valores `DECIMAL(14,2)`; movimentos só por inserção (estorno é outro movimento) |
| `FeeAgreement`, `TimeEntry`, `Invoice`, `Charge`, `DunningRule`, `DunningSend` | escritório | Honorários, horas com aprovação, faturas (não são nota fiscal), cobranças no provedor e envios da régua |
| `PortalAccount`, `PortalToken`, `PortalSession`, `PortalGrant` | escritório | Conta do cliente (senha própria, bloqueio), tokens de convite/recuperação e sessões só por hash, liberações por caso/processo |
| `PortalUpdate`, `DocRequest`, `Message`, `MessageTemplate`, `CaseShareLink` | escritório | Andamentos para o cliente (rascunho/publicado/retirado), pedidos de documento, mensagens por canal, modelos e links de acompanhamento (hash do token) |
| `ExportFile`, `ReportSchedule` | escritório | Arquivos gerados (relatórios, titular, portabilidade) com validade e contagem de downloads; envios agendados |
| `ClosureRecord` | escritório | Registro do encerramento com itens, confirmações e exceções; sem `UPDATE`/`DELETE` |
| `DataSubjectRequest`, `LgpdRecord` | escritório | Pedidos de titulares (número, prazo, avaliação, ações, resposta) e registros de tratamento |
| `ApiKey`, `WebhookEndpoint`, `DomainEvent`, `AutomationRule`, `Delivery` | escritório | Chaves da API (hash), webhooks (segredo criptografado), eventos (outbox), regras de automação e entregas com tentativas |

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

## Assinatura eletrônica (ZapSign)

1. Contrato aprovado → `send`: o PDF da versão atual é gerado, a versão é travada e o documento é criado na ZapSign com os signatários e o nível de assinatura. Guardamos o token do documento e os links de assinatura.
2. A ZapSign chama `POST /api/webhooks/zapsign/{credencial}`; o evento é gravado em `ProviderEvent` (único por chave) e só então aplicado: `assinado` baixa o PDF assinado e grava uma nova versão em Documentos; `recusado`/`expirado` encerram o pedido.
3. Se o webhook falhar ou não chegar, o worker consulta a cada 30 min os pedidos `aguardando` e repete eventos não processados (até 10 tentativas).

## Cobranças (Asaas)

1. Lançamento a receber → `charge`: cria ou reaproveita o cliente na Asaas e emite a cobrança (boleto, Pix ou cartão) com o valor e o vencimento do lançamento, que ficam travados enquanto a cobrança estiver ativa.
2. Um webhook `PAYMENT_*` não é aplicado pelo corpo: a API consulta a cobrança na Asaas (fonte da verdade) e só então registra o `FinMovement` de pagamento (único pelo id do pagamento) ou o estorno, quando o reembolso está concluído. Estados intermediários de reembolso/contestação não mudam o caixa. Cobrança não emitida pelo THEMIS é ignorada.
3. O worker atualiza cobranças `pendente`/`vencida` a cada 30 min e roda a régua de cobrança uma vez por dia (12h UTC), respeitando intervalo mínimo, limite por lançamento e opt-out do contato.

## Portal do cliente

1. A equipe convida um contato com e-mail e escolhe o que ele verá (casos e processos dele). O convite vale 7 dias; o cliente cria a senha em `/portal/convite`.
2. O cliente entra em `/portal/entrar`; o cookie `themis_portal` aponta para uma `PortalSession` (só o hash do token no banco).
3. Cada requisição do portal recalcula o escopo (casos liberados + processos liberados ou desses casos) e só devolve o que está nesse escopo e foi publicado/liberado.
4. O que o cliente faz (enviar arquivo, mensagem) vira registro normal do escritório (documento de origem “cliente”, mensagem de entrada), gera evento de domínio e avisa o responsável.

## IA (módulo 17)

1. A pessoa escolhe as fontes (andamentos, publicações, documentos) ou faz uma pergunta; o servidor busca só o que ela pode ver e monta `<fonte id="F1" …>`.
2. `guard` confere função ativa, chave configurada e limite de tokens do plano.
3. A resposta estruturada é validada; cada citação é conferida (fonte existe e o trecho aparece no texto) e marcada.
4. Nada vira prazo, evento, publicação ou documento final sem uma pessoa: prazos detectados passam pelo motor de prazos e pela dupla revisão; texto ao cliente vira rascunho; peça vira minuta em revisão.
5. O worker expurga saídas fora da retenção configurada pelo escritório.

## Worker da fase 5

Fila `fase5` (BullMQ, `ENABLE_WORKER=1`): entregas pendentes a cada 30 s, alertas operacionais a cada 15 min, relatórios agendados no minuto 5 de cada hora e limpeza diária (exportações vencidas e seus arquivos, sessões e tokens antigos do portal, saídas de IA fora da retenção).

