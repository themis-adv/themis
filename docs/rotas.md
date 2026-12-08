# Rotas e telas (web)

Todas as telas autenticadas usam a mesma estrutura: menu lateral por permissão, busca global (`Ctrl+K`), menu “+ Novo”, notificações e menu do usuário. Itens sem permissão não aparecem; acesso direto à URL responde com a mensagem de permissão da API.

## Públicas

| Rota | Tela | Funções |
|---|---|---|
| `/` | Apresentação do produto com status disponível/beta/planejado | 01.01 |
| `/criar-conta` | Cadastro (nome, escritório, e-mail, senha, termos) | 01.02 |
| `/verificar-email?token=` | Confirmação do e-mail e criação do escritório | 01.02 |
| `/entrar`, `/entrar/verificacao` | Login e segunda etapa (TOTP) | 01.03 |
| `/recuperar-senha`, `/redefinir-senha?token=` | Recuperação de acesso | 01.03 |
| `/convite?token=` | Aceite de convite (conta nova ou existente) | 03.01 |
| `/escritorios` | Escolha do escritório ativo | 01.04 |
| `/compartilhado/{token}` | Documentos compartilhados com o cliente: baixar e, se permitido, enviar arquivo (link com expiração, `noindex`) | 13.06 |
| `/acompanhamento/{token}` | Visão restrita de um processo/caso: só as seções escolhidas pelo escritório, até a validade | 16.02 |

## Portal do cliente

Sessão própria do cliente (não é a da equipe). Navegação própria, sem nada interno do escritório.

| Rota | Tela | Funções |
|---|---|---|
| `/portal/entrar` | Login do cliente (escolha do escritório quando o e-mail tem conta em mais de um) | 16.01 |
| `/portal/convite?token=` | Criar senha pelo convite ou pela recuperação | 16.01 |
| `/portal/recuperar` | Pedir link de nova senha | 16.01 |
| `/portal` | Início: processos liberados, últimas atualizações, mensagens e pedidos pendentes | 16.01, 16.03 |
| `/portal/processos/{id}` | Andamentos publicados, próximas audiências/perícias e documentos liberados | 16.03 |
| `/portal/documentos` | Documentos visíveis ao cliente | 16.01 |
| `/portal/pedidos` | Documentos pedidos pelo escritório e envio de arquivo | 16.04 |
| `/portal/mensagens` | Conversa com o escritório | 16.05 |
| `/portal/financeiro` | Contratos a assinar (link ZapSign do próprio cliente) e cobranças em aberto (Asaas) | 16.06 |

## Autenticadas

| Rota | Tela | Permissão | Funções |
|---|---|---|---|
| `/onboarding` | Implantação guiada | configuracoes:edit | 01.05 |
| `/painel` | Cards por papel, central de urgências, implantação | dashboard:view | 02.01, 02.02 |
| `/perfil` | Preferências, senha, MFA, sessões | — | 01.03, 01.07 |
| `/contatos` | Lista com filtros, vistas salvas, exportação | contatos:view | 04.01, 02.04, 04.06 |
| `/contatos/novo`, `/contatos/{id}/editar` | Cadastro PF/PJ | contatos:create/edit | 04.01 |
| `/contatos/{id}` | Ficha 360º (inclui documentos, contratos e financeiro do cliente) | contatos:view | 04.02, 04.03 |
| `/contatos/duplicados` | Sugestões e mesclagem | contatos:edit | 04.04 |
| `/contatos/importar` | Importação em 3 etapas | contatos:create | 04.06 |
| `/crm` | Funil de leads (Kanban) | crm:view | 05.01, 05.02 |
| `/crm/leads/{id}` | Ficha do lead, atendimentos, propostas, conversão | crm:view | 05.03–05.05 |
| `/crm/atendimentos` | Agenda de atendimentos | crm:view | 05.03 |
| `/crm/relatorio` | Conversão por origem e coorte | crm:view | 05.07, 18.03 |
| `/casos` | Lista e Kanban | casos:view | 06.03 |
| `/casos/novo` | Novo caso | casos:create | 06.01 |
| `/casos/{id}` | Pasta digital, status, judicialização, partes, acesso | casos:view | 06.02, 06.04–06.06 |
| `/processos` | Lista com filtros e vistas | processos:view | 07.07 |
| `/processos/novo` | Consulta DataJud com prévia ou cadastro manual | processos:create | 07.01, 07.02 |
| `/processos/{id}` | Ficha completa | processos:view | 07.04–07.10, 08.04 |
| `/publicacoes` | Caixa de entrada com abas (não tratadas, não lidas, minhas, status) e registro manual | publicacoes:view | 09.02, 09.07 |
| `/publicacoes/{id}` | Texto original, observações separadas, vínculo, relação, providências, triagem por IA | publicacoes:view | 09.03–09.08 |
| `/prazos` | Lista com urgência, data validada × calculada, prazo interno | prazos:view | 10.01, 10.06 |
| `/prazos/novo` | Cadastro com prévia do cálculo (aceita pré-preenchimento da publicação/IA) | prazos:create | 10.01, 10.02, 10.04 |
| `/prazos/{id}` | Datas, memória de cálculo, validação, revisão, protocolo, versões, anexos | prazos:view | 10.02–10.09 |
| `/tarefas` | Minhas, Kanban, todas, atrasadas, carga de trabalho, modelos de fluxo, recorrentes | tarefas:view | 11.01–11.09 |
| `/tarefas/{id}` | Checklist com itens críticos, comentários com menções, aprovação, reatribuição, anexos | tarefas:view | 11.02, 11.04, 11.05, 11.08 |
| `/agenda` | Dia, semana, mês e lista com camadas de prazos e tarefas; conflitos; ata e encaminhamentos; link iCalendar | agenda:view | 12.01–12.04, 12.06 |
| `/documentos` | Biblioteca (pastas, busca, envio), minutas em revisão, modelos e links compartilhados | documentos:view | 13.01–13.06 |
| `/documentos/{id}` | Pré-visualização, versões com hash, restaurar, nova versão, editor de minuta, revisão, exportar DOCX/PDF, compartilhar | documentos:view | 13.03, 13.05, 13.06 |
| `/documentos/nova-minuta` | Gerar minuta a partir de modelo com conferência das variáveis | documentos:create | 13.04, 13.05 |
| `/documentos/modelos/novo`, `/documentos/modelos/{id}` | Editor de modelo com variáveis e importação de DOCX | documentos:approve | 13.04 |
| `/contratos` | Lista com situação | contratos:view | 14.01, 14.02 |
| `/contratos/novo` | Novo contrato, procuração, aditivo ou distrato (`?pai=&tipo=`) | contratos:create | 14.01, 14.06 |
| `/contratos/{id}` | Fluxo com etapas, envio para assinatura (ZapSign), lembrete, cancelamento, assinatura manual, parcelas | contratos:view | 14.02–14.06 |
| `/financeiro` | Visão geral, lançamentos, honorários, faturas, conciliação, régua e configurações | financeiro:view | 15.01–15.03, 15.05–15.11 |
| `/financeiro/lancamentos/{id}` | Baixa, cobrança Asaas, estorno, reembolso, cancelamento e comprovantes | financeiro:view | 15.02, 15.06, 15.07 |
| `/horas` | Cronômetro, lançamento manual, envio e aprovação | timesheet:view | 15.04 |
| `/configuracoes/oabs` | OABs monitoradas, cobertura real e captura manual | publicacoes:view (edição: configuracoes:edit) | 09.01 |
| `/configuracoes/calendario` | Calendário forense: entradas, importação CSV, datas móveis, aprovação | prazos:view (aprovação: prazos:approve + configuracoes:edit) | 10.03 |
| `/configuracoes/escritorio` | Dados institucionais e versões | configuracoes:view | 01.06 |
| `/configuracoes/membros` | Membros, convites, equipes, transferência | equipe:view | 03.01, 03.04 |
| `/configuracoes/perfis` | Matriz de permissões | papeis:view | 03.02 |
| `/configuracoes/integracoes` | Catálogo de conectores e execuções; conexão ZapSign/Asaas com teste, rotação e revogação | integracoes:view (conectar: configuracoes:edit) | 08.01, 08.06, 14.03, 15.08 |
| `/configuracoes/auditoria` | Trilha e verificação de integridade | auditoria:view | 03.05 |
| `/processos/{id}` › Portal do cliente / IA, `/casos/{id}` › idem | Andamentos para o cliente e links de acompanhamento; resumo com fontes, detecção de prazos, explicação ao cliente, primeira versão de peça e perguntas | portal:view; ia:create | 16.02, 16.03, 17.01–17.04, 17.07 |
| botão **Encerrar** / **Concluir caso** / **Arquivar** | Checklist de encerramento com confirmações e exceções justificadas | processos:edit / casos:edit | 19.01–19.03 |
| `/portal-cliente` | Contas de clientes (convite, liberações, suspensão), pedidos de documentos, mensagens por canal e modelos | portal:view | 16.01, 16.04, 16.05 |
| `/relatorios` | Gerar, exportar (CSV/XLSX/PDF), exportações recentes e envios agendados | relatorios:view (exportar: relatorios:export) | 18.01–18.06 |
| `/relatorios/exportacoes/{id}` | Destino do link do e-mail agendado (download exige login) | relatorios:view | 18.06 |
| `/configuracoes/encerramento` | Itens manuais do checklist de encerramento | configuracoes:view | 19.01 |
| `/configuracoes/ia` | Consumo, políticas (funções, retenção, envio de documentos) e registro de uso da IA | configuracoes:view | 17.08 |
| `/configuracoes/automacoes` | Regras “quando → então” e entregas com reprocessamento | configuracoes:view | 20.03 |
| `/configuracoes/api` | Chaves da API pública e webhooks assinados | configuracoes:view | 20.02, 20.08 |
| `/configuracoes/lgpd` | Registros (finalidades, suboperadores, retenção, incidentes), pedidos de titulares e portabilidade | lgpd:view | 19.05, 19.06, 20.07 |
| `/configuracoes/saude` | Conectores, filas, webhooks e provedores | integracoes:view | 20.04 |
| `/configuracoes/plano` | Plano atual, uso e limites | configuracoes:view | 20.06 |
