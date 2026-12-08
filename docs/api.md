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
- **Valores monetários:** centavos inteiros (`…Cents`). **Datas:** ISO 8601; datas sem hora como `AAAA-MM-DD`.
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

