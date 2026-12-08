# THEMIS — software jurídico

SaaS multi-escritório para advocacia, construído a partir do *Catálogo Funcional THEMIS* (20 módulos, 143 funções).
Esta entrega cobre a **fase 1** (fundação + núcleo: identidade e acesso, escritórios, perfis e equipes, auditoria, painel e busca, contatos, CRM e atendimentos, casos, processos e o conector real do DataJud) e a **fase 3** (publicações com captura DJEN e triagem por IA, motor de prazos com calendário forense e dupla revisão, tarefas com Kanban, recorrências e fluxos, agenda com atas e exportação iCalendar).

> **Integrações não verificadas ao vivo:** DataJud (sem chave neste ambiente), DJEN (a API só responde a servidores no Brasil) e Claude API (sem `ANTHROPIC_API_KEY` neste ambiente). Todas mostram “não configurado”/falha real em vez de simular dados.

> Situação de cada função do catálogo: [`docs/matriz-requisitos.md`](docs/matriz-requisitos.md) — 70 implementadas, 25 parciais, 47 pendentes, 1 não suportada.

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
| Integrações | DataJud (API Pública do CNJ), SMTP, Cloudflare Turnstile (opcional) |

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
| `pnpm --filter @themis/api test` | 39 testes: unitários (CPF/CNPJ/CNJ, normalização DataJud, auditoria, CSV) e de integração contra PostgreSQL real — autenticação e MFA, isolamento entre escritórios, RBAC, sigilo, auditoria (adulteração e integridade), contatos, CRM, casos, processos, conector DataJud com respostas no formato oficial |
| `pnpm --filter @themis/web build` | Compilação e checagem de tipos do front-end |
| `BASE_URL=http://localhost:3000 MAILPIT_URL=http://localhost:8025 pnpm --filter @themis/web e2e` | Fluxo completo no navegador (Playwright/Chromium): cadastro, confirmação por e-mail, login, contato, caso, judicialização, andamento, monitoramento, perfis, integrações, auditoria, busca |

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
