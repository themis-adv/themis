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
| `ENABLE_WORKER` | não | `1` liga os agendadores neste processo: monitoramento DataJud, captura DJEN, tarefas recorrentes, alertas de prazo, régua de cobrança (diária, 12h UTC) e sincronização com ZapSign/Asaas (a cada 30 min) |
| `DATAJUD_SYNC_INTERVAL_HOURS`, `DATAJUD_RATE_PER_MIN` | não | Frequência (padrão 6 h) e limite de consultas |
| `STORAGE_DIR` | sim | Pasta dos anexos (no Docker: volume `anexos` em `/data/storage`). **Inclua no backup** |
| `ATTACHMENT_MAX_MB` | não | Tamanho máximo por anexo e documento (padrão 20) |
| `CLAMAV_HOST`, `CLAMAV_PORT` | recomendado | Antivírus (clamd, porta padrão 3310). Sem ele, uploads ficam “não verificado” |
| `WEBHOOK_BASE_URL` | para ZapSign/Asaas | Endereço público (sem `/api`) que os provedores conseguem alcançar, ex.: `https://app.seuescritorio.com.br`; a URL do webhook fica `{base}/api/webhooks/{provedor}/{id}`. Padrão: `APP_URL` |
| `ZAPSIGN_URL`, `ZAPSIGN_SANDBOX_URL`, `ASAAS_URL`, `ASAAS_SANDBOX_URL` | não | Só para apontar a outro endereço (testes). Padrões: endereços oficiais de produção e sandbox |
| `DJEN_ENABLED` | não | `0` desliga a captura de publicações. A API do DJEN só responde a servidores **no Brasil** |
| `DJEN_BASE_URL`, `DJEN_CAPTURE_INTERVAL_HOURS`, `DJEN_RATE_PER_MIN` | não | Padrões: `https://comunicaapi.pje.jus.br`, 4 h, 10/min |
| `ANTHROPIC_API_KEY` | para IA | Chave da Claude API (console.anthropic.com). Sem ela, a triagem aparece como “não configurada” |
| `AI_MODEL`, `AI_ENABLED` | não | Modelo usado na triagem; `AI_ENABLED=0` desliga a IA mesmo com chave |
| `ORG_TIMEZONE` | não | Padrão `America/Sao_Paulo` (prazos, alertas, recorrências) |
| `PUBLIC_API_URL` | não | Base pública usada no link iCalendar (padrão: `APP_URL`) |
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
- Anexos e documentos: copie `STORAGE_DIR` junto com o backup do banco (`Attachment` e `DocumentVersion` apontam para esses arquivos).
- Redis guarda só filas (reconstruídas pelo agendador); não é necessário em backup.
- Teste a restauração mensalmente: restaurar em banco novo, rodar `pnpm db:migrate`, subir a API e conferir `GET /api/audit/verify` de um escritório.
- Automação de backup e restauração pela própria aplicação (função 20.05): pendente.

## Observabilidade

- `GET /api/health` para verificação de vida.
- Cada requisição recebe `x-request-id` (repassado se vier do proxy) e é registrada com método, rota, status e duração. Erros 500 devolvem o `requestId` ao usuário e registram a pilha no servidor.
- Execuções do conector ficam em `ConnectorRun` e na tela de Integrações; a fila mantém jobs com falha para inspeção.

## Conectar ZapSign e Asaas

As chaves **não** ficam em variáveis de ambiente: cada escritório conecta a própria conta em **Configurações › Integrações** (permissão `configuracoes:edit`).

1. Escolha o ambiente (sandbox para testar, produção para valer) e cole a chave da API: ZapSign — *Configurações › Integração › Token de API*; Asaas — *Integrações › Chave de API*.
2. O THEMIS testa a chave no provedor. Se funcionar, mostra **uma única vez** a URL do webhook e o token.
3. Cadastre o webhook no painel do provedor com essa URL e o token no cabeçalho indicado (`x-themis-webhook-token` na ZapSign; na Asaas, o campo “Token de autenticação”, enviado como `asaas-access-token`). Na Asaas, marque os eventos de cobrança (`PAYMENT_*`).
4. Para trocar a chave ou o token, conecte de novo (a credencial anterior é revogada). “Revogar” desliga a integração na hora.

> **Não verificado ao vivo:** os nomes de eventos da ZapSign e o cabeçalho de autenticação da Asaas seguem a documentação pública; os testes usam um servidor que imita os provedores. Faça um envio e uma cobrança de teste no **sandbox** antes de usar em produção e confira, na tela de integrações, que os eventos chegam como “processado”.

Integração com Google Drive (13.07): planejada, ainda não disponível.
