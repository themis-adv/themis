# Segurança e políticas de acesso

## Isolamento entre escritórios (RLS)

Migração `apps/api/prisma/migrations/20261207230500_rls/migration.sql`. Resumo:

```sql
CREATE FUNCTION themis_org()    RETURNS uuid    AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
CREATE FUNCTION themis_user()   RETURNS uuid    AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE FUNCTION themis_system() RETURNS boolean AS $$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$;

-- Para cada tabela de negócio:
ALTER TABLE "<t>" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "<t>" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "<t>"
  USING      (themis_system() OR "organizationId" = themis_org())
  WITH CHECK (themis_system() OR "organizationId" = themis_org());

-- Auditoria: somente leitura e inserção para a aplicação
REVOKE UPDATE, DELETE, TRUNCATE ON "AuditLog" FROM themis_app;
```

- Sem contexto definido, **nenhuma linha** de tabela de negócio é visível (negado por padrão).
- `Organization` e `Membership` têm políticas próprias: o usuário vê os escritórios dos quais é membro.
- `app.system = 'on'` só é usado em fluxos controlados de autenticação (criação do escritório na confirmação de e-mail, aceite de convite, leitura das associações do usuário em `/auth/me`).
- Toda tabela nova precisa de RLS na **mesma migração** em que é criada.
- Teste: `apps/api/test/e2e/org.spec.ts` → “isolamento entre escritórios”. No ambiente Docker também foi conferido direto no banco: o papel `themis_app` sem contexto lê 0 linhas e não consegue apagar registros de auditoria.

## Autenticação

| Item | Implementação |
|---|---|
| Senha | Argon2id (`@node-rs/argon2`), mínimo 10 caracteres com letras e números |
| Bloqueio | 5 falhas → 15 min; mensagens não revelam se o e-mail existe |
| MFA | TOTP (RFC 6238), janela ±1, código não reutilizável (`mfaLastStep`), segredo criptografado com AES-256-GCM |
| Sessão | Token aleatório de 256 bits, cookie httpOnly, hash SHA-256 no banco, validade de 14 dias e expiração por inatividade de 12 h |
| Revogação | Logout, “sair das outras sessões” e troca/redefinição de senha encerram sessões; a suspensão de um membro tira o escritório das sessões dele na hora (a próxima requisição já é negada) |
| Tokens de e-mail | Uso único, hash no banco, expiração (verificação 24 h, redefinição 30 min, convite 7 dias) |
| Antirrobô | Cloudflare Turnstile no cadastro quando `TURNSTILE_SECRET_KEY` existe; limites de taxa por IP em todas as rotas públicas |
| CSRF | Cabeçalho obrigatório `x-themis-csrf` em mutações + SameSite=Lax |
| Cabeçalhos | API: `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, CSP `default-src 'none'`; Web: `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` |

## Autorização

1. **Perfil (RBAC):** matriz módulo × ação (`view`, `create`, `edit`, `delete`, `approve`, `export`), negada por padrão. Perfis padrão: Administrador, Gestor, Advogado, Auxiliar, Financeiro. O Administrador é imutável e sempre resta ao menos um ativo.
2. **Registro:** `common/visibility.ts` monta o filtro de casos/processos visíveis:
   - `PUBLIC` — todos com permissão no módulo;
   - `PRIVATE` — responsável + concessões (`AccessGrant`);
   - `TEAM` — membros da equipe + concessões;
   - **segredo de justiça** — responsável, administradores e concessões, independentemente da visibilidade.
   O mesmo filtro é usado em listas, fichas, busca global, painel e contagens; registro invisível responde `404`.
3. **Campos sensíveis:** notas confidenciais de atendimento só para autor e administradores; alterar sigilo/acesso de processo só para responsável ou administrador.

## Fase 3 — controles específicos

- **Herança de visibilidade:** prazos, tarefas, publicações, compromissos e anexos ligados a processo/caso usam o mesmo filtro de visibilidade (`common/scope.ts`). Menções, participantes e responsáveis só podem ser pessoas que enxergam o processo/caso.
- **Fluxos em modo sistema** (workers) filtram explicitamente por `organizationId` — inclusive o calendário forense —, sem depender só do RLS.
- **Anexos:** tipo conferido pela assinatura do arquivo e pela extensão; nome aleatório no disco (`0600`); caminho protegido contra *path traversal*; download com `Content-Disposition: attachment` e `nosniff`, sempre passando pela checagem de permissão.
- **Feed iCalendar:** token aleatório de 256 bits; só o SHA-256 fica no banco; revogável; somente leitura; detalhes de processos em segredo de justiça não aparecem no feed.
- **IA:** o texto da publicação é tratado como dado (instrução explícita no prompt para ignorar comandos dentro dele); a pessoa é avisada de que o texto vai para a Anthropic antes de enviar; saída estruturada validada por esquema; nenhuma ação automática a partir da sugestão.
- **Dupla revisão:** o responsável por um prazo não pode aprovar a própria peça; aprovar ou revogar o calendário forense exige `prazos:approve` **e** `configuracoes:edit`.
- **Protocolo:** o sistema nunca declara que protocolou; apenas registra o que a pessoa informou, com autor, horário e comprovante.

## Fase 4 — controles específicos

- **Documentos:** versões nunca são sobrescritas; prova não perde versões. Tipo conferido pelo conteúdo; antivírus ClamAV quando `CLAMAV_HOST` existe — sem ele, o arquivo é marcado “não verificado”, nunca “limpo”. O texto extraído para busca não sai nas respostas, e a busca respeita sigilo e visibilidade herdada do caso/processo.
- **Pré-visualização:** HTML de minutas e modelos passa por lista de tags permitidas no servidor; variáveis de modelo são escapadas como texto. PDFs abrem por blob na própria origem, sem incorporar sites externos.
- **Links de compartilhamento:** token de 256 bits mostrado uma vez (só o hash no banco), expiração obrigatória, documentos escolhidos um a um, revogação imediata, limite de taxa e registro de cada acesso; página pública com `noindex`.
- **Credenciais de provedores:** chave criptografada com AES-256-GCM (`SECRETS_KEY`), exibida só pelos 4 últimos caracteres; testada antes de ativar; reconectar gira chave e token de webhook; revogar desativa na hora.
- **Webhooks:** sem sessão nem CSRF, mas exigem o token da credencial no cabeçalho, comparado em tempo constante; o corpo é gravado antes de ser aplicado e eventos repetidos são ignorados. O status de assinatura e de cobrança só muda pelo provedor (webhook ou consulta); com cobrança ativa, a baixa manual do lançamento é bloqueada para evitar recebimento em dobro.
- **Financeiro:** valores em `DECIMAL`, aritmética em centavos inteiros; movimentos só por inserção; conciliação, estornos, baixas e envio de régua auditados.
- **Segregação:** aprovar minuta exige outra pessoa; gerar contas a receber a partir do contrato exige permissão no financeiro; honorário de êxito exige confirmação explícita do evento.

## Auditoria

- Cada registro guarda `prevHash` e `hash = SHA-256(JSON canônico de [prevHash, escritório, autor, ação, entidade, id, mudanças, data])`, com bloqueio consultivo por escritório para manter a ordem.
- Campos sensíveis (senha, token, segredo, documento, CPF/CNPJ, MFA) são mascarados antes de gravar.
- `GET /api/audit/verify` percorre a cadeia e aponta o primeiro registro inconsistente. Testes cobrem adulteração e tentativa de alteração pela aplicação.

## Dados e LGPD (estado atual)

- Exportação de contatos neutraliza fórmulas (`=`, `+`, `-`, `@`) para evitar injeção em planilhas.
- Campo de base legal/consentimento no contato.
- Pendentes: exportação e exclusão a pedido do titular, política de retenção (funções 19.05, 19.06, 20.07).
