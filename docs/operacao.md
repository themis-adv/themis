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
| `ENABLE_WORKER` | não | `1` liga os agendadores neste processo: monitoramento DataJud, captura DJEN, tarefas recorrentes, alertas de prazo, régua de cobrança (diária, 12h UTC), sincronização com ZapSign/Asaas (a cada 30 min) e, na fase 5, a fila `fase5`: entregas de automações e webhooks (30 s), alertas operacionais (15 min), relatórios agendados (minuto 5 de cada hora) e limpeza diária (exportações vencidas, sessões e tokens do portal, saídas de IA fora da retenção) |
| `DATAJUD_SYNC_INTERVAL_HOURS`, `DATAJUD_RATE_PER_MIN` | não | Frequência (padrão 6 h) e limite de consultas |
| `STORAGE_DIR` | sim | Pasta dos anexos (no Docker: volume `anexos` em `/data/storage`). **Inclua no backup** |
| `ATTACHMENT_MAX_MB` | não | Tamanho máximo por anexo e documento (padrão 20) |
| `CLAMAV_HOST`, `CLAMAV_PORT` | recomendado | Antivírus (clamd, porta padrão 3310). Sem ele, uploads ficam “não verificado” |
| `WEBHOOK_BASE_URL` | para ZapSign/Asaas | Endereço público (sem `/api`) que os provedores conseguem alcançar, ex.: `https://app.seuescritorio.com.br`; a URL do webhook fica `{base}/api/webhooks/{provedor}/{id}`. Padrão: `APP_URL` |
| `ZAPSIGN_URL`, `ZAPSIGN_SANDBOX_URL`, `ASAAS_URL`, `ASAAS_SANDBOX_URL` | não | Só para apontar a outro endereço (testes). Padrões: endereços oficiais de produção e sandbox |
| `DJEN_ENABLED` | não | `0` desliga a captura de publicações. A API do DJEN só responde a servidores **no Brasil** |
| `DJEN_BASE_URL`, `DJEN_CAPTURE_INTERVAL_HOURS`, `DJEN_RATE_PER_MIN` | não | Padrões: `https://comunicaapi.pje.jus.br`, 4 h, 10/min |
| `ANTHROPIC_API_KEY` | para IA | Chave da Claude API (console.anthropic.com). Sem ela, a triagem aparece como “não configurada” |
| `AI_MODEL`, `AI_ENABLED` | não | Modelo usado pela IA (triagem e funções do módulo 17); `AI_ENABLED=0` desliga a IA mesmo com chave. Cada escritório ainda pode desativar funções em Configurações › Inteligência artificial |
| `METRICS_TOKEN` | não | Liga `GET /api/metrics` (formato Prometheus) com `Authorization: Bearer <token>`. Sem ele, o endpoint fica desligado |
| `PLATFORM_ADMIN_EMAILS` | não | E-mails (separados por vírgula) do operador da plataforma, o único que troca o plano de um escritório (`PUT /api/platform/organizations/{id}/plan`) |
| `WEBHOOK_ALLOW_PRIVATE` | não | `1` permite webhooks de saída para endereços internos/privados. **Só para testes**: em produção deixe desligado (proteção contra SSRF) |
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

## Backups e restauração

Scripts em `infra/backup/` (bash; precisam de `pg_dump`/`pg_restore`, `openssl` e `tar`):

- `backup.sh` — `pg_dump -Fc` do banco + cópia de `STORAGE_DIR`, num único arquivo cifrado com AES-256-CBC e chave derivada da senha (PBKDF2, 200 000 iterações), mais a soma SHA-256. Nada fica em claro no disco ao final; arquivos mais velhos que `BACKUP_KEEP_DAYS` (padrão 30) são apagados.
  Variáveis: `DATABASE_OWNER_URL`, `STORAGE_DIR`, `BACKUP_DIR`, `BACKUP_PASSPHRASE` (obrigatória; guarde-a fora do servidor, junto com `SECRETS_KEY`).
- `restore-test.sh [arquivo]` — decifra o backup mais recente (ou o indicado), confere a soma, restaura num banco **temporário e isolado** (`themis_restore_test_*`, apagado ao final), confere tabelas, RLS e migrações e imprime o tempo gasto (RTO medido). Nunca toca no banco de produção; senha errada faz o teste falhar.
- Como as tabelas têm RLS forçado até para o dono, os scripts usam `PGOPTIONS="-c app.system=on"` e `pg_dump --enable-row-security` (o dump vê todos os escritórios).

Agendamento sugerido (cron do servidor): backup a cada hora ou a cada 6 h conforme o RPO desejado, cópia do arquivo cifrado para outra região/provedor, e `restore-test.sh` semanal com alerta se falhar. Exemplo:

```
15 */6 * * *  cd /opt/themis && infra/backup/backup.sh >> /var/log/themis-backup.log 2>&1
40 3 * * 0    cd /opt/themis && infra/backup/restore-test.sh >> /var/log/themis-restore.log 2>&1
```

- **RPO** (perda máxima): o intervalo entre backups (6 h no exemplo). Para menos, use o PITR/WAL do serviço gerenciado.
- **RTO** (tempo para voltar): o que `restore-test.sh` mede, mais subir a API. No ambiente de desenvolvimento, 86 tabelas restauraram em cerca de 1 s.
- Redis guarda só filas (reconstruídas pelo agendador); não precisa de backup.
- Depois de restaurar de verdade: `pnpm db:migrate`, subir a API e conferir `GET /api/audit/verify` de um escritório.

## Observabilidade

- `GET /api/health` para verificação de vida.
- Cada requisição recebe `x-request-id` (repassado se vier do proxy) e é registrada com método, rota, status e duração. Erros 500 devolvem o `requestId` ao usuário e registram a pilha no servidor.
- Execuções do conector ficam em `ConnectorRun` e na tela de Integrações; a fila mantém jobs com falha para inspeção.
- **Configurações › Saúde do sistema** mostra conectores (24 h), entregas de automações e webhooks, retornos de provedores pendentes, OABs, webhooks e, para administradores, as filas do Redis.
- `GET /api/metrics` (com `METRICS_TOKEN`) expõe contadores para Prometheus/Grafana: entregas pendentes e com falha, eventos não processados, erros de conector na última hora, filas e `redis_up`.
- A cada 15 min o worker avisa os administradores (notificação no sino) quando há entregas na fila de falhas, eventos de provedor parados há mais de 1 h ou muitos erros de conector.

## Conectar ZapSign e Asaas

As chaves **não** ficam em variáveis de ambiente: cada escritório conecta a própria conta em **Configurações › Integrações** (permissão `configuracoes:edit`).

1. Escolha o ambiente (sandbox para testar, produção para valer) e cole a chave da API: ZapSign — *Configurações › Integração › Token de API*; Asaas — *Integrações › Chave de API*.
2. O THEMIS testa a chave no provedor. Se funcionar, mostra **uma única vez** a URL do webhook e o token.
3. Cadastre o webhook no painel do provedor com essa URL e o token no cabeçalho indicado (`x-themis-webhook-token` na ZapSign; na Asaas, o campo “Token de autenticação”, enviado como `asaas-access-token`). Na Asaas, marque os eventos de cobrança (`PAYMENT_*`).
4. Para trocar a chave ou o token, conecte de novo (a credencial anterior é revogada). “Revogar” desliga a integração na hora.

> **Não verificado ao vivo:** os nomes de eventos da ZapSign e o cabeçalho de autenticação da Asaas seguem a documentação pública; os testes usam um servidor que imita os provedores. Faça um envio e uma cobrança de teste no **sandbox** antes de usar em produção e confira, na tela de integrações, que os eventos chegam como “processado”.

Integração com Google Drive (13.07): planejada, ainda não disponível.
