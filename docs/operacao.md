# Operação: implantação, configuração e backups

## Variáveis de ambiente (API)

| Variável | Obrigatória | Descrição |
|---|---|---|
| `DATABASE_URL` | sim | Conexão do papel `themis_app` (sem `BYPASSRLS`) |
| `DATABASE_OWNER_URL` | sim | Conexão do papel `themis_owner`, usada só por `prisma migrate deploy` |
| `REDIS_URL` | com worker | Fila de monitoramento |
| `APP_URL` | sim | URL pública da web (links de e-mail) |
| `SECRETS_KEY` | sim | 32 bytes em base64 (`openssl rand -base64 32`) — criptografa segredos MFA e de integrações. **Guarde com o backup**: sem ela, os segredos MFA ficam ilegíveis |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | sim | Envio de e-mails |
| `DATAJUD_API_KEY` | para DataJud | Chave pública vigente divulgada pelo CNJ. Sem ela, o conector fica “não configurado” |
| `DATAJUD_BASE_URL` | não | Padrão `https://api-publica.datajud.cnj.jus.br` |
| `ENABLE_WORKER` | não | `1` liga o agendador de monitoramento neste processo |
| `DATAJUD_SYNC_INTERVAL_HOURS`, `DATAJUD_RATE_PER_MIN` | não | Frequência (padrão 6 h) e limite de consultas |
| `TURNSTILE_SECRET_KEY` | recomendado | Antirrobô no cadastro |
| `RATE_LIMIT_PER_MIN` | não | Limite geral por IP (padrão 300) |
| `API_PORT` | não | Padrão 4000 |

Web: `API_INTERNAL_URL` (endereço interno da API). **É lido no build** (as regras de proxy ficam gravadas), então defina-o antes de `next build`/`docker build`.

## Banco de dados

1. Crie os papéis e o banco como em `infra/postgres/init.sh` (`themis_owner` dono do banco e do schema `public`; `themis_app` com `NOSUPERUSER NOBYPASSRLS`).
2. `pnpm db:migrate` (usa `DATABASE_OWNER_URL`). As migrações concedem os privilégios ao `themis_app`, ativam RLS e revogam `UPDATE/DELETE` do log de auditoria.
3. Em serviços gerenciados (RDS, Cloud SQL, Supabase etc.), confirme que o usuário da aplicação **não** é superusuário nem tem `BYPASSRLS`.

## Implantação

- **Docker Compose** (um servidor): `docker compose --env-file .env.docker up -d --build`. Coloque um proxy reverso com HTTPS (Caddy, Nginx, Traefik) na frente da porta 3000. A API só precisa ficar acessível pela rede interna.
- **Contêineres separados** (Kubernetes, ECS, Fly, Render): use `apps/api/Dockerfile` e `apps/web/Dockerfile`; contexto de build na raiz. O contêiner da API aplica migrações ao iniciar. Para várias réplicas da API, ligue `ENABLE_WORKER=1` em apenas uma (ou em um serviço dedicado com o mesmo contêiner).
- Atrás de proxy, a API confia no cabeçalho `X-Forwarded-For` do primeiro salto (`trust proxy`) para limites de taxa e auditoria de IP.
- Cookies recebem `Secure` quando `APP_URL` começa com `https://`.

## Backups e restauração (procedimento recomendado)

- PostgreSQL: backup completo diário com `pg_dump -Fc` (ou snapshots do serviço gerenciado) + WAL/PITR quando disponível; retenção mínima de 30 dias; cópia fora da região.
- Guarde `SECRETS_KEY` em cofre separado do backup do banco.
- Redis guarda só filas (reconstruídas pelo agendador); não é necessário em backup.
- Teste a restauração mensalmente: restaurar em banco novo, rodar `pnpm db:migrate`, subir a API e conferir `GET /api/audit/verify` de um escritório.
- Automação de backup e restauração pela própria aplicação (função 20.05): pendente.

## Observabilidade

- `GET /api/health` para verificação de vida.
- Cada requisição recebe `x-request-id` (repassado se vier do proxy) e é registrada com método, rota, status e duração. Erros 500 devolvem o `requestId` ao usuário e registram a pilha no servidor.
- Execuções do conector ficam em `ConnectorRun` e na tela de Integrações; a fila mantém jobs com falha para inspeção.
