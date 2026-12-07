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
  await step('Painel e busca global', async () => {
    await page.goto(`${BASE}/painel`);
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Termo de busca' }).fill('Maria');
    await page.getByRole('dialog').getByText(/Maria Cliente Fumaça/).first().waitFor();
  });
} finally {
  for (const [s, n] of steps) console.log(`${s === 'ok' ? '✓' : '✗'} ${n}`);
  if (errors.length) console.log('Erros no console:\n' + errors.join('\n'));
  await browser.close();
}
if (errors.length) process.exit(1);
