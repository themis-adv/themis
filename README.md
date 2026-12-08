# THEMIS — software jurídico

SaaS multi-escritório para advocacia, construído a partir do *Catálogo Funcional THEMIS* (20 módulos, 143 funções).
Esta entrega cobre a **fase 1** (fundação + núcleo: identidade e acesso, escritórios, perfis e equipes, auditoria, painel e busca, contatos, CRM e atendimentos, casos, processos e o conector real do DataJud) a **fase 3** (publicações com captura DJEN e triagem por IA, motor de prazos com calendário forense e dupla revisão, tarefas com Kanban, recorrências e fluxos, agenda com atas e exportação iCalendar) e a **fase 4** (documentos com versões imutáveis, modelos e compartilhamento com o cliente; contratos com fluxo de aprovação e assinatura pela ZapSign; financeiro com honorários, timesheet, faturas, cobranças pela Asaas, régua de cobrança e conciliação bancária) e a **fase 5** (portal do cliente com andamentos aprovados, envio de documentos, mensagens e links de acompanhamento; IA jurídica com fontes conferidas e governança de consumo; relatórios com exportação e envio agendado; encerramento com checklist; LGPD com pedidos de titulares e portabilidade; automações, webhooks assinados, API pública, saúde do sistema, planos e backups cifrados).

> **Integrações não verificadas ao vivo:** DataJud (sem chave neste ambiente), DJEN (a API só responde a servidores no Brasil), Claude API (sem `ANTHROPIC_API_KEY` neste ambiente; triagem e funções do módulo 17 testadas com modelo simulado), ZapSign e Asaas (APIs inacessíveis no ambiente de desenvolvimento; testadas contra servidor que imita os provedores). Todas mostram “não configurado”/falha real em vez de simular dados ou pagamentos. Antes de usar ZapSign e Asaas em produção, faça um teste no sandbox — veja [`docs/operacao.md`](docs/operacao.md#conectar-zapsign-e-asaas).

> Situação de cada função do catálogo: [`docs/matriz-requisitos.md`](docs/matriz-requisitos.md) — 116 implementadas, 21 parciais, 4 pendentes, 2 não suportadas (busca de processos por OAB e pesquisa de jurisprudência, por falta de provedor autorizado).

| Painel | Ficha do processo |
|---|---|
| ![Painel](docs/img-painel.png) | ![Processo](docs/img-processo.png) |

*Telas com os dados de demonstração (fictícios).*

## Stack

| Camada | Tecnologia |
|---|---|
| Web | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, fonte Inter |
| API | NestJS 11, Prisma 6, Zod 4 |
| Dados | PostgreSQL 16 com Row Level Security, Redis 7 + BullMQ |
| Segurança | Argon2id, TOTP, sessões opacas em cookie httpOnly, auditoria encadeada por hash |
| Integrações | DataJud (API Pública do CNJ), DJEN, Claude API, ZapSign, Asaas, ClamAV (opcional), SMTP, Cloudflare Turnstile (opcional) |

## Executar com Docker (recomendado)

Requisitos: Docker com Compose v2.

```bash
cp .env.docker.example .env.docker
```

Edite `.env.docker`: troque as senhas e preencha `SECRETS_KEY` com a saída de `openssl rand -base64 32`. Opcional: `DATAJUD_API_KEY`.

```bash
docker compose --env-file .env.docker up -d --build
```

- Aplicação: http://localhost:3000
- E-mails enviados (Mailpit): http://localhost:8025 — o link de confirmação do cadastro chega aqui.

Dados de demonstração (fictícios e identificados como tal), opcional:

```bash
docker compose --env-file .env.docker exec -e SEED_DEMO=1 api node -r ts-node/register/transpile-only prisma/seed.ts
```

Login de demonstração: `demo@themis.local` / `Demonstracao2026`.

## Executar sem Docker (desenvolvimento)

Requisitos: Node 22, pnpm 10, PostgreSQL 16, Redis 7 e um servidor SMTP de teste (por exemplo, Mailpit).

1. Crie os papéis e o banco (ajuste as senhas):

```bash
sudo -u postgres env POSTGRES_USER=postgres THEMIS_OWNER_PASSWORD=themis_owner THEMIS_APP_PASSWORD=themis_app sh infra/postgres/init.sh
```

2. Instale, configure e migre:

```bash
pnpm install
```

```bash
cp apps/api/.env.example apps/api/.env
```

Preencha `SECRETS_KEY` em `apps/api/.env` (`openssl rand -base64 32`).

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

3. Suba API (porta 4000) e web (porta 3000):

```bash
pnpm dev
```

## Testes

| Comando | O que cobre |
|---|---|
| `pnpm --filter @themis/api test` | 111 testes: unitários (CPF/CNPJ/CNJ, DataJud, DJEN, motor de prazos, auditoria, CSV, extratos) e de integração contra PostgreSQL real — autenticação e MFA, isolamento entre escritórios, RBAC, sigilo, auditoria, contatos, CRM, casos, processos, publicações, prazos, tarefas, agenda, IA, documentos, contratos com ZapSign, financeiro com Asaas, portal do cliente (isolamento entre clientes e escritórios), IA (citações conferidas, limites e governança), relatórios, encerramento, LGPD e portabilidade (provedores imitados por um servidor HTTP local com o formato das APIs, incluindo webhooks, repetição de eventos e falhas) |
| `pnpm --filter @themis/web build` | Compilação e checagem de tipos do front-end |
| `BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 pnpm --filter @themis/web e2e` | Fluxo completo no navegador (Playwright/Chromium): cadastro, confirmação por e-mail, login, contato, caso, judicialização, andamento, monitoramento, perfis, integrações, auditoria, publicações, prazos, tarefas, agenda, documentos, modelos e minutas, contrato, financeiro, horas, ficha do cliente, painel e, na fase 5, convite e acesso do cliente ao portal, andamento aprovado, mensagens, IA sem chave, checklist de encerramento, relatórios e configurações |

Os testes da API usam o banco `themis_test` (veja `apps/api/test/setup-env.ts`) e precisam rodar em série (`--runInBand`, já configurado).

## DataJud (CNJ)

O conector chama a API pública real (`POST https://api-publica.datajud.cnj.jus.br/api_publica_{tribunal}/_search`). É preciso definir `DATAJUD_API_KEY` com a chave pública vigente divulgada pelo CNJ. **Neste repositório ele ainda não foi verificado ao vivo**: a chave não foi configurada no ambiente de desenvolvimento. Sem a chave, consulta e monitoramento aparecem como “não configurado” e nada é simulado.

Limitações da fonte (exibidas na interface): não traz partes, não retorna processos em segredo de justiça, não permite busca por OAB e depende do envio dos tribunais.

## Documentação

- [Arquitetura](docs/arquitetura.md)
- [Segurança, RLS e autorização](docs/seguranca.md)
- [Contratos da API](docs/api.md)
- [Rotas e telas](docs/rotas.md)
- [Operação: variáveis, implantação e backups](docs/operacao.md)
- [Matriz de requisitos](docs/matriz-requisitos.md)
