// Teste de fumaça ponta a ponta no navegador (Playwright + Chromium).
// Exige API e web rodando, e uma caixa de e-mail de teste:
//   MAILPIT_URL=http://localhost:8025   (docker compose), ou
//   MAIL_LOG=/caminho/mail.jsonl         (coletor SMTP simples, uma mensagem por linha em JSON {raw})
// Uso: BASE_URL=http://localhost:3000 node e2e/smoke.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, existsSync, mkdirSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const SHOTS = process.env.SHOTS_DIR;
if (SHOTS && !existsSync(SHOTS)) mkdirSync(SHOTS, { recursive: true });
const stamp = Date.now();
const email = `smoke+${stamp}@example.test`;
const password = 'SenhaSegura123';
const qp = (s) => s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

async function lastLinkFor(to, path) {
  for (let i = 0; i < 40; i++) {
    let raws = [];
    if (process.env.MAILPIT_URL) {
      const list = await (await fetch(`${process.env.MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
      for (const m of list.messages ?? []) raws.push((await (await fetch(`${process.env.MAILPIT_URL}/api/v1/message/${m.ID}`)).json()).Text);
    } else if (process.env.MAIL_LOG && existsSync(process.env.MAIL_LOG)) {
      raws = readFileSync(process.env.MAIL_LOG, 'utf8').trim().split('\n').filter(Boolean).map((l) => qp(JSON.parse(l).raw)).filter((r) => r.includes(to));
    }
    const found = raws.reverse().map((r) => r.match(new RegExp(`https?://[^\\s"<]*${path}\\?token=[A-Za-z0-9_-]+`))).find(Boolean);
    if (found) return found[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`E-mail com ${path} não chegou para ${to}`);
}

const steps = [];
const errors = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
page.on('console', (m) => { if (m.type() === 'error' && !/401|Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
async function step(name, fn) {
  try { await fn(); steps.push(['ok', name]); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(steps.length).padStart(2, '0')}.png`, fullPage: true }); }
  catch (e) { steps.push(['FALHOU', name]); if (SHOTS) await page.screenshot({ path: `${SHOTS}/falha.png`, fullPage: true }); throw e; }
}
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const label = (t) => page.getByLabel(new RegExp(`^${esc(t)}\\s*\\*?$`));

try {
  await step('Criar conta', async () => {
    await page.goto(`${BASE}/criar-conta`);
    await label('Seu nome').fill('Teste Fumaça');
    await label('Nome do escritório').fill(`Escritório Fumaça ${stamp}`);
    await label('E-mail').fill(email);
    await label('Senha').fill(password);
    await page.getByLabel(/Li e aceito/).check();
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await page.getByText(/confirme|verifique|enviamos/i).first().waitFor();
  });
  await step('Confirmar e-mail pelo link recebido', async () => {
    const link = (await lastLinkFor(email, '/verificar-email')).replace(/^https?:\/\/[^/]+/, BASE);
    await page.goto(link);
    await page.getByText(/confirmado|ativad/i).first().waitFor();
  });
  await step('Entrar', async () => {
    await page.addInitScript(() => sessionStorage.setItem('pular-onboarding', '1'));
    await page.goto(`${BASE}/entrar`);
    await label('E-mail').fill(email);
    await label('Senha').fill(password);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await page.waitForURL(/\/painel/);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
  });
  await step('Cadastrar cliente (CPF validado)', async () => {
    await page.goto(`${BASE}/contatos/novo`);
    await label('Nome completo').fill('Maria Cliente Fumaça');
    await label('CPF').fill('529.982.247-25');
    await label('E-mail').fill(`maria+${stamp}@example.test`);
    await page.getByLabel('É cliente do escritório').check();
    await page.getByRole('button', { name: 'Salvar' }).click();
    await page.waitForURL(/\/contatos\/[0-9a-f-]{36}$/);
    await page.getByRole('heading', { name: /Maria Cliente Fumaça/ }).waitFor();
  });
  await step('Abrir caso', async () => {
    await page.goto(`${BASE}/casos/novo`);
    await label('Título').fill('Ação de cobrança — fumaça');
    await page.getByLabel(/^Cliente/).fill('Maria Cliente');
    await page.getByRole('button', { name: /Maria Cliente Fumaça/ }).click();
    await page.getByRole('button', { name: 'Criar caso' }).click();
    await page.waitForURL(/\/casos\/[0-9a-f-]{36}$/);
    await page.getByRole('heading', { name: /Ação de cobrança/ }).waitFor();
  });
  await step('Judicializar caso com número CNJ', async () => {
    await page.getByRole('button', { name: 'Judicializar' }).click();
    await label('Número CNJ').fill('0000001-98.2008.8.26.0100');
    await label('Tribunal').fill('TJSP');
    await page.getByRole('button', { name: 'Vincular processo' }).click();
    await page.getByText('Processo vinculado ao caso').waitFor();
    await page.getByRole('tab', { name: /Processos/ }).click();
    await page.getByRole('link', { name: /0000001-98\.2008\.8\.26\.0100/ }).click();
    await page.waitForURL(/\/processos\/[0-9a-f-]{36}$/);
  });
  await step('Registrar andamento manual', async () => {
    await page.getByRole('tab', { name: /Andamentos/ }).click();
    await page.getByRole('button', { name: 'Registrar andamento manual' }).click();
    await label('Descrição').fill('Petição inicial protocolada (registro manual de teste).');
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.getByText('Petição inicial protocolada').waitFor();
  });
  await step('Monitoramento sem chave DataJud mostra falha real (nada simulado)', async () => {
    await page.getByRole('tab', { name: 'Monitoramento' }).click();
    await page.getByRole('button', { name: 'Ativar monitoramento' }).click();
    await page.getByText(/Monitoramento não ativado: Conector DataJud não configurado/).waitFor();
  });
  await step('Novo processo: consulta DataJud explica que o conector não está configurado', async () => {
    await page.goto(`${BASE}/processos/novo`);
    await page.getByText(/Conector DataJud não configurado neste ambiente/).waitFor();
  });
  await step('Lista de processos', async () => {
    await page.goto(`${BASE}/processos`);
    await page.getByRole('link', { name: /0000001-98\.2008\.8\.26\.0100/ }).waitFor();
  });
  await step('Perfis de acesso', async () => {
    await page.goto(`${BASE}/configuracoes/perfis`);
    await page.getByRole('button', { name: /Advogado/ }).click();
    await page.getByRole('table', { name: /Matriz/ }).or(page.getByText('Clientes e contatos')).first().waitFor();
  });
  await step('Integrações', async () => {
    await page.goto(`${BASE}/configuracoes/integracoes`);
    await page.getByText(/DataJud — API Pública do CNJ/).waitFor();
  });
  await step('Auditoria íntegra', async () => {
    await page.goto(`${BASE}/configuracoes/auditoria`);
    await page.getByRole('button', { name: 'Verificar integridade' }).click();
    await page.getByText(/Cadeia íntegra/).waitFor();
  });
  await step('Publicação manual com vínculo sugerido e confirmado', async () => {
    await page.goto(`${BASE}/publicacoes?nova=1`);
    await label('Número do processo').fill('0000001-98.2008.8.26.0100');
    await label('Tribunal (sigla)').fill('TJSP');
    await label('Tipo de comunicação').fill('Intimação');
    await label('Texto integral').fill('Fica a parte ré intimada para apresentar contestação no prazo de 15 (quinze) dias, nos termos do art. 335 do CPC.');
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.waitForURL(/\/publicacoes\/[0-9a-f-]{36}$/);
    await page.getByText(/Fica a parte ré intimada/).waitFor();
    await page.getByRole('button', { name: 'Confirmar vínculo' }).click();
    await page.getByText('Vínculo confirmado', { exact: true }).first().waitFor();
  });
  await step('IA sem chave aparece como não configurada (nada simulado)', async () => {
    await page.getByText(/IA não configurada neste servidor/).waitFor();
  });
  await step('Criar prazo a partir da publicação, com memória de cálculo', async () => {
    await page.getByRole('link', { name: 'Criar prazo' }).click();
    await page.waitForURL(/\/prazos\/novo/);
    await label('Natureza do prazo').fill('Contestação');
    await page.getByText(/Passo a passo/).waitFor();
    await page.getByRole('button', { name: 'Criar prazo' }).click();
    await page.waitForURL(/\/prazos\/[0-9a-f-]{36}$/);
    await page.getByText('pendente de validação').waitFor();
  });
  await step('Validar data fatal', async () => {
    await page.getByRole('button', { name: 'Validar data fatal' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Validar' }).click();
    await page.getByText(/^por .* em /).first().waitFor();
  });
  await step('Criar tarefa com item crítico e ver no kanban', async () => {
    await page.goto(`${BASE}/tarefas?view=kanban&nova=1`);
    await label('Título').fill('Minutar contestação — fumaça');
    await page.getByLabel(/^Checklist/).fill('! Conferir data fatal');
    await page.getByRole('button', { name: 'Criar tarefa' }).click();
    await page.waitForURL(/\/tarefas\/[0-9a-f-]{36}$/);
    await page.getByRole('button', { name: 'Concluir' }).click();
    await page.getByText(/crítico/i).first().waitFor();
    await page.goto(`${BASE}/tarefas?view=kanban`);
    await page.getByRole('link', { name: 'Minutar contestação — fumaça' }).waitFor();
  });
  await step('Agendar audiência e gerar link iCalendar', async () => {
    await page.goto(`${BASE}/agenda?novo=1`);
    await label('Título').fill('Audiência de conciliação — fumaça');
    await label('Início (Brasília)').fill('2030-03-12T14:00');
    await page.getByRole('dialog').getByRole('button', { name: 'Salvar' }).click();
    await page.getByRole('dialog').getByText(/Audiência: Audiência de conciliação/).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Gerar link/ }).click();
    await page.getByLabel('Link do calendário').waitFor();
  });
  await step('Calendário forense e OABs', async () => {
    await page.goto(`${BASE}/configuracoes/calendario`);
    await page.getByText(/Feriados nacionais/).waitFor();
    await page.goto(`${BASE}/configuracoes/oabs`);
    await page.getByText(/servidor do THEMIS precisa estar hospedado no Brasil/).waitFor();
  });
  await step('Painel e busca global', async () => {
    await page.goto(`${BASE}/painel`);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Termo de busca' }).fill('Maria');
    await page.getByRole('dialog').getByText(/Maria Cliente Fumaça/).first().waitFor();
  });
  // ---------------- fase 4 ----------------
  const call = (path, body, method = 'POST') => page.evaluate(async ([p, b, m]) => {
    const r = await fetch(`/api${p}`, { method: m, headers: { 'Content-Type': 'application/json', 'x-themis-csrf': '1' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, [path, body, method]);
  const toast = (re) => page.getByRole('status').getByText(re).first().waitFor();
  await step('Documentos: enviar arquivo, ver versão com hash e pré-visualização', async () => {
    await page.goto(`${BASE}/documentos`);
    await page.getByRole('button', { name: 'Enviar arquivo' }).click();
    await page.setInputFiles('#doc-file', { name: 'laudo.txt', mimeType: 'text/plain', buffer: Buffer.from('Laudo pericial de teste de fumaça.') });
    await page.getByRole('dialog').getByLabel(/^Título/).fill('Laudo pericial');
    await page.getByRole('dialog').getByRole('button', { name: 'Enviar' }).click();
    await toast(/Arquivo enviado/);
    await page.getByRole('link', { name: 'Laudo pericial' }).click();
    await page.getByText('Laudo pericial de teste de fumaça.').waitFor();
    await page.getByRole('heading', { name: 'Versões' }).waitFor();
  });
  await step('Modelo e minuta: variável faltante bloqueia; minuta exige revisão humana', async () => {
    const t = await call('/document-templates', { name: 'Declaração simples', kind: 'declaracao', body: '<p>Declaro que {cliente.nome} é cliente, na {campo.vara}.</p>' });
    if (t.status !== 201) throw new Error(`modelo: ${t.status}`);
    await page.goto(`${BASE}/documentos/nova-minuta`);
    await label('Modelo').selectOption({ label: 'Declaração simples (v1)' });
    await label('Título da minuta').fill('Declaração Maria');
    await page.getByLabel('Cliente').fill('Maria');
    await page.getByRole('button', { name: /Maria Cliente Fumaça/ }).first().click();
    await page.getByRole('button', { name: 'Conferir dados e pré-visualizar' }).click();
    await page.getByText('Faltam dados para gerar a minuta:').waitFor();
    await page.getByLabel('{campo.vara}').fill('1ª Vara Cível');
    await page.getByRole('button', { name: 'Conferir dados e pré-visualizar' }).click();
    await page.getByText(/Declaro que Maria Cliente Fumaça é cliente, na 1ª Vara Cível/).waitFor();
    await page.getByRole('button', { name: 'Gerar minuta' }).click();
    await page.getByText(/precisa de revisão jurídica humana/).waitFor();
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await page.getByText('Aguardando revisão por outra pessoa.').waitFor();
  });
  await step('Contrato: rascunho → revisão → aprovado; envio sem ZapSign conectada falha de verdade', async () => {
    await page.goto(`${BASE}/contratos/novo`);
    await label('Título').fill('Honorários — ação de cobrança');
    await page.getByLabel('Cliente').first().fill('Maria');
    await page.getByRole('button', { name: /Maria Cliente Fumaça/ }).first().click();
    await label('Advogado responsável').selectOption({ index: 1 });
    await page.getByLabel(/Objeto \/ escopo/).fill('Ação de cobrança contra devedor');
    await label('Valor total (R$)').fill('3.000,00');
    await label('Parcelas').fill('3');
    await label('E-mail').fill('maria@example.test');
    await page.getByRole('tab', { name: 'Texto próprio' }).click();
    await page.getByRole('textbox', { name: 'Texto do contrato' }).fill('Contrato de honorários entre as partes.');
    await page.getByRole('button', { name: 'Criar rascunho' }).click();
    await page.getByText(/Contrato nº 1 — Honorários/).waitFor();
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
    await page.getByRole('button', { name: 'Aprovar' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click();
    await page.getByRole('button', { name: 'Enviar para assinatura' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Enviar' }).click();
    await toast(/Conecte a conta ZapSign/);
    await page.getByText('Nenhum envio ainda.').waitFor();
  });
  await step('Financeiro: lançamento parcelado em decimal, baixa parcial e cobrança sem Asaas falha de verdade', async () => {
    await page.goto(`${BASE}/financeiro?tab=lancamentos`);
    await page.getByRole('button', { name: 'Novo lançamento' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel(/^Descrição/).fill('Honorários iniciais');
    await dlg.getByLabel(/^Categoria/).selectOption({ label: 'Honorários contratuais' });
    await dlg.getByLabel('Cliente / fornecedor').fill('Maria');
    await page.getByRole('button', { name: /Maria Cliente Fumaça/ }).first().click();
    await dlg.getByLabel(/^Valor total/).fill('1.000,00');
    await dlg.getByLabel('Parcelas').fill('3');
    await dlg.getByRole('button', { name: 'Salvar' }).click();
    await toast(/Lançamento criado/);
    await page.getByText('R$ 333,34').first().waitFor();
    await page.getByRole('link', { name: 'Honorários iniciais (1/3)' }).click();
    await page.getByRole('button', { name: 'Registrar pagamento' }).click();
    await page.getByRole('dialog').getByLabel('Valor (R$)').fill('100,00');
    await page.getByRole('dialog').getByRole('button', { name: 'Registrar' }).click();
    await page.getByText('Pago em parte').first().waitFor();
    await page.getByRole('button', { name: /Emitir cobrança/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Emitir' }).click();
    await toast(/Conecte a conta Asaas/);
  });
  await step('Horas: lançamento manual e bloqueio de sobreposição', async () => {
    await page.goto(`${BASE}/horas`);
    const iso = (h) => new Date(Date.now() - h * 3600_000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16).replace(' ', 'T');
    for (const [desc, a, b, ok] of [['Análise do processo', 4, 3, true], ['Reunião sobreposta', 3.5, 2.5, false]]) {
      await page.getByRole('button', { name: 'Lançar horas' }).click();
      const dlg = page.getByRole('dialog');
      await dlg.getByLabel(/^Atividade/).fill(desc);
      await dlg.getByLabel('Início').fill(iso(a));
      await dlg.getByLabel('Fim').fill(iso(b));
      await dlg.getByRole('button', { name: 'Salvar' }).click();
      if (ok) await toast(/Horas lançadas/);
      else { await page.getByText('Conflito de horário').waitFor(); await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click(); }
    }
    await page.getByRole('cell', { name: 'Análise do processo', exact: true }).waitFor();
  });
  await step('Integrações: ZapSign e Asaas não conectados; Drive planejado', async () => {
    await page.goto(`${BASE}/configuracoes/integracoes`);
    await page.getByText('Não conectado').first().waitFor();
    await page.getByText('Google Drive').waitFor();
  });
  await step('Ficha do cliente mostra contratos e financeiro reais', async () => {
    await page.goto(`${BASE}/contatos`);
    await page.getByRole('link', { name: /Maria Cliente Fumaça/ }).first().click();
    await page.getByRole('heading', { name: /Maria Cliente Fumaça/ }).waitFor();
    await page.getByRole('tab', { name: 'Contratos' }).click();
    await page.getByRole('link', { name: /Honorários — ação de cobrança/ }).first().waitFor();
    await page.getByRole('tab', { name: 'Financeiro' }).click();
    await page.getByRole('link', { name: /Honorários iniciais/ }).first().waitFor();
    await page.getByRole('tab', { name: 'Documentos' }).click();
    await page.getByRole('button', { name: 'Enviar arquivo' }).waitFor();
  });
  await step('Painel com cartões da fase 4', async () => {
    await page.goto(`${BASE}/painel`);
    await page.getByText('A receber vencido').waitFor();
    await page.getByText('Contratos aguardando').waitFor();
  });
  // ---------------- fase 5 ----------------
  page.on('dialog', (d) => d.accept());
  const mariaEmail = `maria+${stamp}@example.test`;
  const openProcess = async () => {
    await page.goto(`${BASE}/processos`);
    await page.getByRole('link', { name: /0000001-98\.2008\.8\.26\.0100/ }).first().click();
    await page.waitForURL(/\/processos\/[0-9a-f-]{36}$/);
  };
  await step('Portal: convidar cliente liberando o caso', async () => {
    await page.goto(`${BASE}/portal-cliente`);
    await page.getByRole('button', { name: 'Convidar cliente' }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel(/^Cliente/).fill('Maria Cliente');
    await dlg.getByRole('button', { name: /Maria Cliente Fumaça/ }).first().click();
    await dlg.getByLabel(/^Caso #/).first().check();
    await dlg.getByRole('button', { name: 'Enviar convite' }).click();
    await page.getByRole('cell', { name: 'Convidado' }).waitFor();
  });
  await step('Escritório publica andamento para o cliente (com aprovação)', async () => {
    await openProcess();
    await page.getByRole('tab', { name: 'Portal do cliente' }).click();
    await page.getByRole('button', { name: 'Novo andamento' }).click();
    await label('Título').fill('Ação distribuída');
    await label('Texto para o cliente').fill('Sua ação foi distribuída e aguarda a citação da outra parte.');
    await page.getByRole('button', { name: 'Salvar rascunho' }).click();
    await page.getByRole('button', { name: 'Aprovar e publicar' }).click();
    await page.getByText(/Publicado em/).waitFor();
  });
  await step('Cliente cria senha pelo convite e vê o processo e o andamento', async () => {
    const link = (await lastLinkFor(mariaEmail, '/portal/convite')).replace(/^https?:\/\/[^/]+/, BASE);
    await page.goto(link);
    await label('Nova senha').fill('SenhaDoCliente123');
    await label('Confirme a senha').fill('SenhaDoCliente123');
    await page.getByRole('button', { name: 'Salvar e entrar' }).click();
    await page.getByRole('heading', { name: 'Início' }).waitFor();
    await page.getByText('Sua ação foi distribuída').waitFor();
    await page.getByRole('link', { name: /0000001-98\.2008\.8\.26\.0100/ }).click();
    await page.getByRole('heading', { name: /Processo 0000001-98/ }).waitFor();
  });
  await step('Cliente envia mensagem pelo portal', async () => {
    await page.getByRole('link', { name: 'Mensagens' }).click();
    await label('Mensagem').fill('Olá, preciso enviar algum documento?');
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByText('Olá, preciso enviar algum documento?').waitFor();
  });
  await step('Equipe vê a mensagem do cliente', async () => {
    await page.goto(`${BASE}/portal-cliente`);
    await page.getByRole('tab', { name: 'Mensagens' }).click();
    await page.getByLabel(/^Cliente/).fill('Maria Cliente');
    await page.getByRole('button', { name: /Maria Cliente Fumaça/ }).first().click();
    await page.getByText('Olá, preciso enviar algum documento?').waitFor();
  });
  await step('IA sem chave configurada responde com erro real', async () => {
    await openProcess();
    await page.getByRole('tab', { name: 'IA' }).click();
    await label('Pergunta').fill('Qual é a situação atual do processo?');
    await page.getByRole('button', { name: 'Perguntar', exact: true }).click();
    await page.getByText(/não configurad|indisponível/i).first().waitFor();
  });
  await step('Encerramento mostra checklist com pendências', async () => {
    await page.getByRole('button', { name: 'Encerrar' }).first().click();
    await page.getByText('Checklist de encerramento').waitFor();
    await page.getByRole('dialog').getByText('Prazos').first().waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  });
  await step('Relatório de processos gerado na tela', async () => {
    await page.goto(`${BASE}/relatorios`);
    await page.getByRole('button', { name: 'Gerar' }).click();
    await page.getByText(/^Linhas \(/).waitFor();
  });
  await step('Configurações da fase 5 carregam', async () => {
    for (const [path, text] of [['ia', 'Inteligência artificial'], ['lgpd', 'Privacidade e LGPD'], ['plano', 'Plano e consumo'], ['automacoes', 'Automações'], ['api', 'API e webhooks'], ['saude', 'Saúde do sistema'], ['encerramento', 'Checklist de encerramento']]) {
      await page.goto(`${BASE}/configuracoes/${path}`);
      await page.getByRole('heading', { name: text, exact: true }).waitFor();
    }
    await page.goto(`${BASE}/configuracoes/lgpd`);
    await page.getByText('Anthropic (Claude API)').waitFor();
  });
} finally {
  for (const [s, n] of steps) console.log(`${s === 'ok' ? '✓' : '✗'} ${n}`);
  if (errors.length) console.log('Erros no console:\n' + errors.join('\n'));
  await browser.close();
}
if (errors.length) process.exit(1);
