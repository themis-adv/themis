# Matriz de requisitos — implementado × pendente

Base: *Catálogo Funcional THEMIS*, edição 1.0 (20 módulos, 143 funções). Situação do código nesta entrega (fases 1, 3, 4 e 5: fundação, núcleo, publicações, prazos, tarefas, agenda, documentos, contratos, financeiro, portal do cliente, IA, relatórios, encerramento/LGPD e administração SaaS).

Legenda: ✅ implementado e coberto por testes · 🟡 parcial (o que falta está descrito) · ⏳ pendente (fase indicada) · 🚫 não suportado por falta de provedor autorizado.

Fases entregues: **1** — fundação e núcleo (01–08); **3** — publicações, prazos, tarefas e agenda (09–12); **4** — documentos, contratos e financeiro (13–15); **5** — portal do cliente, IA, relatórios, encerramento/LGPD e administração SaaS (16–20). Próximo passo sugerido: verificação ao vivo das integrações com chaves reais (DataJud, DJEN em servidor no Brasil, Claude, ZapSign, Asaas) e as pendências listadas abaixo.

## Resumo

| Situação | Funções |
|---|---|
| ✅ Implementado | 116 |
| 🟡 Parcial | 21 |
| ⏳ Pendente | 4 |
| 🚫 Não suportado | 2 |
| **Total** | **143** |

### Integrações reais — estado honesto

- **DataJud (CNJ):** conector implementado contra a API pública real (`POST /api_publica_{tribunal}/_search`, cabeçalho `Authorization: APIKey …`). Testado com respostas gravadas no formato oficial; **não verificado ao vivo** porque a chave pública não foi configurada neste ambiente. Com `DATAJUD_API_KEY` definida, consulta, importação e monitoramento passam a funcionar sem mudança de código.
- **DJEN (publicações por OAB):** conector implementado contra a API pública de comunicações processuais (`comunicaapi.pje.jus.br`), testado com respostas no formato esperado. **Não verificado ao vivo:** a API bloqueia acessos de fora do Brasil, e o ambiente de desenvolvimento está fora do país. Em servidor no Brasil, a captura funciona sem mudança de código; os nomes de campos são lidos de forma defensiva e itens fora do formato são contados e ignorados (nunca inventados).
- **Claude API (triagem de publicações e funções do módulo 17):** implementada com o SDK oficial e saída estruturada, com citações conferidas e proteção contra instruções embutidas nas fontes; testada com modelo simulado. **Não verificada ao vivo** porque a chave não foi configurada neste ambiente. Com `ANTHROPIC_API_KEY`, funciona sem mudança de código.
- **Agenda externa:** exportação iCalendar real (somente leitura). Sincronização bidirecional com Google/Outlook não implementada.
- **ZapSign (assinatura eletrônica):** conector real (criação de documento, consulta, lembrete, cancelamento, download do PDF assinado) e webhook autenticado por token. Testado contra um servidor que imita a API; **não verificado ao vivo** porque a API da ZapSign não estava acessível no ambiente de desenvolvimento. Os nomes dos eventos de webhook seguem a documentação pública e não foram conferidos com uma conta real. Cada escritório conecta a própria chave (sandbox ou produção).
- **Asaas (boleto, Pix, cartão):** conector real (cliente, cobrança, consulta, cancelamento, estorno) e webhook autenticado pelo cabeçalho `asaas-access-token`, sempre reconsultando a cobrança na API antes de dar baixa. Mesma situação: testado com servidor simulado, **não verificado ao vivo**. Nenhum pagamento é simulado: sem conta conectada, a emissão falha com a orientação.
- **Antivírus (ClamAV):** protocolo `INSTREAM` real quando `CLAMAV_HOST` existe; sem ele, arquivos ficam “não verificado”.
- **Google Drive:** planejado (13.07), não implementado.
- **Domicílio Judicial Eletrônico, busca de processos por OAB, credenciais de tribunal, NFS-e, SMS/WhatsApp, transcrição de áudio, base de jurisprudência, cobrança da assinatura do THEMIS:** não há conector; o sistema informa isso em vez de simular.
- **E-mail:** SMTP real (Mailpit no ambiente local).

## 01 — Identidade, entrada e configuração

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 01.01 | Página pública e apresentação do produto | ✅ Implementado | Página pública com status disponível/beta/planejado por módulo; sem preços nem integrações inexistentes. | `/` |
| 01.02 | Criação de conta e validação de e-mail | ✅ Implementado | E-mail normalizado e único, link de uso único com expiração (24 h), termos obrigatórios, Turnstile quando configurado + rate limit, eventos auditados. | `/criar-conta`, `/verificar-email` |
| 01.03 | Login, logout e recuperação de acesso | ✅ Implementado | Argon2id, MFA TOTP com proteção contra reutilização, bloqueio após 5 falhas, sessões listáveis/revogáveis, recuperação por link único, mensagens genéricas, cookie httpOnly + CSRF. | `/entrar`, `/recuperar-senha`, `/perfil` |
| 01.04 | Escolha de organização e perfil | ✅ Implementado | Seleção de escritório ativo; permissões e contexto RLS trocam imediatamente. | `/escritorios` |
| 01.05 | Onboarding guiado | ✅ Implementado | Onboarding em etapas com progresso salvo, pular e retomar; checklist no painel. | `/onboarding` |
| 01.06 | Cadastro institucional e marca | 🟡 Parcial | Dados, CNPJ validado, endereço, contatos, rodapé/assinatura, versões. Falta upload de logotipo (só URL). | `/configuracoes/escritorio` |
| 01.07 | Preferências de usuário, fuso e acessibilidade | ✅ Implementado | Fuso, formato de data, tema claro/escuro, densidade, preferências de notificação; foco visível, rótulos e navegação por teclado. | `/perfil` |

## 02 — Navegação, dashboard e busca

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 02.01 | Dashboard por papel | ✅ Implementado | Cards conforme permissões do papel; módulos futuros ficam ocultos e listados como “próximas fases”. | `/painel` |
| 02.02 | Central de urgências e alertas | 🟡 Parcial | Falhas de integração, atendimentos em 24 h, ações de lead atrasadas e aniversários, com severidade/motivo/ação. Prazos, publicações, tarefas e audiências: fase 3. | `/painel` |
| 02.03 | Busca global por entidade | ✅ Implementado | Busca global (Ctrl+K) em contatos, leads, casos e processos respeitando sigilo e permissões. | todas as telas |
| 02.04 | Filtros salvos e vistas pessoais | ✅ Implementado | Vistas salvas por usuário em contatos, leads, atendimentos, casos e processos. | listas |
| 02.05 | Ações rápidas e notificações | 🟡 Parcial | Menu “+ Novo” e central de notificações in-app com deduplicação. E-mail/push de notificações e resumo diário: pendentes. | barra superior |

## 03 — Usuários, equipes e autorização

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 03.01 | Convites e gestão de membros | ✅ Implementado | Convite por e-mail com expiração, revogação, aceite por conta nova ou existente, suspensão com revogação imediata de sessões, limite de usuários. | `/configuracoes/membros` |
| 03.02 | Perfis de acesso (RBAC) | ✅ Implementado | Matriz módulo × ação, negado por padrão; perfil Administrador protegido; ao menos um admin ativo. | `/configuracoes/perfis` |
| 03.03 | Processos públicos, privados e por equipe | ✅ Implementado | Visibilidade pública interna, privada (responsável + concessões) e por equipe em casos e processos; vale para ficha, lista, busca e painel. | fichas de caso/processo |
| 03.04 | Organização em equipes e substituições | 🟡 Parcial | Equipes com líder, substituto e membros; transferência de responsabilidades com simulação. Substituição automática por período de ausência: pendente. | `/configuracoes/membros` |
| 03.05 | Auditoria e histórico de mudanças | ✅ Implementado | Log encadeado por hash (SHA-256), mascaramento de dados sensíveis, sem UPDATE/DELETE para a aplicação, verificação de integridade na tela. | `/configuracoes/auditoria` |

## 04 — Clientes, contatos e relacionamento

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 04.01 | Cadastro pessoa física e jurídica | ✅ Implementado | PF/PJ com CPF/CNPJ validados e únicos por escritório, endereço, representante, consentimento. | `/contatos/novo` |
| 04.02 | Contatos com múltiplos papéis | ✅ Implementado | Mesmo contato como cliente, parte contrária, testemunha etc. em casos e processos, com histórico de participação. | fichas |
| 04.03 | Ficha 360º do cliente | 🟡 Parcial | Ficha 360º com casos, processos, atendimentos, leads, documentos, contratos, lançamentos financeiros e histórico. Mensagens ao cliente: com o portal (fase 5). | `/contatos/{id}` |
| 04.04 | Deduplicação e mesclagem de contatos | ✅ Implementado | Sugestão por e-mail/telefone/nome, mesclagem que move vínculos e auditoria, desfazer. | `/contatos/duplicados` |
| 04.05 | Lembretes e dados relevantes | 🟡 Parcial | Lembrete de aniversário na central de urgências. Outros lembretes por contato: pendentes (dependem de tarefas, fase 3). | ficha do contato |
| 04.06 | Importar e exportar contatos | ✅ Implementado | Importação CSV/XLSX em 3 etapas (mapeamento, prévia com erros por linha, confirmação idempotente); exportação CSV com neutralização de fórmulas. | `/contatos/importar` |

## 05 — CRM, captação ética e atendimentos

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 05.01 | Cadastro de lead/oportunidade | ✅ Implementado | Lead com origem, área, relato, responsável e próxima ação. | `/crm` |
| 05.02 | Funil comercial Kanban | ✅ Implementado | Funil em colunas com transições válidas; “perdido” exige motivo; “contratado” só por conversão. | `/crm` |
| 05.03 | Atendimento e consulta jurídica | ✅ Implementado | Atendimento presencial/vídeo/telefone, pago exige valor, notas confidenciais visíveis só ao autor/admin. Cobrança do atendimento: lançar no financeiro e emitir pela Asaas (sem geração automática a partir do atendimento). | `/crm/atendimentos` |
| 05.04 | Propostas de honorários | 🟡 Parcial | Propostas versionadas (anterior vira “substituída”), status e aviso de que proposta aceita não substitui contrato. Geração de PDF e envio: pendentes. | ficha do lead |
| 05.05 | Conversão de atendimento em caso | ✅ Implementado | Conversão reaproveita o contato (sem duplicar), cria caso numerado e mantém o vínculo de origem. | ficha do lead |
| 05.06 | Perfil profissional e comunidade | ⏳ Pendente | Perfil profissional público e comunidade: fora das fases 1–5; exige revisão ética/OAB de publicidade antes de construir. | — |
| 05.07 | Indicação e origem de contratação | ✅ Implementado | Origem e detalhe da indicação no lead; relatório de conversão por origem e coorte. | `/crm/relatorio` |

## 06 — Casos jurídicos extrajudiciais

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 06.01 | Criar caso extrajudicial | ✅ Implementado | Caso com cliente, área, objetivo, responsável, acesso, equipe e etiquetas; número interno sequencial por escritório. | `/casos/novo` |
| 06.02 | Pasta digital do caso | 🟡 Parcial | Pasta digital com resumo, partes, processos, atendimentos, acesso e histórico. Atividades, documentos e honorários: abas de fase futura. | `/casos/{id}` |
| 06.03 | Casos em Kanban e etiquetas | ✅ Implementado | Visão Kanban por status e etiquetas; mudança de status só pela ficha (exige motivo). | `/casos?vista=kanban` |
| 06.04 | Converter caso em processo | ✅ Implementado | Judicialização cria processo vinculado, preserva histórico e inclui o cliente como parte. | `/casos/{id}` |
| 06.05 | Vários processos no mesmo caso | ✅ Implementado | Vários processos por caso, com principal e associados. | `/casos/{id}` |
| 06.06 | Suspender, concluir, arquivar e reativar | ✅ Implementado | Máquina de estados com motivo obrigatório, resumo final, lista de pendências e reabertura auditada. | `/casos/{id}` |

## 07 — Cadastro e organização de processos

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 07.01 | Cadastro manual de processo | ✅ Implementado | Cadastro manual com validação do dígito verificador CNJ (módulo 97), exceção para números fora do padrão, bloqueio de duplicidade. | `/processos/novo` |
| 07.02 | Busca pelo número CNJ | ✅ Implementado | Consulta real à API Pública do DataJud com prévia (nada gravado até confirmar) e importação de movimentos. **Não verificado ao vivo neste ambiente: falta a chave `DATAJUD_API_KEY`.** Sem chave, a tela informa “não configurado”. | `/processos/novo` |
| 07.03 | Busca por OAB e em lote | 🚫 Não suportado | Busca por OAB: nenhum provedor autorizado integrado e o DataJud público não oferece — a API responde `supported:false` e a tela explica. Importação em lote por lista de CNJ: pendente. | — |
| 07.04 | Partes, advogados e polos | ✅ Implementado | Partes com papel, polo, cliente; encerramento de participação mantém histórico; bloqueio de cliente × parte contrária no mesmo processo. | `/processos/{id}` |
| 07.05 | Ficha completa de processo | 🟡 Parcial | Ficha com dados, indicadores, andamentos, partes, vínculos, monitoramento, acesso e histórico. Prazos, documentos e financeiro: abas de fase futura. | `/processos/{id}` |
| 07.06 | Recursos, incidentes, apensos e dependentes | ✅ Implementado | Vínculos recurso/incidente/apenso/dependente/conexo com bloqueio de ciclo (CTE recursiva). | `/processos/{id}` |
| 07.07 | Classificações, tags e filtros | ✅ Implementado | Etiquetas, prioridade, fase, área, tribunal e filtros combináveis com vistas salvas. | `/processos` |
| 07.08 | Processo em segredo de justiça | ✅ Implementado | Segredo de justiça: acesso restrito ao responsável, admins e concessões; vale para busca, listas e painel; só responsável/admin altera sigilo. | `/processos/{id}` |
| 07.09 | Desvincular e reativar monitoramento | ✅ Implementado | Ativar/suspender monitoramento com motivo; sem chave, fica em “falha” com o motivo (nunca finge estar ativo). | `/processos/{id}` |
| 07.10 | Encerrar com resultado processual | ✅ Implementado | Encerramento com desfecho, êxito, datas, valor e motivo; aviso de que não equivale a arquivamento judicial; reabertura com motivo. | `/processos/{id}` |

## 08 — Monitoramento judicial e conectores

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 08.01 | Catálogo de tribunais suportados | ✅ Implementado | Catálogo gerado da mesma tabela de tribunais usada pelo conector (STJ, TST, STM, TRFs, TJs, TRTs, TREs, TJMs); indica se já houve consulta real. | `/configuracoes/integracoes` |
| 08.02 | Consulta periódica de movimentos | ✅ Implementado | Fila BullMQ com job periódico, idempotência por janela, 3 tentativas com backoff, limite de taxa e fila de falhas. Não verificado ao vivo (sem chave). | worker da API |
| 08.03 | Credenciais judiciais e certificado A1 | ⏳ Pendente | Credenciais de tribunal e certificado A1: fora das fases 1–5 (exige conector de tribunal autorizado). Já existe criptografia AES-256-GCM (`SECRETS_KEY`) para o cofre. | — |
| 08.04 | Status de monitoramento | ✅ Implementado | Status pendente/ativo/falha/pausado/não suportado/não monitorado, com motivo, última tentativa e última captura válida. | ficha e lista |
| 08.05 | Deduplicação de andamentos | ✅ Implementado | Hash de código + data/hora + descrição + complementos; índice único por processo; payload bruto guardado. | — |
| 08.06 | Histórico e reconciliação | 🟡 Parcial | Histórico de execuções por processo e geral. Reconciliação assistida entre andamento manual e capturado: pendente. | `/configuracoes/integracoes` |
| 08.07 | Queda de integração | ✅ Implementado | Falha marca o processo, preserva a última captura válida, notifica o responsável (uma vez por dia) e aparece na central de urgências. | painel e ficha |

## 09 — Publicações, intimações e tratamento

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 09.01 | Cadastro de OABs monitoradas | 🟡 Parcial | Cadastro por número/UF com limite do plano, advogado responsável, ativação e captura manual; tela mostra a cobertura real (DJEN) e o que não é coberto. Captura implementada contra a API pública do DJEN, **não verificada ao vivo**: a API só responde a servidores no Brasil. | `/configuracoes/oabs` |
| 09.02 | Caixa de entrada de publicações | ✅ Implementado | Caixa com abas (não tratadas, não lidas, minhas, por status), filtros por fonte, vínculo, risco e período; registro manual para Domicílio Eletrônico e outras fontes. | `/publicacoes` |
| 09.03 | Leitura original e análise | ✅ Implementado | Texto original imutável (a API recusa edição); observações do escritório em painel separado; leitura marca como lida. | `/publicacoes/{id}` |
| 09.04 | Vincular a processo existente | ✅ Implementado | Sugestão pelo número CNJ; mais de um candidato vira “ambígua” com tarefa de conciliação; vínculo só por confirmação humana, auditado. | `/publicacoes/{id}` |
| 09.05 | Criar tarefa e prazo da publicação | ✅ Implementado | Prazo, tarefa e audiência criados a partir da publicação com pré-preenchimento; a publicação passa a “em tratamento”. | `/publicacoes/{id}` |
| 09.06 | Tratamento por IA | 🟡 Parcial | Triagem pela Claude API com saída estruturada (resumo, ato, providências, prazos com trecho literal conferido, rascunho ao cliente); datas pelo motor; aceite/rejeição humana auditada. Testado com modelo simulado em teste automatizado; **não verificado ao vivo** (exige `ANTHROPIC_API_KEY`). Sem chave aparece como “não configurada”. | `/publicacoes/{id}` |
| 09.07 | Estados de tratamento e distribuição | ✅ Implementado | Recebida → em análise → em tratamento → tratada; concluir exige providência criada ou justificativa e vínculo (ou justificativa); reabrir exige motivo; responsável e revisor. | `/publicacoes/{id}` |
| 09.08 | Conferência de duplicidades e republicações | ✅ Implementado | Duplicidade por hash do conteúdo; republicação/retificação por regras textuais verificáveis; os dois registros sempre preservados; reclassificação manual com motivo. | `/publicacoes/{id}` |

## 10 — Cálculo, gestão e conclusão de prazos

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 10.01 | Prazo manual e por publicação | ✅ Implementado | Cadastro direto ou a partir da publicação, com prévia do cálculo; responsável ≠ revisor. | `/prazos/novo` |
| 10.02 | Motor determinístico de contagem | ✅ Implementado | Motor determinístico versionado: CPC/CLT/JEC em dias úteis com recesso, CPP em dias corridos (Súmula 310, art. 798-A), corridos; disponibilização no DJe; prazo em dobro com motivo; memória de cálculo passo a passo. 21 testes unitários. | `/prazos/{id}` |
| 10.03 | Feriados e suspensões por tribunal | ✅ Implementado | Calendário forense por tribunal/comarca: entrada manual, CSV (tudo ou nada), datas móveis sugeridas; só entradas aprovadas valem; aprovar/revogar marca prazos para recálculo. Cálculo fica “provisório” até o calendário do ano ser conferido. Os feriados locais precisam ser cadastrados pelo escritório. | `/configuracoes/calendario` |
| 10.04 | Sugestão IA e confirmação humana | 🟡 Parcial | Datas sugerida, calculada, validada e interna separadas; validação humana obrigatória (data diferente exige justificativa). A sugestão por IA depende de 09.06 (não verificada ao vivo). | `/prazos/{id}` |
| 10.05 | Prazos internos de segurança | ✅ Implementado | Prazo interno em dias úteis antes da data fatal, com urgência própria. | `/prazos` |
| 10.06 | Alertas graduados de prazo | ✅ Implementado | Níveis atenção/urgente/crítico/vencido por dias úteis (regras do escritório); lista, painel, central de urgências e notificação horária ao responsável e revisor, uma por nível. | painel, `/prazos` |
| 10.07 | Dupla revisão e aprovação | ✅ Implementado | Minuta → pronta → revisão → aprovada/devolvida; o responsável não revisa a própria peça; devolução exige motivo. | `/prazos/{id}` |
| 10.08 | Protocolo e comprovante | ✅ Implementado | Registro do protocolo feito no tribunal (data/hora, canal, número) com comprovante anexado ou justificativa; exige data validada e revisão; aviso de protocolo após a data fatal. O THEMIS não protocola. | `/prazos/{id}` |
| 10.09 | Reabertura e recalculação | ✅ Implementado | Reabertura com motivo; alteração de parâmetros recalcula e anula a validação; cada mudança guarda versão (nenhum cálculo é apagado). | `/prazos/{id}` |

## 11 — Tarefas, Kanban e workflows

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 11.01 | Tarefa simples | ✅ Implementado | Responsável, prioridade, vencimento, esforço, vínculos (processo, caso, publicação, prazo, compromisso), aceite. | `/tarefas` |
| 11.02 | Delegação e substituição | 🟡 Parcial | Reatribuição por responsável, criador ou quem aprova, com motivo, auditoria e aviso. Substituição automática por ausência/férias: pendente. | `/tarefas/{id}` |
| 11.03 | Lista, Kanban e calendário | ✅ Implementado | Minhas, todas, atrasadas, Kanban (arrastar ou seletor acessível); tarefas também aparecem na agenda. | `/tarefas`, `/agenda` |
| 11.04 | Checklists e subtarefas | ✅ Implementado | Checklist com itens críticos que impedem a conclusão e não podem ser removidos; dependências entre tarefas. | `/tarefas/{id}` |
| 11.05 | Comentários, menções e anexos | ✅ Implementado | Comentários com menções (só quem vê o processo/caso), notificação e anexos validados. | `/tarefas/{id}` |
| 11.06 | Tarefas recorrentes | ✅ Implementado | Diária/semanal/mensal, ajuste para dia útil, geração com 7 dias de antecedência e idempotente por ciclo. | `/tarefas?view=recorrentes` |
| 11.07 | Workflow reutilizável | ✅ Implementado | Modelos versionados com etapas, papéis, dependências e prazos relativos em dias úteis; execuções guardam a versão usada. | `/tarefas?view=fluxos` |
| 11.08 | Fluxo de aprovação de peça | ✅ Implementado | Tarefa com aprovação: só o aprovador aprova ou devolve (com motivo); concluir exige aprovação. | `/tarefas/{id}` |
| 11.09 | Carga de trabalho e SLA interno | 🟡 Parcial | Carga por pessoa (abertas, prioridade, atrasadas, próximos 7 dias, bloqueadas, em revisão, esforço) com aviso de que quantidade não mede qualidade. SLA interno configurável: pendente. | `/tarefas?view=carga` |

## 12 — Agenda, audiências, reuniões e transcrição

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 12.01 | Agenda diária/semanal/mensal | ✅ Implementado | Dia, semana, mês e lista; por pessoa; camadas de prazos e tarefas; fuso de Brasília. | `/agenda` |
| 12.02 | Audiências e perícias | ✅ Implementado | Audiência e perícia com tribunal, sala, modalidade e link; detecção de conflito (salvar mesmo assim fica auditado); redesignação com motivo e aviso aos participantes; cancelamento com motivo. | `/agenda` |
| 12.03 | Consulta e reunião com cliente | ✅ Implementado | Consulta e reunião vinculadas a cliente/contato, processo ou caso, com pauta e participantes. | `/agenda` |
| 12.04 | Integração Google/Outlook | 🟡 Parcial | Exportação somente-leitura por link iCalendar (Google, Outlook, Apple), revogável; sem detalhes de processos em segredo. Sincronização bidirecional (OAuth Google/Microsoft): pendente. | `/agenda` |
| 12.05 | Videoconferência e transcrição | ⏳ Pendente | Só o campo de link da videoconferência. Gravação e transcrição não implementadas (exigem base legal e consentimento). | — |
| 12.06 | Ata e encaminhamentos pós-reunião | ✅ Implementado | Ata após o início (decisões, documentos, notas, resultado); encaminhamentos são propostas e só viram tarefas quando a pessoa escolhe. | `/agenda` |

## 13 — Documentos, modelos e arquivos

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 13.01 | Upload e biblioteca documental | ✅ Implementado | Envio na biblioteca e nas fichas de cliente, caso e processo; armazenamento privado por escritório, tipo conferido pelo conteúdo, limite de tamanho, antivírus ClamAV (com `CLAMAV_HOST`; sem ele, “não verificado”), sigilo e visibilidade herdada. | `/documentos`, fichas |
| 13.02 | Pastas, tags e pesquisa | ✅ Implementado | Pastas e subpastas, categorias, etiquetas; busca por título, etiqueta, nome do arquivo e texto extraído de PDF/DOCX/TXT (sem OCR de imagens). O texto indexado nunca é devolvido e a busca respeita sigilo. | `/documentos` |
| 13.03 | Pré-visualização e histórico de versões | ✅ Implementado | Pré-visualização de PDF, imagem e DOCX convertido; versões imutáveis com SHA-256, autor, data e comentário; restaurar cria versão nova; prova nunca perde versões. | `/documentos/{id}` |
| 13.04 | Modelos com variáveis dinâmicas | ✅ Implementado | Modelos versionados com variáveis (`{cliente.nome}`, `{processo.numero}`, `{advogado.oab}`…), importação de DOCX, prévia, escape seguro e bloqueio quando falta variável obrigatória. | `/documentos/modelos` |
| 13.05 | Editor de peça e exportação | 🟡 Parcial | Minuta a partir de modelo, editor com versões, revisão humana obrigatória (por outra pessoa) e exportação DOCX/PDF. A formatação é a básica (títulos, listas, negrito/itálico/sublinhado, alinhamento); layouts complexos de DOCX importado não são preservados. | `/documentos/nova-minuta`, `/documentos/{id}` |
| 13.06 | Compartilhamento com cliente | ✅ Implementado | Link com expiração (1–30 dias), documentos escolhidos um a um, convite por e-mail opcional, envio de arquivo pelo cliente opcional, registro de acesso/download e revogação imediata. | `/documentos` › Links, `/compartilhado/{token}` |
| 13.07 | Integração com Drive | ⏳ Pendente | Planejado: exige OAuth com Google. Aparece como “planejado” em Integrações. | — |

## 14 — Contratos e assinatura eletrônica

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 14.01 | Modelos de contrato e procuração | ✅ Implementado | Contrato de honorários, procuração e prestação de serviços a partir de modelo ou texto próprio, com partes, escopo, honorários e signatários; versões; falta de dado essencial bloqueia a aprovação. | `/contratos/novo` |
| 14.02 | Fluxo de aprovação contratual | ✅ Implementado | Rascunho → revisão → aprovado → enviado → assinado → arquivado (ou cancelado), cada etapa registrada; versão travada no envio; alterar depois gera nova versão. | `/contratos/{id}` |
| 14.03 | Assinatura eletrônica integrada | ✅ Implementado | ZapSign: assinatura simples ou avançada, convites por e-mail, prova e PDF assinado arquivados com hash. Qualificada (ICP-Brasil) por registro manual do PDF assinado. **Não verificado ao vivo** (ver “Integrações reais”). | `/contratos/{id}` |
| 14.04 | Lembretes e cancelamento da assinatura | ✅ Implementado | Situações aguardando, concluído, recusado, expirado e cancelado; lembrete (com intervalo mínimo) e cancelamento no provedor; status só pelo webhook ou consulta; eventos idempotentes e reprocessados pelo worker. | `/contratos/{id}` |
| 14.05 | Geração de parcelas a partir do contrato | ✅ Implementado | Contrato assinado com honorários aprovados gera o cronograma de contas a receber após confirmação e com permissão no financeiro; repetir não duplica. | `/contratos/{id}` |
| 14.06 | Aditivos e distratos | ✅ Implementado | Aditivo e distrato ligados ao original, com vigência, alterações e assinatura próprias; contrato assinado nunca é editado. | `/contratos/novo?pai=` |

## 15 — Financeiro, honorários e cobranças

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 15.01 | Plano de contas e centros de custo | ✅ Implementado | Categorias e subcategorias versionadas (desativadas em vez de apagadas quando têm lançamentos), contas (banco, caixa, provedor) e centros de custo por equipe. | `/financeiro` › Configurações |
| 15.02 | Receitas e despesas | ✅ Implementado | Lançamentos com cliente, competência, vencimento, valor decimal, categoria, conta, comprovante e situação; previsto, realizado e conciliado separados. | `/financeiro` |
| 15.03 | Honorários fixos, parcelados e êxito | ✅ Implementado | Acordos fixos, parcelados, por hora, mistos e de êxito ligados a caso/cliente, com responsável financeiro; êxito só gera lançamento após confirmação do evento. | `/financeiro` › Honorários |
| 15.04 | Timesheet e cálculo de horas | ✅ Implementado | Cronômetro e lançamento manual com caso, tarefa, natureza faturável e tarifa; bloqueio de sobreposição; envio e aprovação (líder vê a equipe); só horas aprovadas vão para fatura. | `/horas` |
| 15.05 | Custas, adiantamentos e reembolsos | ✅ Implementado | Custas como custo próprio, reembolsável ou adiantado pelo cliente; controle de reembolso; adiantamento fora da receita operacional. | `/financeiro` |
| 15.06 | Contas a pagar e receber | ✅ Implementado | Contas a pagar e receber com filtros, parcelas e pagamentos parciais; baixa manual autorizada (bloqueada com cobrança ativa) ou pelo provedor; estorno e cancelamento como registros próprios, sem apagar histórico. | `/financeiro`, `/financeiro/lancamentos/{id}` |
| 15.07 | Boletos, Pix e cartão | ✅ Implementado | Boleto, Pix e cartão pela Asaas, com webhook autenticado; uma cobrança ativa por lançamento; nenhum pagamento simulado. **Não verificado ao vivo.** | `/financeiro/lancamentos/{id}` |
| 15.08 | Integração Asaas e provedores | ✅ Implementado | Chave criptografada, testada antes de ativar, rotação e revogação; falhas e eventos visíveis; conciliação pelo id externo. Provedor integrado: Asaas. | `/configuracoes/integracoes` |
| 15.09 | Régua de cobrança | 🟡 Parcial | Regras antes/depois do vencimento com modelo de mensagem, intervalo mínimo e limite por lançamento; envios e falhas registrados; respeita opt-out. Canal só e-mail (SMS/WhatsApp sem provedor). | `/financeiro` › Régua |
| 15.10 | Faturas, recibos e demonstrativos | ✅ Implementado | Fatura com honorários, horas aprovadas, despesas, desconto e tributos parametrizados, em PDF. Avisa que não substitui nota fiscal (NFS-e não integrada). | `/financeiro` › Faturas |
| 15.11 | Conciliação, caixa e relatórios | ✅ Implementado | Painel mensal por competência e por caixa; importação de extrato OFX/CSV; conciliação, ignorar com motivo e desfazer, tudo auditado; exportação CSV. | `/financeiro` |

## 16 — Cliente externo, portal e mensagens

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 16.01 | Portal seguro do cliente | ✅ Implementado | Conta própria do cliente (separada da equipe) por convite de 7 dias; senha forte, bloqueio após 5 tentativas, sessão de 2 h ociosa em cookie próprio; acesso só ao que foi liberado (casos/processos do próprio cliente); suspensão encerra sessões; vários escritórios com o mesmo e-mail. Isolamento verificado no banco (RLS) e por teste. | `/portal`, `/portal-cliente` |
| 16.02 | Página compartilhável por link | ✅ Implementado | Link de visão restrita por processo/caso com validade de até 30 dias, seções escolhidas (situação, andamentos publicados, audiências, documentos visíveis ao cliente), contagem de acessos e revogação; token guardado só como hash; qualquer falha devolve o mesmo 404. | `/acompanhamento/{token}` |
| 16.03 | Publicação seletiva de andamento | ✅ Implementado | Andamento para o cliente nasce como rascunho (manual ou gerado pela IA) e só é publicado por quem tem permissão de aprovação; retirada com motivo; nada interno vai ao portal automaticamente. | aba Portal do processo/caso |
| 16.04 | Recebimento de arquivos pelo cliente | ✅ Implementado | Pedido de documento com prazo e aviso; envio pelo portal com verificação antivírus (ClamAV quando configurado), registro como documento de origem "cliente"; aceite, recusa com motivo (reabre o pedido) ou cancelamento. | `/portal/pedidos`, `/portal-cliente` |
| 16.05 | Mensagens e atualizações | 🟡 Parcial | Conversa pelo portal e envio por e-mail (só com base legal registrada e sem opt-out), modelos com variáveis, leitura registrada, aviso por e-mail de nova mensagem. WhatsApp/SMS: sem provedor integrado. | `/portal/mensagens`, `/portal-cliente` |
| 16.06 | Cobranças e assinaturas no portal | ✅ Implementado | O cliente vê só o próprio link de assinatura (ZapSign) e as cobranças em aberto (Asaas) já emitidas; o pagamento ocorre no ambiente do provedor. Nada é simulado: sem integração conectada, não há link. | `/portal/financeiro` |

## 17 — IA jurídica e produtividade

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 17.01 | Resumo de movimentações e intimações | ✅ Implementado | Resumo com fontes citadas; cada citação é conferida (fonte existente e trecho literal) e marcada como verificada ou não; entrada tratada como dado (proteção contra instruções embutidas). | aba IA do processo |
| 17.02 | Detecção de prazos e audiências | ✅ Implementado | A IA só extrai fatos; a data é calculada pelo motor de prazos com o calendário forense; nada entra na agenda sem confirmação humana e todo prazo criado exige dupla revisão. | aba IA do processo |
| 17.03 | Tradução de juridiquês | ✅ Implementado | Explicação ao cliente gerada como rascunho de andamento, que só chega ao portal após aprovação. | aba IA → aba Portal |
| 17.04 | Elaboração assistida de peças | ✅ Implementado | Primeira versão como minuta marcada "gerada por IA", em revisão obrigatória; documentos só são enviados à IA se a política do escritório permitir. | aba IA do processo/caso |
| 17.05 | Pesquisa jurisprudencial assistida | 🚫 Não suportado | Sem base de jurisprudência licenciada integrada; para não haver ementas inventadas, a função não é oferecida. | — |
| 17.06 | Transcrição e resumo de reunião | 🟡 Parcial | Resumo de reunião a partir de texto colado, com consentimento registrado; o texto bruto não é guardado. Transcrição de áudio: planejada (sem provedor de transcrição integrado). | API `/ai/meetings` |
| 17.07 | IA contextual por processo | ✅ Implementado | Perguntas sobre o processo ou caso respondidas só com o que o usuário pode ver (andamentos, publicações, prazos, eventos e documentos não restritos), com citação conferida de cada fonte. | aba IA do processo/caso |
| 17.08 | Centro de custos e governança de IA | ✅ Implementado | Consumo por função, modelo, pessoa e equipe; limite mensal de tokens por plano; funções desativáveis; retenção configurável com expurgo automático; registro de uso; aviso de tratamento de dados. | `/configuracoes/ia` |

## 18 — Relatórios, indicadores e produtividade

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 18.01 | Painel gerencial de processos | ✅ Implementado | Relatório de carteira por situação, área, tribunal, fase e responsável, com filtros e base (ativos, cadastrados ou encerrados no período), respeitando a visibilidade do usuário. | `/relatorios` |
| 18.02 | Relatórios de tarefas e SLA | ✅ Implementado | Pendentes, em revisão, concluídas no prazo, atrasadas, tempo médio, devoluções na aprovação, bloqueios; por responsável e equipe. | `/relatorios` |
| 18.03 | Relatórios de atendimentos e CRM | ✅ Implementado | Conversão do funil por coorte e por origem. | `/crm/relatorio` |
| 18.04 | Relatórios financeiros | ✅ Implementado | Receita projetada × recebida, despesas, atraso, recursos de clientes (separados da receita) e rentabilidade por caso. | `/relatorios` |
| 18.05 | Relatório de êxito e encerramento | ✅ Implementado | Encerrados no período por resultado e êxito, resultado econômico informado e honorários efetivamente recebidos, com aviso de que a classificação não substitui a decisão. | `/relatorios` |
| 18.06 | Exportação de dados e agendamento | ✅ Implementado | Exportação CSV, XLSX e PDF (fórmulas neutralizadas), arquivo por 24 h com download autenticado e auditado; envio semanal/mensal que manda só o link, para destinatários com acesso ao relatório. | `/relatorios` |

## 19 — Encerramento, histórico e continuidade

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 19.01 | Checklist de encerramento | ✅ Implementado | Verificação automática de prazos, tarefas, honorários, documentos, comunicação e processos do caso, mais itens manuais configuráveis; pendência exige confirmação ou exceção justificada; registro imutável. | botão Encerrar; `/configuracoes/encerramento` |
| 19.02 | Resultado judicial detalhado | ✅ Implementado | Resultado do processo com desfecho, êxito, decisão, trânsito em julgado e valor. | `/processos/{id}` |
| 19.03 | Arquivamento administrativo | ✅ Implementado | Arquivamento interno de caso/processo sem apagar dados; histórico mantido. | fichas |
| 19.04 | Reabertura e reativação | ✅ Implementado | Reabertura de caso e processo com motivo auditado; resultado anterior preservado no log. | fichas |
| 19.05 | Exportação para saída do sistema | ✅ Implementado | Portabilidade completa do escritório em ZIP (JSON e CSV por tabela, LEIAME com as relações, arquivos dos documentos), em segundo plano, sem senhas, sessões, credenciais nem auditoria. | `/configuracoes/lgpd` › Portabilidade |
| 19.06 | Exclusão e retenção LGPD | ✅ Implementado | Pedido de titular com prazo de 15 dias, avaliação da base jurídica, detecção de dever de guarda (casos, processos, contratos, financeiro) que impede exclusão total e permite anonimização parcial; oposição; exportação dos dados do titular; resposta por e-mail. | `/configuracoes/lgpd` › Pedidos |

## 20 — Segurança, integrações e administração SaaS

| ID | Função | Situação | Observações | Onde |
|---|---|---|---|---|
| 20.01 | Multi-tenant e isolamento | ✅ Implementado | PostgreSQL RLS com FORCE em todas as tabelas de negócio; aplicação conecta como papel sem privilégio de dono; contexto por transação; testes de isolamento. | — |
| 20.02 | Cofre de credenciais e webhooks | ✅ Implementado | Segredos criptografados (AES-256-GCM); webhooks só HTTPS para endereços públicos, assinatura HMAC com carimbo de tempo, troca de segredo, teste, pausa automática após falhas. | `/configuracoes/api` |
| 20.03 | Fila de eventos e automações | ✅ Implementado | Eventos de domínio gravados na mesma transação (outbox) e processados pela fila; automações "quando → então" (criar tarefa, notificar); entregas com novas tentativas, fila de falhas e reprocessamento. | `/configuracoes/automacoes` |
| 20.04 | Monitoramento e observabilidade | ✅ Implementado | Painel de saúde (conectores, filas, webhooks, provedores), métricas no formato Prometheus protegidas por token, alertas aos administradores a cada 15 min. | `/configuracoes/saude`, `/api/metrics` |
| 20.05 | Backups e restauração | ✅ Implementado | Scripts de backup cifrado (AES-256, chave por senha) com somas de verificação e retenção, e teste de restauração em banco isolado que confere tabelas, RLS e migrações e mede o tempo. Agendamento fica a cargo do servidor (cron). | `infra/backup` |
| 20.06 | Assinaturas comerciais e limites | 🟡 Parcial | Planos com limites (usuários, processos, armazenamento, contas do portal, tokens de IA) verificados no servidor; troca de plano pelo operador da plataforma sem apagar dados. Cobrança da assinatura: não integrada. | `/configuracoes/plano` |
| 20.07 | LGPD, consentimentos e governança | ✅ Implementado | Registro de finalidades, suboperadores (pré-cadastrados), retenção e incidentes; indicadores de contatos sem base legal; registro de exportações; pedidos de titulares (19.06). | `/configuracoes/lgpd` |
| 20.08 | API pública e importador | ✅ Implementado | API REST `/api/v1` com chaves por escopo (só hash guardado), expiração, revogação e OpenAPI; importador CSV/XLSX de contatos. | `/configuracoes/api` |
