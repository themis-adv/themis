# Contratos da API

Base: `/api` (o front-end acessa pela mesma origem; o Next.js repassa `/api/*` para a API).

## Convenções

- **Autenticação:** cookie de sessão `themis_session` (httpOnly, SameSite=Lax, `Secure` em HTTPS). Token opaco; o servidor guarda só o hash SHA-256.
- **CSRF:** toda requisição que altera dados (`POST`, `PUT`, `PATCH`, `DELETE`) precisa do cabeçalho `x-themis-csrf: 1`. Navegadores não enviam esse cabeçalho em requisições entre sites sem CORS, que a API não habilita.
- **Escritório ativo:** definido na sessão (`POST /api/auth/select-org`); todas as consultas de negócio rodam com o contexto RLS desse escritório.
- **Permissões:** “perm módulo:ação” indica a permissão exigida no perfil. Além do perfil, valem as restrições por registro (privado, equipe, segredo de justiça).
- **Validação:** corpo e query validados com Zod. Erro de validação → `400` com `{ message, issues: [{ path, message }] }`.
- **Erros:** `401` não autenticado · `403` sem permissão · `404` não encontrado (também quando o registro existe mas não é visível) · `409` conflito/duplicidade · `429` limite de taxa · `500` com `requestId`, sem detalhes internos.
- **Paginação:** `page` (≥1) e `pageSize` (1–100, padrão 25); resposta `{ total, rows }`.
- **Valores monetários:** nas fases 1 e 3, centavos inteiros (`…Cents`); no financeiro, contratos e honorários (fase 4), texto decimal com ponto (`"1234.56"`, até 2 casas, regex `^\d{1,12}(\.\d{1,2})?$`) — nunca número de ponto flutuante. **Datas:** ISO 8601; datas sem hora como `AAAA-MM-DD`.
- **Auditoria:** toda escrita relevante gera registro encadeado (ver `docs/seguranca.md`).

## Exemplos

```http
POST /api/auth/login
x-themis-csrf: 1
Content-Type: application/json

{"email":"ana@escritorio.com.br","password":"••••••••••"}
→ 200 {"mfaRequired":false}            (cookie themis_session definido)
→ 401 {"message":"E-mail ou senha incorretos"}
```

```http
GET /api/processes/lookup/00000019820088260100
→ 200 {"found":true,"source":"DataJud (CNJ) — API pública","consultedAt":"…","alreadyRegistered":null,
       "process":{"cnjFormatted":"0000001-98.2008.8.26.0100","court":"TJSP","className":"…","movements":[…],"movementsTotal":42},
       "limitations":["A API pública não informa as partes…", "…"]}
→ 200 {"found":false,"error":{"kind":"not_configured","message":"Conector DataJud não configurado (DATAJUD_API_KEY ausente)."},"fallback":"Cadastre o processo manualmente."}
```
`error.kind`: `not_configured`, `unsupported`, `not_found`, `auth`, `rate_limit`, `upstream`, `network`.

```http
POST /api/processes/import
{"cnj":"00000019820088260100","responsibleId":"<uuid>","monitor":true}
→ 201 {…processo…, "imported": 42}
→ 400 {"message":"…","code":"DATAJUD_NOT_CONFIGURED"}
```

```http
POST /api/cases/{id}/status
{"status":"concluido","reason":"Acordo homologado","summary":"…"}
→ 200 {"case":{…},"pendencies":["1 processo(s) ainda ativo(s) neste caso"]}
```

## Rotas

Tabela gerada a partir dos controladores (`apps/api/src/**/*.controller.ts`).

### `auth`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| POST | `/api/auth/signup` | público, limite próprio | `signup` |
| POST | `/api/auth/resend-verification` | público, limite próprio | `resend` |
| POST | `/api/auth/verify-email` | público, limite próprio | `verify` |
| POST | `/api/auth/login` | público, limite próprio | `login` |
| POST | `/api/auth/mfa/verify` | aceita sessão aguardando MFA; não exige escritório ativo, limite próprio | `mfaVerify` |
| POST | `/api/auth/logout` | aceita sessão aguardando MFA; não exige escritório ativo | `logout` |
| POST | `/api/auth/forgot-password` | público, limite próprio | `forgot` |
| POST | `/api/auth/reset-password` | público, limite próprio | `reset` |
| GET | `/api/auth/me` | não exige escritório ativo | `me` |
| POST | `/api/auth/select-org` | não exige escritório ativo | `selectOrg` |
| PATCH | `/api/auth/preferences` | não exige escritório ativo | `prefs` |
| POST | `/api/auth/change-password` | não exige escritório ativo | `changePassword` |
| GET | `/api/auth/sessions` | não exige escritório ativo | `sessions` |
| DELETE | `/api/auth/sessions/{id}` | não exige escritório ativo | `revoke` |
| POST | `/api/auth/sessions/revoke-others` | não exige escritório ativo | `revokeOthers` |
| POST | `/api/auth/mfa/setup` | não exige escritório ativo | `mfaSetup` |
| POST | `/api/auth/mfa/enable` | não exige escritório ativo | `mfaEnable` |
| POST | `/api/auth/mfa/disable` | não exige escritório ativo | `mfaDisable` |

### `cases`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/cases` | perm casos:view | `list` |
| GET | `/api/cases/kanban` | perm casos:view | `kanban` |
| GET | `/api/cases/{id}` | perm casos:view | `detail` |
| POST | `/api/cases` | perm casos:create | `create` |
| PATCH | `/api/cases/{id}` | perm casos:edit | `update` |
| POST | `/api/cases/{id}/status` | perm casos:edit | `status` |
| POST | `/api/cases/{id}/parties` | perm casos:edit | `addParty` |
| DELETE | `/api/cases/{id}/parties/{partyId}` | perm casos:edit | `removeParty` |
| PUT | `/api/cases/{id}/access` | perm casos:edit | `access` |

### `contacts`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/contacts` | perm contatos:view | `list` |
| GET | `/api/contacts/duplicates` | perm contatos:edit | `duplicates` |
| GET | `/api/contacts/export.csv` | perm contatos:export | `export` |
| GET | `/api/contacts/{id}` | perm contatos:view | `detail` |
| POST | `/api/contacts` | perm contatos:create | `create` |
| PATCH | `/api/contacts/{id}` | perm contatos:edit | `update` |
| DELETE | `/api/contacts/{id}` | perm contatos:delete | `remove` |
| POST | `/api/contacts/merge` | perm contatos:edit | `merge` |
| POST | `/api/contacts/{id}/undo-merge` | perm contatos:edit | `undoMerge` |
| POST | `/api/contacts/import/headers` | perm contatos:create | `headers` |
| POST | `/api/contacts/import/preview` | perm contatos:create | `preview` |
| POST | `/api/contacts/import/commit` | perm contatos:create | `commit` |

### `crm`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/crm/leads` | perm crm:view | `leads` |
| GET | `/api/crm/leads/{id}` | perm crm:view | `lead` |
| POST | `/api/crm/leads` | perm crm:create | `createLead` |
| PATCH | `/api/crm/leads/{id}` | perm crm:edit | `updateLead` |
| POST | `/api/crm/leads/{id}/move` | perm crm:edit | `move` |
| POST | `/api/crm/leads/{id}/convert` | perm casos:create | `convert` |
| GET | `/api/crm/attendances` | perm crm:view | `attendances` |
| POST | `/api/crm/attendances` | perm crm:create | `createAttendance` |
| PATCH | `/api/crm/attendances/{id}` | perm crm:edit | `updateAttendance` |
| POST | `/api/crm/proposals` | perm crm:create | `createProposal` |
| POST | `/api/crm/proposals/{id}/status` | perm crm:approve | `proposalStatus` |
| GET | `/api/crm/report` | perm crm:view | `report` |

### `dashboard`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/dashboard` | perm dashboard:view | `dashboard` |
| GET | `/api/urgencies` | perm dashboard:view | `urgencies` |
| GET | `/api/search` | perm dashboard:view | `search` |

### `health`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/health` | público | `health` |

### `integrations`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/integrations` | perm integracoes:view | `catalog` |
| GET | `/api/integrations/runs` | perm integracoes:view | `runs` |

### `notifications`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/notifications` | autenticado | `list` |
| POST | `/api/notifications/read` | autenticado | `read` |

### `org`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/org` | perm dashboard:view | `get` |
| PATCH | `/api/org` | perm configuracoes:edit | `update` |
| GET | `/api/org/versions` | perm configuracoes:view | `versions` |
| GET | `/api/org/checklist` | perm dashboard:view | `checklist` |
| PUT | `/api/org/onboarding/{step}` | perm configuracoes:edit | `onboarding` |
| POST | `/api/org/onboarding/finish` | perm configuracoes:edit | `finish` |
| GET | `/api/members` | perm equipe:view | `members` |
| POST | `/api/members/invite` | perm equipe:create, limite próprio | `invite` |
| DELETE | `/api/members/invites/{id}` | perm equipe:delete | `revokeInvite` |
| PATCH | `/api/members/{id}` | perm equipe:edit | `updateMember` |
| POST | `/api/members/transfer` | perm equipe:edit | `transfer` |
| GET | `/api/invites/{token}` | público | `inviteInfo` |
| POST | `/api/invites/{token}/accept-new` | público, limite próprio | `acceptNew` |
| POST | `/api/invites/{token}/accept` | não exige escritório ativo | `accept` |
| GET | `/api/roles/catalog` | perm papeis:view | `catalog` |
| GET | `/api/roles` | perm equipe:view | `roles` |
| POST | `/api/roles` | perm papeis:create | `createRole` |
| PATCH | `/api/roles/{id}` | perm papeis:edit | `updateRole` |
| DELETE | `/api/roles/{id}` | perm papeis:delete | `deleteRole` |
| GET | `/api/teams` | perm equipe:view | `teams` |
| POST | `/api/teams` | perm equipe:create | `createTeam` |
| PUT | `/api/teams/{id}` | perm equipe:edit | `updateTeam` |
| DELETE | `/api/teams/{id}` | perm equipe:delete | `deleteTeam` |
| GET | `/api/audit` | perm auditoria:view | `audit` |
| GET | `/api/audit/verify` | perm auditoria:view | `verify` |
| GET | `/api/views/{entity}` | perm dashboard:view | `views` |
| POST | `/api/views/{entity}` | perm dashboard:view | `createView` |
| DELETE | `/api/views/item/{id}` | perm dashboard:view | `deleteView` |

### `processes`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/processes` | perm processos:view | `list` |
| GET | `/api/processes/lookup/{cnj}` | perm processos:create | `lookup` |
| POST | `/api/processes/import` | perm processos:create | `import` |
| GET | `/api/processes/oab-search` | perm processos:create | `oab` |
| GET | `/api/processes/{id}` | perm processos:view | `detail` |
| POST | `/api/processes` | perm processos:create | `create` |
| POST | `/api/cases/{caseId}/judicialize` | perm processos:create | `judicialize` |
| PATCH | `/api/processes/{id}` | perm processos:edit | `update` |
| POST | `/api/processes/{id}/parties` | perm processos:edit | `addParty` |
| POST | `/api/processes/{id}/parties/{partyId}/end` | perm processos:edit | `endParty` |
| POST | `/api/processes/{id}/links` | perm processos:edit | `link` |
| DELETE | `/api/processes/{id}/links/{linkId}` | perm processos:edit | `unlink` |
| PUT | `/api/processes/{id}/access` | perm processos:edit | `access` |
| POST | `/api/processes/{id}/movements` | perm processos:edit | `movement` |
| POST | `/api/processes/{id}/monitoring` | perm processos:edit | `monitoring` |
| POST | `/api/processes/{id}/sync` | perm processos:edit | `sync` |
| POST | `/api/processes/{id}/close` | perm processos:approve | `close` |
| POST | `/api/processes/{id}/reopen` | perm processos:approve | `reopen` |

## Fase 3 — publicações, prazos, tarefas e agenda

Regras comuns a estas rotas:

- Registros ligados a processo/caso herdam a visibilidade dele: quem não vê o processo recebe `404` também para o prazo, a tarefa, a publicação, o compromisso e os anexos.
- Datas sem hora usam `AAAA-MM-DD`; data/hora usa ISO 8601 com fuso (`2026-03-12T14:00:00-03:00`).
- O texto original de uma publicação nunca é alterado: `PATCH /api/publications/{id}` aceita só `notes`, `risk`, `assigneeId` e `reviewerId` (`.strict()`).
- Prazos guardam quatro datas separadas: `suggestedDate` (IA ou outra fonte), `calculatedDate` (motor), `validatedDate` (pessoa) e `internalDate`. A data fatal efetiva é a validada; sem validação, a calculada é só referência. Toda mudança grava antes uma versão em `DeadlineVersion`.
- `POST /api/events` e `PATCH /api/events/{id}` respondem `409` com `{ message, code: 'CONFLICT', conflicts: [...] }` quando há choque de horário; reenvie com `force: true` para salvar mesmo assim (fica na auditoria).
- `POST /api/deadlines/{id}/protocol` **registra** um protocolo feito fora do THEMIS (`performedBy: 'externo'`); exige data validada, revisão aprovada quando `requireReview`, e comprovante anexado (`receiptAttachmentId`) ou justificativa (`noReceiptReason`).
- `POST /api/ai/publications/{id}/triage` envia o texto da publicação para a Claude API e grava a sugestão em `AiAnalysis` com `status: 'sugerida'`. Sem `ANTHROPIC_API_KEY`, responde `503`. A sugestão só muda de estado por `POST /api/ai/analyses/{id}/decision`.
- Anexos (`/api/attachments/{type}/{id}`, `type` = `task`, `deadline`, `publication`, `event`): `multipart/form-data` com campo `file`; PDF, PNG, JPEG, DOCX, XLSX, ODT ou TXT, conferidos pelo conteúdo (assinatura do arquivo) e pela extensão; limite `ATTACHMENT_MAX_MB`.

### `deadlines`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/deadlines` | perm prazos:view | `list` |
| POST | `/api/deadlines/preview` | perm prazos:view | `preview` |
| GET | `/api/deadlines/{id}` | perm prazos:view | `detail` |
| POST | `/api/deadlines` | perm prazos:create | `create` |
| PATCH | `/api/deadlines/{id}` | perm prazos:edit | `update` |
| POST | `/api/deadlines/{id}/validate` | perm prazos:edit | `validate` |
| POST | `/api/deadlines/{id}/recalculate` | perm prazos:edit | `recalc` |
| POST | `/api/deadlines/{id}/transition` | perm prazos:edit | `transition` |
| POST | `/api/deadlines/{id}/protocol` | perm prazos:edit | `protocol` |
| GET | `/api/calendar` | perm prazos:view | `calList` |
| POST | `/api/calendar` | perm configuracoes:edit | `calCreate` |
| POST | `/api/calendar/import` | perm configuracoes:edit | `calImport` |
| POST | `/api/calendar/suggest` | perm configuracoes:edit | `calSuggest` |
| PATCH | `/api/calendar/{id}` | perm configuracoes:edit | `calUpdate` |
| DELETE | `/api/calendar/{id}` | perm configuracoes:edit | `calDelete` |
| POST | `/api/calendar/approve` | perm prazos:approve + configuracoes:edit | `calApprove` |
| POST | `/api/calendar/{id}/revoke` | perm prazos:approve + configuracoes:edit | `calRevoke` |

### `publications`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/oabs` | perm publicacoes:view | `oabs` |
| POST | `/api/oabs` | perm configuracoes:edit | `createOab` |
| PATCH | `/api/oabs/{id}` | perm configuracoes:edit | `updateOab` |
| POST | `/api/oabs/{id}/capture` | perm publicacoes:create | `capture` |
| GET | `/api/publications` | perm publicacoes:view | `list` |
| GET | `/api/publications/process-search` | perm publicacoes:view | `processSearch` |
| GET | `/api/publications/{id}` | perm publicacoes:view | `detail` |
| POST | `/api/publications` | perm publicacoes:create | `create` |
| POST | `/api/publications/{id}/read` | perm publicacoes:view | `read` |
| PATCH | `/api/publications/{id}` | perm publicacoes:edit | `update` |
| POST | `/api/publications/{id}/link` | perm publicacoes:edit | `link` |
| POST | `/api/publications/{id}/relation` | perm publicacoes:edit | `relation` |
| POST | `/api/publications/{id}/status` | perm publicacoes:edit | `status` |

### `ai`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/ai/status` | perm publicacoes:view | `status` |
| POST | `/api/ai/publications/{id}/triage` | perm publicacoes:edit, limite 20/min | `triage` |
| POST | `/api/ai/analyses/{id}/decision` | perm publicacoes:edit | `decide` |

### `tasks`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/tasks` | perm tarefas:view | `list` |
| GET | `/api/tasks/workload` | perm tarefas:view | `workload` |
| GET | `/api/tasks/recurrences` | perm tarefas:view | `recurrences` |
| POST | `/api/tasks/recurrences` | perm tarefas:create | `createRecurrence` |
| POST | `/api/tasks/recurrences/{id}/active` | perm tarefas:edit | `recurrenceActive` |
| GET | `/api/workflows` | perm tarefas:view | `workflows` |
| GET | `/api/workflows/runs` | perm tarefas:view | `runs` |
| GET | `/api/workflows/{id}` | perm tarefas:view | `workflow` |
| POST | `/api/workflows` | perm tarefas:approve | `saveWorkflow` |
| POST | `/api/workflows/{id}/start` | perm tarefas:create | `start` |
| GET | `/api/tasks/{id}` | perm tarefas:view | `detail` |
| POST | `/api/tasks` | perm tarefas:create | `create` |
| PATCH | `/api/tasks/{id}` | perm tarefas:edit | `update` |
| POST | `/api/tasks/{id}/reassign` | perm tarefas:edit | `reassign` |
| POST | `/api/tasks/{id}/accept` | perm tarefas:view | `accept` |
| POST | `/api/tasks/{id}/move` | perm tarefas:edit | `move` |
| POST | `/api/tasks/{id}/review` | perm tarefas:view | `review` |
| POST | `/api/tasks/{id}/checklist` | perm tarefas:edit | `addItem` |
| PATCH | `/api/tasks/{id}/checklist/{itemId}` | perm tarefas:edit | `updateItem` |
| DELETE | `/api/tasks/{id}/checklist/{itemId}` | perm tarefas:edit | `removeItem` |
| POST | `/api/tasks/{id}/comments` | perm tarefas:view | `comment` |

### `agenda`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/events` | perm agenda:view | `list` |
| GET | `/api/events/feed` | perm agenda:view | `feedStatus` |
| POST | `/api/events/feed` | perm agenda:view | `createFeed` |
| DELETE | `/api/events/feed` | perm agenda:view | `revokeFeed` |
| GET | `/api/events/{id}` | perm agenda:view | `detail` |
| POST | `/api/events` | perm agenda:create | `create` |
| PATCH | `/api/events/{id}` | perm agenda:edit | `update` |
| POST | `/api/events/{id}/cancel` | perm agenda:edit | `cancel` |
| POST | `/api/events/{id}/minutes` | perm agenda:edit | `minutes` |
| POST | `/api/events/{id}/followups` | perm tarefas:create | `followUps` |
| GET | `/api/ics/{token}.ics` | público por token secreto (só o hash fica no banco), limite 30/min, somente leitura | `ics` |

### `attachments`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/attachments/file/{attId}` | permissão do módulo do registro | `download` |
| GET | `/api/attachments/{type}/{id}` | permissão do módulo do registro | `list` |
| POST | `/api/attachments/{type}/{id}` | permissão do módulo do registro | `upload` |


## Fase 4 — documentos, contratos e financeiro

Regras comuns a estas rotas:

- **Documentos:** cada envio cria uma `DocumentVersion` imutável com SHA-256, autor e data; “restaurar” cria uma versão nova a partir da antiga (nada é sobrescrito). Documento marcado como prova não pode ter versões apagadas. Uploads (`multipart/form-data`, campo `file`) passam por conferência de tipo pelo conteúdo e, com `CLAMAV_HOST`, por antivírus; sem antivírus o arquivo fica `scanStatus: "nao_verificado"` — nunca “limpo”.
- **Busca** (`GET /api/documents?q=`): título, categoria, etiquetas, nome de arquivo e texto extraído (PDF/DOCX/TXT). O texto extraído nunca sai na resposta, e documentos sigilosos só aparecem para quem tem acesso.
- **Modelos:** variáveis `{cliente.nome}`, `{processo.numero}`, `{advogado.oab}` etc. (`GET /api/document-templates/variables`). Valores são escapados como texto; variável obrigatória sem valor responde `400` com a lista do que falta. Minutas geradas nascem `rascunho` e passam por `POST /api/documents/{id}/review` (`enviar`, `aprovar`, `devolver`); a aprovação tem de ser de outra pessoa que não o autor da última versão (exceto administrador).
- **Compartilhamento:** `POST /api/shares` cria link com expiração obrigatória (1 a 30 dias) e lista explícita de documentos (nunca a pasta inteira). O token aparece uma única vez; só o hash fica no banco. Acessos e downloads ficam em `ShareEvent`; `revoke` invalida na hora. As rotas `/api/public/shares/{token}` têm limite de taxa e respondem `404` para link expirado ou revogado.
- **Contratos:** `rascunho → em_revisao → aprovado → enviado → assinado → arquivado` (ou `cancelado`), cada passo em `ContractEvent`. Ao enviar, a versão do texto é travada; alterar depois exige cancelar o pedido e gerar nova versão. Contrato assinado nunca é editado: crie aditivo ou distrato (`relation`, `parentId`). Falta de dado essencial (partes, objeto, honorários) bloqueia a aprovação.
- **Assinatura (ZapSign):** `POST /api/contracts/{id}/send` cria o documento na ZapSign com o nível escolhido: `simples` (assinatura na tela com e-mail) ou `avancada` (com token de verificação). `qualificada` (ICP-Brasil) responde `422`: colha a assinatura com certificado e registre o PDF assinado manualmente. Sem credencial ativa responde `503` com orientação — nada é simulado. O estado só muda por webhook ou consulta ao provedor; `POST /api/contracts/{id}/manual-signature` registra assinatura feita fora, com comprovante, marcada como manual.
- **Parcelas a partir do contrato:** `POST /api/contracts/{id}/installments` exige contrato assinado, honorários aprovados, `confirm: true` e permissão `financeiro:create`; é idempotente (repetir não duplica lançamentos).
- **Financeiro:** previsto (`FinEntry`), realizado (`FinMovement`) e conciliado (`StatementLine` ligada ao movimento) ficam separados. Movimentos não são editados nem apagados: correção é `POST /api/finance/movements/{id}/reverse`. Categoria com lançamentos não é apagada (só desativada) e cada revisão cria nova versão. Adiantamento de cliente não entra como receita.
- **Honorário de êxito:** só vira lançamento por `POST /api/finance/fees/{id}/success` com a confirmação do evento (`baseAmount`, `evidence`, `dueDate` e, opcionalmente, o documento que comprova).
- **Timesheet:** sobreposição de horário do mesmo profissional responde `409`; apenas horas `aprovado` podem ir para fatura; rejeitar exige motivo; a revisão é feita por quem tem `timesheet:approve` (líderes veem a própria equipe).
- **Cobranças (Asaas):** `POST /api/finance/entries/{id}/charge` cria a cobrança (boleto, Pix ou cartão) na Asaas; uma cobrança ativa por lançamento. Sem credencial ativa responde `503`. A baixa acontece pelo webhook (ou por `refresh`, que consulta o provedor), nunca por simulação; enquanto a cobrança estiver ativa, `settle` (baixa manual) responde `409`.
- **Fatura ≠ nota fiscal:** `Invoice` é demonstrativo interno com PDF; a emissão de NFS-e não está integrada.
- **Régua de cobrança:** regras com dias relativos ao vencimento, intervalo mínimo e limite por lançamento; cada envio fica em `DunningSend`; contato com `billingOptOut` não recebe.
- **Conciliação:** extrato OFX ou CSV (`data;descrição;valor`) por conta; cada linha é conciliada com um movimento, ignorada com motivo ou desfeita — tudo auditado.

### Provedores e webhooks

- `POST /api/providers/{zapsign|asaas}` guarda a chave criptografada (AES-256-GCM, `SECRETS_KEY`), testa a chave no provedor antes de ativar e devolve **uma única vez** a URL e o token do webhook. Conectar de novo gira a chave e o token (a credencial anterior é revogada).
- `POST /api/webhooks/{provedor}/{credentialId}` não usa sessão nem CSRF; exige o token no cabeçalho (`x-themis-webhook-token` na ZapSign, `asaas-access-token` na Asaas), comparado em tempo constante contra o hash. Token inválido → `401`.
- Cada evento é gravado em `ProviderEvent` com chave única (provedor + id do evento); reenvio responde `200` com `duplicate: true` sem reaplicar. Eventos que falham ao processar são repetidos pelo worker (até 10 tentativas).
- **Não verificado ao vivo:** os nomes de eventos de webhook da ZapSign e o cabeçalho `asaas-access-token` seguem a documentação pública dos provedores; os testes usam um servidor simulado com o mesmo formato (`apps/api/test/e2e/mock-providers.ts`), porque as APIs dos provedores não estavam acessíveis no ambiente de desenvolvimento.

### `documents`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/documents/folders` | perm documentos:view | `folders` |
| POST | `/api/documents/folders` | perm documentos:create | `createFolder` |
| PATCH | `/api/documents/folders/{id}` | perm documentos:edit | `updateFolder` |
| DELETE | `/api/documents/folders/{id}` | perm documentos:delete | `deleteFolder` |
| GET | `/api/document-templates` | perm documentos:view | `templates` |
| GET | `/api/document-templates/variables` | perm documentos:view | `variables` |
| POST | `/api/document-templates/import-docx` | perm documentos:create | `importDocx` |
| GET | `/api/document-templates/{id}` | perm documentos:view | `template` |
| POST | `/api/document-templates` | perm documentos:approve | `createTemplate` |
| PUT | `/api/document-templates/{id}` | perm documentos:approve | `updateTemplate` |
| POST | `/api/document-templates/{id}/deactivate` | perm documentos:approve | `deactivate` |
| POST | `/api/document-templates/{id}/preview` | perm documentos:view | `preview` |
| GET | `/api/shares` | perm documentos:view | `shares` |
| GET | `/api/shares/{id}` | perm documentos:view | `share` |
| POST | `/api/shares` | perm documentos:approve | `createShare` |
| POST | `/api/shares/{id}/revoke` | perm documentos:edit | `revoke` |
| GET | `/api/public/shares/{token}` | público, limite 30/min | `publicView` |
| GET | `/api/public/shares/{token}/documents/{docId}` | público, limite 30/min | `publicDownload` |
| POST | `/api/public/shares/{token}/upload` | público, limite 10/min | `publicUpload` |
| GET | `/api/documents` | perm documentos:view | `list` |
| POST | `/api/documents` | perm documentos:create | `upload` |
| POST | `/api/documents/drafts` | perm documentos:create | `draft` |
| GET | `/api/documents/{id}` | perm documentos:view | `detail` |
| PATCH | `/api/documents/{id}` | perm documentos:edit | `update` |
| POST | `/api/documents/{id}/versions` | perm documentos:edit | `newVersion` |
| PUT | `/api/documents/{id}/draft` | perm documentos:edit | `saveDraft` |
| POST | `/api/documents/{id}/review` | perm documentos:edit | `review` |
| GET | `/api/documents/{id}/export` | perm documentos:export | `export` |
| GET | `/api/documents/{id}/versions/{v}/file` | perm documentos:view | `file` |
| GET | `/api/documents/{id}/versions/{v}/preview` | perm documentos:view | `previewVersion` |
| POST | `/api/documents/{id}/versions/{v}/restore` | perm documentos:edit | `restore` |

### `contracts`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/contracts` | perm contratos:view | `list` |
| POST | `/api/contracts` | perm contratos:create | `create` |
| GET | `/api/contracts/{id}` | perm contratos:view | `detail` |
| PATCH | `/api/contracts/{id}` | perm contratos:edit | `update` |
| PUT | `/api/contracts/{id}/text` | perm contratos:edit | `text` |
| GET | `/api/contracts/{id}/versions/{v}` | perm contratos:view | `version` |
| GET | `/api/contracts/{id}/pdf` | perm contratos:view | `pdf` |
| POST | `/api/contracts/{id}/transition` | perm contratos:edit | `transition` |
| POST | `/api/contracts/{id}/send` | perm contratos:approve | `send` |
| POST | `/api/contracts/{id}/manual-signature` | perm contratos:approve | `manual` |
| POST | `/api/contracts/{id}/installments` | perm contratos:view | `installments` |
| POST | `/api/contracts/signatures/{reqId}/sync` | perm contratos:view | `sync` |
| POST | `/api/contracts/signatures/{reqId}/cancel` | perm contratos:approve | `cancel` |
| POST | `/api/contracts/signatures/{reqId}/remind` | perm contratos:edit | `remind` |

### `providers e webhooks`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/providers/{p}` | perm integracoes:view | `status` |
| POST | `/api/providers/{p}` | perm configuracoes:edit | `connect` |
| POST | `/api/providers/{p}/check` | perm integracoes:view | `check` |
| DELETE | `/api/providers/{p}` | perm configuracoes:edit | `revoke` |
| POST | `/api/webhooks/{p}/{credentialId}` | webhook autenticado por token, limite 120/min | `webhook` |

### `finance`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/finance/setup` | perm financeiro:view | `setup` |
| POST | `/api/finance/accounts` | perm financeiro:edit | `createAccount` |
| PATCH | `/api/finance/accounts/{id}` | perm financeiro:edit | `updateAccount` |
| POST | `/api/finance/categories` | perm financeiro:edit | `createCategory` |
| POST | `/api/finance/categories/{id}/revise` | perm financeiro:edit | `reviseCategory` |
| POST | `/api/finance/categories/{id}/deactivate` | perm financeiro:edit | `deactivateCategory` |
| DELETE | `/api/finance/categories/{id}` | perm financeiro:delete | `deleteCategory` |
| POST | `/api/finance/centers` | perm financeiro:edit | `createCenter` |
| PATCH | `/api/finance/centers/{id}` | perm financeiro:edit | `updateCenter` |
| GET | `/api/finance/entries` | perm financeiro:view | `entries` |
| POST | `/api/finance/entries` | perm financeiro:create | `createEntry` |
| GET | `/api/finance/entries/{id}` | perm financeiro:view | `entryDetail` |
| PATCH | `/api/finance/entries/{id}` | perm financeiro:edit | `updateEntry` |
| POST | `/api/finance/entries/{id}/cancel` | perm financeiro:edit | `cancelEntry` |
| POST | `/api/finance/entries/{id}/settle` | perm financeiro:approve | `settle` |
| POST | `/api/finance/entries/reimburse` | perm financeiro:create | `reimburse` |
| GET | `/api/finance/movements` | perm financeiro:view | `movements` |
| POST | `/api/finance/movements/{id}/reverse` | perm financeiro:approve | `reverse` |
| GET | `/api/finance/fees` | perm financeiro:view | `fees` |
| POST | `/api/finance/fees` | perm financeiro:create | `createFee` |
| POST | `/api/finance/fees/{id}/success` | perm financeiro:approve | `confirmSuccess` |
| GET | `/api/finance/invoices` | perm financeiro:view | `invoices` |
| POST | `/api/finance/invoices` | perm financeiro:create | `createInvoice` |
| GET | `/api/finance/invoices/{id}` | perm financeiro:view | `invoice` |
| POST | `/api/finance/invoices/{id}/issue` | perm financeiro:approve | `issueInvoice` |
| POST | `/api/finance/invoices/{id}/cancel` | perm financeiro:approve | `cancelInvoice` |
| GET | `/api/finance/invoices/{id}/pdf` | perm financeiro:view | `invoicePdf` |
| POST | `/api/finance/entries/{id}/charge` | perm financeiro:approve | `createCharge` |
| POST | `/api/finance/charges/{id}/refresh` | perm financeiro:view | `refreshCharge` |
| POST | `/api/finance/charges/{id}/cancel` | perm financeiro:approve | `cancelCharge` |
| POST | `/api/finance/charges/{id}/refund` | perm financeiro:approve | `refundCharge` |
| GET | `/api/finance/dunning-rules` | perm financeiro:view | `rules` |
| POST | `/api/finance/dunning-rules` | perm financeiro:edit | `createRule` |
| PUT | `/api/finance/dunning-rules/{id}` | perm financeiro:edit | `updateRule` |
| POST | `/api/finance/accounts/{id}/statements` | perm financeiro:edit | `importStatement` |
| GET | `/api/finance/accounts/{id}/statement` | perm financeiro:view | `statement` |
| POST | `/api/finance/statement-lines/{id}/reconcile` | perm financeiro:approve | `reconcile` |
| POST | `/api/finance/statement-lines/{id}/ignore` | perm financeiro:approve | `ignore` |
| POST | `/api/finance/statement-lines/{id}/undo` | perm financeiro:approve | `undo` |
| GET | `/api/finance/summary` | perm financeiro:view | `summary` |
| GET | `/api/finance/export.csv` | perm financeiro:export | `exportCsv` |

### `timesheet`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/timesheet` | perm timesheet:view | `list` |
| POST | `/api/timesheet` | perm timesheet:create | `create` |
| POST | `/api/timesheet/start` | perm timesheet:create | `start` |
| POST | `/api/timesheet/stop` | perm timesheet:create | `stop` |
| PATCH | `/api/timesheet/{id}` | perm timesheet:edit | `update` |
| DELETE | `/api/timesheet/{id}` | perm timesheet:edit | `remove` |
| POST | `/api/timesheet/submit` | perm timesheet:edit | `submit` |
| POST | `/api/timesheet/review` | perm timesheet:approve | `review` |

## Fase 5 — portal do cliente, IA, relatórios, encerramento/LGPD e administração

Regras comuns a estas rotas:

- **Portal do cliente** (`/api/portal/*`): sessão própria no cookie `themis_portal` (`POST /api/portal/login` ou `accept-invite`), 2 h sem uso; a sessão da equipe não vale aqui e vice-versa. `login` responde `{ chooseOrg: [{id,name}] }` quando o mesmo e-mail tem conta em mais de um escritório; repita com `orgId`. `forgot` sempre responde `{ ok: true }`. O que o cliente vê sai só do que foi liberado em `/api/client-portal/accounts/{id}/grants`.
- **Escritório** (`/api/client-portal/*`): convite (limite do plano `portalAccounts`), liberações, suspensão (encerra sessões), andamentos para o cliente (`rascunho → publicado → retirado`; publicar exige `portal:approve`), pedidos de documento, mensagens (canal `portal` ou `email`; e-mail exige base legal e ausência de opt-out), modelos com `{cliente.nome}`, `{escritorio.nome}`, `{processo.numero}`, `{advogado.nome}` e links de acompanhamento (`expiresInDays` 1–30; a URL com o token volta só na criação).
- **Link público:** `GET /api/public/case-links/{token}` devolve só as seções marcadas; inválido, expirado ou revogado → `404`.
- **IA** (`/api/ai/*`): exige `ANTHROPIC_API_KEY` (senão `503`), função ativa no escritório (senão `403`) e saldo do limite mensal de tokens (senão `403` com `code: "PLAN_LIMIT"`). Respostas trazem `analysis` com `status` (`ok`/`erro`), `output` e citações com `verificada: true|false`. `agenda` só sugere; `POST /api/ai/agenda/{id}/confirm` cria os prazos (em revisão) e eventos escolhidos. `client-text` cria um andamento-rascunho; `pieces` cria uma minuta `gerado_por_ia` em revisão. `meetings` recebe anotações ou transcrição colada (transcrição exige `consent: true`) e não guarda o texto bruto. Não há rota de jurisprudência.
- **Relatórios:** `GET /api/reports/{processos|tarefas|crm|financeiro|exito}?from=&to=&responsibleId=&area=&basis=` exige `relatorios:view` e a visualização do módulo de origem. `POST …/export` com `format` `csv|xlsx|pdf` exige `relatorios:export`; o arquivo vale 24 h e é baixado só por quem gerou (ou administrador).
- **Encerramento:** `GET /api/closure/{case|process}/{id}` lista os itens (automáticos e manuais); `POST …/close` com `answers: [{key, confirmed?, exception?}]`, `reason` e, para processo, `process` (resultado). Pendência sem confirmação nem exceção (≥ 5 caracteres) → `400` com `missing`.
- **LGPD** (`perm lgpd:*`): `execute` exige avaliação prévia (`409`); `anonimizar` com dever de guarda → `409` com `retention`, salvo `partial: true`. `exportar` devolve `exportId`. `POST /api/lgpd/portability` gera o ZIP em segundo plano (`status: gerando → pronto`).
- **Webhooks de saída:** corpo JSON `{ id, type, entityType, entityId, data, createdAt }` assinado em `X-Themis-Signature: t=<unix>,v1=<HMAC-SHA256 hex de "<t>.<corpo>">`. Entregas com falha são repetidas com espera crescente e podem ser reprocessadas em `/api/saas/deliveries/{id}/retry`.
- **API pública** (`/api/v1/*`): `Authorization: Bearer <prefixo.segredo>`, escopos por recurso, 120 requisições/min; especificação em `GET /api/v1/openapi.json`.

### `PortalController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/client-portal/accounts` | perm portal:view | `accounts` |
| POST | `/api/client-portal/accounts` | perm portal:create | `invite` |
| PUT | `/api/client-portal/accounts/{id}/grants` | perm portal:edit | `setGrants` |
| POST | `/api/client-portal/accounts/{id}/status` | perm portal:edit | `setStatus` |
| GET | `/api/client-portal/updates` | perm portal:view | `updates` |
| POST | `/api/client-portal/updates` | perm portal:create | `createUpdate` |
| PATCH | `/api/client-portal/updates/{id}` | perm portal:edit | `editUpdate` |
| POST | `/api/client-portal/updates/{id}/publish` | perm portal:approve | `publish` |
| POST | `/api/client-portal/updates/{id}/withdraw` | perm portal:edit | `withdraw` |
| GET | `/api/client-portal/requests` | perm portal:view | `requests` |
| POST | `/api/client-portal/requests` | perm portal:create | `createRequest` |
| POST | `/api/client-portal/requests/{id}/review` | perm portal:edit | `review` |
| GET | `/api/client-portal/messages/{contactId}` | perm portal:view | `thread` |
| POST | `/api/client-portal/messages` | perm portal:create | `send` |
| GET | `/api/client-portal/templates` | perm portal:view | `templates` |
| POST | `/api/client-portal/templates` | perm portal:approve | `createTemplate` |
| PUT | `/api/client-portal/templates/{id}` | perm portal:approve | `updateTemplate` |
| GET | `/api/client-portal/links` | perm portal:view | `links` |
| POST | `/api/client-portal/links` | perm portal:create | `createLink` |
| POST | `/api/client-portal/links/{id}/revoke` | perm portal:edit | `revokeLink` |
| GET | `/api/public/case-links/{token}` | público, limite 30/min | `publicLink` |
| GET | `/api/public/case-links/{token}/documents/{docId}` | público, limite 30/min | `publicLinkDoc` |
| POST | `/api/portal/accept-invite` | público, limite 10/min | `accept` |
| POST | `/api/portal/login` | público, limite 10/min | `login` |
| POST | `/api/portal/forgot` | público, limite 5/min | `forgot` |
| POST | `/api/portal/logout` | sessão do portal | `logout` |
| GET | `/api/portal/me` | sessão do portal | `me` |
| GET | `/api/portal/home` | sessão do portal | `home` |
| GET | `/api/portal/processes/{id}` | sessão do portal | `process` |
| GET | `/api/portal/documents` | sessão do portal | `documents` |
| GET | `/api/portal/documents/{id}/download` | sessão do portal | `download` |
| GET | `/api/portal/requests` | sessão do portal | `myRequests` |
| POST | `/api/portal/requests/{id}/upload` | sessão do portal, limite 10/min | `upload` |
| GET | `/api/portal/messages` | sessão do portal | `messages` |
| POST | `/api/portal/messages` | sessão do portal, limite 20/min | `sendMessage` |
| GET | `/api/portal/billing` | sessão do portal | `billing` |

### `AiController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| POST | `/api/ai/summarize` | perm ia:create | `summarize` |
| POST | `/api/ai/agenda` | perm ia:create | `agenda` |
| POST | `/api/ai/agenda/{id}/confirm` | perm ia:create | `confirm` |
| POST | `/api/ai/client-text` | perm ia:create | `clientText` |
| POST | `/api/ai/pieces` | perm ia:create, limite 5/min | `piece` |
| POST | `/api/ai/ask` | perm ia:create | `ask` |
| POST | `/api/ai/meetings` | perm ia:create | `meeting` |
| GET | `/api/ai/analyses/{id}` | perm ia:view | `analysis` |
| POST | `/api/ai/analyses/{id}/review` | perm ia:view | `review` |
| GET | `/api/ai/governance` | perm configuracoes:view | `governance` |
| GET | `/api/ai/logs` | perm configuracoes:view | `logs` |
| PUT | `/api/ai/settings` | perm configuracoes:edit | `settings` |

### `ReportsController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/reports` | perm relatorios:view | `list` |
| GET | `/api/reports/exports` | perm relatorios:view | `exports` |
| GET | `/api/reports/exports/{id}/download` | perm relatorios:view | `download` |
| GET | `/api/reports/schedules` | perm relatorios:view | `schedules` |
| POST | `/api/reports/schedules` | perm relatorios:export | `createSchedule` |
| PUT | `/api/reports/schedules/{id}` | perm relatorios:export | `updateSchedule` |
| DELETE | `/api/reports/schedules/{id}` | perm relatorios:export | `removeSchedule` |
| GET | `/api/reports/{key}` | perm relatorios:view | `run` |
| POST | `/api/reports/{key}/export` | perm relatorios:export, limite 10/min | `export` |

### `ClosureController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/closure/settings` | perm configuracoes:view | `settings` |
| PUT | `/api/closure/settings` | perm configuracoes:edit | `saveSettings` |
| GET | `/api/closure/{type}/{id}` | perm dashboard:view | `checklist` |
| POST | `/api/closure/{type}/{id}/close` | perm dashboard:view | `close` |
| POST | `/api/closure/{type}/{id}/archive` | perm dashboard:view | `archive` |

### `LgpdController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/lgpd/panel` | perm lgpd:view | `panel` |
| POST | `/api/lgpd/records` | perm lgpd:edit | `createRecord` |
| PUT | `/api/lgpd/records/{id}` | perm lgpd:edit | `updateRecord` |
| GET | `/api/lgpd/requests` | perm lgpd:view | `requests` |
| POST | `/api/lgpd/requests` | perm lgpd:create | `createRequest` |
| POST | `/api/lgpd/requests/{id}/assess` | perm lgpd:edit | `assess` |
| POST | `/api/lgpd/requests/{id}/execute` | perm lgpd:approve | `execute` |
| POST | `/api/lgpd/requests/{id}/respond` | perm lgpd:approve | `respond` |
| GET | `/api/lgpd/exports` | perm lgpd:export | `exports` |
| POST | `/api/lgpd/portability` | perm lgpd:export | `portability` |
| GET | `/api/lgpd/exports/{id}/download` | perm lgpd:export | `download` |

### `SaasController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/saas/plan` | perm configuracoes:view | `plan` |
| PUT | `/api/platform/organizations/{id}/plan` | operador da plataforma (`PLATFORM_ADMIN_EMAILS`) | `setPlan` |
| GET | `/api/saas/api-keys` | perm configuracoes:view | `apiKeys` |
| POST | `/api/saas/api-keys` | perm configuracoes:edit | `createKey` |
| POST | `/api/saas/api-keys/{id}/revoke` | perm configuracoes:edit | `revokeKey` |
| GET | `/api/saas/webhooks` | perm configuracoes:view | `webhooks` |
| POST | `/api/saas/webhooks` | perm configuracoes:edit | `createWebhook` |
| PATCH | `/api/saas/webhooks/{id}` | perm configuracoes:edit | `updateWebhook` |
| POST | `/api/saas/webhooks/{id}/rotate` | perm configuracoes:edit | `rotate` |
| POST | `/api/saas/webhooks/{id}/ping` | perm configuracoes:edit | `ping` |
| DELETE | `/api/saas/webhooks/{id}` | perm configuracoes:edit | `removeWebhook` |
| GET | `/api/saas/automations` | perm configuracoes:view | `automations` |
| POST | `/api/saas/automations` | perm configuracoes:edit | `createAutomation` |
| PUT | `/api/saas/automations/{id}` | perm configuracoes:edit | `updateAutomation` |
| DELETE | `/api/saas/automations/{id}` | perm configuracoes:edit | `removeAutomation` |
| GET | `/api/saas/deliveries` | perm configuracoes:view | `deliveries` |
| POST | `/api/saas/deliveries/{id}/retry` | perm configuracoes:edit | `retry` |
| GET | `/api/saas/health` | perm integracoes:view | `health` |
| GET | `/api/metrics` | `Bearer METRICS_TOKEN` (desligado sem a variável) | `metrics` |

### `PublicApiController`

| Método | Rota | Acesso | Handler |
|---|---|---|---|
| GET | `/api/v1/openapi.json` | público | `spec` |
| GET | `/api/v1/contacts` | chave de API, escopo `contatos:ler` | `listContacts` |
| GET | `/api/v1/contacts/{id}` | chave de API, escopo `contatos:ler` | `contact` |
| POST | `/api/v1/contacts` | chave de API, escopo `contatos:escrever` | `createContact` |
| GET | `/api/v1/processes` | chave de API, escopo `processos:ler` | `listProcesses` |
| GET | `/api/v1/processes/{id}` | chave de API, escopo `processos:ler` | `process` |
| GET | `/api/v1/cases` | chave de API, escopo `casos:ler` | `listCases` |
| GET | `/api/v1/deadlines` | chave de API, escopo `prazos:ler` | `listDeadlines` |
| GET | `/api/v1/tasks` | chave de API, escopo `tarefas:ler` | `listTasks` |
| POST | `/api/v1/tasks` | chave de API, escopo `tarefas:escrever` | `createTask` |
| GET | `/api/v1/finance/entries` | chave de API, escopo `financeiro:ler` | `listEntries` |

