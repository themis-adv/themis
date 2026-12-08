import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BillingService } from '../../src/finance/billing.service';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';
import { MockProviders, VALID_KEY } from './mock-providers';

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const month = day().slice(0, 7);

describe('Financeiro (15): lançamentos, honorários, timesheet, faturas, Asaas, régua e conciliação', () => {
  let app: INestApplication;
  let mail: FakeMail;
  let mock: MockProviders;

  beforeAll(async () => {
    mock = await new MockProviders().start();
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(async () => { await app.close(); await mock.stop(); });

  const cat = (setup: any, key: string) => setup.categories.find((c: any) => c.key === key && c.active).id;

  it('decimal exato, parcelas, baixa parcial, crédito do excedente, estorno ≠ cancelamento, categorias versionadas e adiantamento fora da receita', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_f_${Date.now()}@teste.com.br`, 'advogado');
    await adv.ag.get('/finance/entries').expect(403); // advogado não acessa o financeiro

    const setup = (await ag.get('/finance/setup').expect(200)).body;
    expect(setup.categories.map((c: any) => c.key)).toEqual(expect.arrayContaining(['honorarios', 'adiantamento_cliente', 'custas_processuais']));
    const acc = (await ag.post('/finance/accounts').send({ name: 'Conta principal', kind: 'banco', bank: '341' }).expect(201)).body;
    const client = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente Fin', document: '52998224725', email: 'fin@cliente.com.br' }).expect(201)).body;

    await ag.post('/finance/entries').send({ type: 'receita', description: 'xx', categoryId: cat(setup, 'honorarios'), competence: month, dueDate: day(), amount: '10.005' }).expect(400);
    await ag.post('/finance/entries').send({ type: 'despesa', description: 'Errada', categoryId: cat(setup, 'honorarios'), competence: month, dueDate: day(), amount: '10.00' }).expect(400);

    const g = (await ag.post('/finance/entries').send({ type: 'receita', nature: 'honorario', description: 'Honorários', contactId: client.id, categoryId: cat(setup, 'honorarios'), accountId: acc.id, competence: month, dueDate: day(-1), amount: '1000.00', installments: 3 }).expect(201)).body;
    expect(g.entries.map((e: any) => e.amount)).toEqual(['333.33', '333.33', '333.34']);
    const e1 = g.entries[0];

    await adv.ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '1.00', occurredAt: day(), method: 'pix' }).expect(403);
    await ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '100.00', occurredAt: day(2), method: 'pix' }).expect(400); // data futura
    const p1 = (await ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '100.10', occurredAt: day(), method: 'pix' }).expect(201)).body;
    expect(p1.status).toBe('parcial');
    const p2 = (await ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '300.00', occurredAt: day(), method: 'pix' }).expect(201)).body;
    expect(p2).toMatchObject({ status: 'realizado', movement: { amount: '233.23' }, credit: { kind: 'credito', amount: '66.77' } });
    await ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '1.00', occurredAt: day(), method: 'pix' }).expect(409);

    // valor travado depois de pagamento; cancelamento só sem valor pago
    await ag.patch(`/finance/entries/${e1.id}`).send({ amount: '999.00' }).expect(409);
    await ag.post(`/finance/entries/${e1.id}/cancel`).send({ reason: 'Teste' }).expect(409);
    const rev = (await ag.post(`/finance/movements/${p2.movement.id}/reverse`).send({ reason: 'Pix devolvido' }).expect(201)).body;
    expect(rev).toMatchObject({ status: 'parcial', movement: { kind: 'estorno', amount: '233.23' } });
    await ag.post(`/finance/movements/${p2.movement.id}/reverse`).send({ reason: 'De novo' }).expect(409);
    const det = (await ag.get(`/finance/entries/${e1.id}`).expect(200)).body;
    expect(det.movements.map((m: any) => m.kind).sort()).toEqual(['estorno', 'pagamento', 'pagamento']);

    // categoria com lançamentos: não exclui; revisão cria versão nova e a antiga deixa de aceitar lançamentos
    await ag.delete(`/finance/categories/${cat(setup, 'honorarios')}`).expect(409);
    const v2 = (await ag.post(`/finance/categories/${cat(setup, 'honorarios')}/revise`).send({ name: 'Honorários contratuais' }).expect(201)).body;
    expect(v2.version).toBe(2);
    await ag.post('/finance/entries').send({ type: 'receita', description: 'Com versão antiga', categoryId: cat(setup, 'honorarios'), competence: month, dueDate: day(), amount: '10.00' }).expect(400);
    const unused = (await ag.post('/finance/categories').send({ name: 'Categoria sem uso', type: 'despesa' }).expect(201)).body;
    await ag.delete(`/finance/categories/${unused.id}`).expect(200);

    // adiantamento do cliente e custa paga com ele: não são receita nem despesa do escritório
    const adv1 = (await ag.post('/finance/entries').send({ type: 'receita', nature: 'adiantamento_cliente', description: 'Adiantamento para custas', contactId: client.id, categoryId: cat(setup, 'adiantamento_cliente'), competence: month, dueDate: day(), amount: '500.00' }).expect(201)).body;
    await ag.post(`/finance/entries/${adv1.id}/settle`).send({ amount: '500.00', occurredAt: day(), method: 'transferencia' }).expect(201);
    await ag.post('/finance/entries').send({ type: 'despesa', nature: 'custa', expenseClass: 'reembolsavel', description: 'Custas sem cliente', categoryId: cat(setup, 'custas_processuais'), competence: month, dueDate: day(), amount: '80.00' }).expect(400);
    const custa = (await ag.post('/finance/entries').send({ type: 'despesa', nature: 'custa', expenseClass: 'adiantado_cliente', description: 'Guia de custas', contactId: client.id, categoryId: cat(setup, 'custas_processuais'), competence: month, dueDate: day(), amount: '120.00' }).expect(201)).body;
    expect(custa.reimburseStatus).toBe('pendente');
    const s = (await ag.get(`/finance/summary?month=${month}`).expect(200)).body;
    expect(s.competence).toMatchObject({ advances: '500.00', expenses: '0.00', clientCosts: '120.00' });
    expect(s.cash.clientFunds).toBe('566.77'); // adiantamento + crédito do excedente
    expect(s.cash.in).toBe('100.10'); // 100,10 + 233,23 − 233,23 (estorno)

    // exportação CSV protege contra injeção de fórmula
    await ag.post('/finance/entries').send({ type: 'despesa', description: '=HYPERLINK("x")', categoryId: cat(setup, 'tecnologia'), competence: month, dueDate: day(), amount: '1.00' }).expect(201);
    const csv = await ag.get(`/finance/export.csv?from=${day(-40)}&to=${day(90)}`).expect(200);
    expect(csv.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.text).toContain('"333,34"');
  });

  it('timesheet sem sobreposição, aprovação por outra pessoa, fatura de horas e êxito só após confirmação', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_t_${Date.now()}@teste.com.br`, 'advogado');
    const fin = await invite(ag, app, mail, `fin_t_${Date.now()}@teste.com.br`, 'financeiro');
    const client = (await ag.post('/contacts').send({ kind: 'PJ', name: 'Empresa Cliente', document: '11222333000181', email: 'pj@cliente.com.br' }).expect(201)).body;

    const fee = (await ag.post('/finance/fees').send({ contactId: client.id, modality: 'hora', description: 'Consultoria por hora', hourlyRate: '350.00' }).expect(201)).body;
    const t0 = new Date(Date.now() - 6 * 3_600_000);
    const at = (h: number) => new Date(t0.getTime() + h * 3_600_000).toISOString();
    const h1 = (await adv.ag.post('/timesheet').send({ startedAt: at(0), endedAt: at(1.5), description: 'Parecer', contactId: client.id }).expect(201)).body;
    expect(h1).toMatchObject({ minutes: 90, rate: '350' });
    const clash = (await adv.ag.post('/timesheet').send({ startedAt: at(1), endedAt: at(2), description: 'Reunião', contactId: client.id }).expect(409)).body;
    expect(clash.conflicts.map((c: any) => c.id)).toEqual([h1.id]);
    await adv.ag.post('/timesheet').send({ startedAt: at(2), minutes: 60 * 17, description: 'Longo' }).expect(400);
    await adv.ag.post('/timesheet').send({ startedAt: new Date(Date.now() + 3_600_000).toISOString(), minutes: 30, description: 'Futuro' }).expect(400);
    const h2 = (await adv.ag.post('/timesheet').send({ startedAt: at(1.5), endedAt: at(2), description: 'Reunião', contactId: client.id }).expect(201)).body;

    // não faturável sem aprovação
    await ag.post('/finance/invoices').send({ contactId: client.id, dueDate: day(10), timeEntryIds: [h1.id] }).expect(409);
    expect((await adv.ag.post('/timesheet/submit').send({ ids: [h1.id, h2.id] }).expect(201)).body.submitted).toBe(2);
    await adv.ag.post('/timesheet/review').send({ ids: [h1.id], decision: 'aprovar' }).expect(403);
    await fin.ag.post('/timesheet/review').send({ ids: [h2.id], decision: 'rejeitar' }).expect(400); // rejeição sem motivo
    await fin.ag.post('/timesheet/review').send({ ids: [h2.id], decision: 'rejeitar', note: 'Sem cliente presente' }).expect(201);
    await fin.ag.post('/timesheet/review').send({ ids: [h1.id], decision: 'aprovar' }).expect(201);
    expect((await adv.ag.get('/timesheet').expect(200)).body.rows.map((r: any) => r.status).sort()).toEqual(['aprovado', 'rejeitado']);

    const inv = (await fin.ag.post('/finance/invoices').send({
      contactId: client.id, dueDate: day(10), timeEntryIds: [h1.id], items: [{ description: 'Despesas de viagem', quantity: '1', unitPrice: '100.00' }],
      discount: '25.00', taxes: [{ name: 'IRRF', rate: '1.5', withheld: true }, { name: 'ISS', rate: '5', withheld: false }],
    }).expect(201)).body;
    // 1,5h × 350 = 525 + 100 − 25 = 600; IRRF retido 9,00 => 591,00
    expect(inv).toMatchObject({ subtotal: '625', discount: '25', total: '591', status: 'rascunho' });
    const pdf = await fin.ag.get(`/finance/invoices/${inv.id}/pdf`).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const issued = (await fin.ag.post(`/finance/invoices/${inv.id}/issue`).send({}).expect(201)).body;
    await fin.ag.post(`/finance/invoices/${inv.id}/issue`).send({}).expect(409);
    expect((await fin.ag.get(`/finance/entries/${issued.entryId}`).expect(200)).body).toMatchObject({ amount: '591', originKey: `invoice:${inv.id}` });
    await fin.ag.post('/finance/invoices').send({ contactId: client.id, dueDate: day(10), timeEntryIds: [h1.id] }).expect(409); // já faturada

    // êxito: nada é lançado até a confirmação; confirmar duas vezes não duplica
    const ex = (await ag.post('/finance/fees').send({ contactId: client.id, modality: 'exito', description: 'Êxito na ação', successPercent: '20', successTrigger: 'Trânsito em julgado favorável' }).expect(201)).body;
    expect((await ag.get(`/finance/entries?contactId=${client.id}&nature=honorario`).expect(200)).body.total).toBe(1); // só a fatura
    await adv.ag.post(`/finance/fees/${ex.id}/success`).send({ baseAmount: '10000.00', evidence: 'Certidão', dueDate: day(15) }).expect(403);
    expect((await fin.ag.post(`/finance/fees/${ex.id}/success`).send({ baseAmount: '12345.67', evidence: 'Certidão de trânsito juntada', dueDate: day(15) }).expect(201)).body.amount).toBe('2469.13');
    await fin.ag.post(`/finance/fees/${ex.id}/success`).send({ baseAmount: '1.00', evidence: 'De novo', dueDate: day(15) }).expect(409);
    expect(fee.modality).toBe('hora');
  });

  it('Asaas: chave validada, cobrança única por lançamento, pagamento só pelo provedor, webhook autenticado e idempotente, estorno confirmado pelo provedor', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const setup = (await ag.get('/finance/setup').expect(200)).body;
    const client = (await ag.post('/contacts').send({ kind: 'PF', name: 'Pagador', document: '52998224725', email: 'pagador@cliente.com.br' }).expect(201)).body;
    const e = (await ag.post('/finance/entries').send({ type: 'receita', nature: 'honorario', description: 'Parcela', contactId: client.id, categoryId: cat(setup, 'honorarios'), competence: month, dueDate: day(5), amount: '250.50' }).expect(201)).body;

    await ag.post(`/finance/entries/${e.id}/charge`).send({ method: 'pix' }).expect(503); // sem conta conectada
    await ag.post('/providers/asaas').send({ environment: 'sandbox', apiKey: 'chave-errada-000000000' }).expect(422);
    const conn = (await ag.post('/providers/asaas').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201)).body;
    expect(conn.webhookHeader).toBe('asaas-access-token');

    const ch = (await ag.post(`/finance/entries/${e.id}/charge`).send({ method: 'pix' }).expect(201)).body;
    expect(ch).toMatchObject({ status: 'pendente', amount: '250.5', method: 'pix' });
    expect(ch.pixPayload).toMatch(/^00020126/);
    const pay = mock.payments.get(ch.externalId)!;
    expect(pay).toMatchObject({ value: 250.5, billingType: 'PIX', externalReference: ch.id });
    expect(mock.customers.find((c) => c.id === pay.customer)!.externalReference).toBe(client.id);
    await ag.post(`/finance/entries/${e.id}/charge`).send({ method: 'boleto' }).expect(409); // uma ativa por lançamento
    await ag.post(`/finance/entries/${e.id}/settle`).send({ amount: '1.00', occurredAt: day(), method: 'pix' }).expect(409); // baixa manual bloqueada com cobrança ativa
    await ag.patch(`/finance/entries/${e.id}`).send({ dueDate: day(9) }).expect(409);

    const hook = `/api/webhooks/asaas/${conn.id}`;
    const http = app.getHttpServer();
    const body = { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: ch.externalId, status: 'RECEIVED', value: 250.5 } };
    await request(http).post(hook).set('asaas-access-token', 'falso').send(body).expect(401);
    // webhook "diz" que pagou, mas o provedor ainda não confirma: nada é baixado
    await request(http).post(hook).set('asaas-access-token', conn.webhookToken).send(body).expect(200);
    expect((await ag.get(`/finance/entries/${e.id}`).expect(200)).body.status).toBe('previsto');

    mock.pay(ch.externalId);
    const body2 = { ...body, id: 'evt_2' };
    expect((await request(http).post(hook).set('asaas-access-token', conn.webhookToken).send(body2).expect(200)).body.result).toMatchObject({ status: 'recebida', movements: 1 });
    expect((await request(http).post(hook).set('asaas-access-token', conn.webhookToken).send(body2).expect(200)).body).toMatchObject({ duplicate: true });
    await ag.post(`/finance/charges/${ch.id}/refresh`).send({}).expect(201); // reconsulta não duplica
    const paid = (await ag.get(`/finance/entries/${e.id}`).expect(200)).body;
    expect(paid.status).toBe('realizado');
    expect(paid.movements.filter((m: any) => m.kind === 'pagamento')).toHaveLength(1);
    expect(paid.movements[0]).toMatchObject({ source: 'asaas', amount: '250.5' });

    // pagamento do provedor não se estorna "na mão"
    await ag.post(`/finance/movements/${paid.movements[0].id}/reverse`).send({ reason: 'Teste' }).expect(409);
    // pedido de estorno: só registra quando o Asaas conclui
    await ag.post(`/finance/charges/${ch.id}/refund`).send({ reason: 'Cliente desistiu' }).expect(201);
    expect((await ag.get(`/finance/entries/${e.id}`).expect(200)).body.status).toBe('realizado');
    mock.refundDone(ch.externalId);
    await request(http).post(hook).set('asaas-access-token', conn.webhookToken).send({ id: 'evt_3', event: 'PAYMENT_REFUNDED', payment: { id: ch.externalId } }).expect(200);
    const refunded = (await ag.get(`/finance/entries/${e.id}`).expect(200)).body;
    expect(refunded.status).toBe('previsto');
    expect(refunded.movements.map((m: any) => m.kind).sort()).toEqual(['estorno', 'pagamento']);

    // cancelamento consulta o provedor antes
    const e2 = (await ag.post('/finance/entries').send({ type: 'receita', description: 'Outra', contactId: client.id, categoryId: cat(setup, 'honorarios'), competence: month, dueDate: day(5), amount: '10.00' }).expect(201)).body;
    const ch2 = (await ag.post(`/finance/entries/${e2.id}/charge`).send({ method: 'boleto' }).expect(201)).body;
    expect(ch2.bankSlipUrl).toBeTruthy();
    await ag.post(`/finance/charges/${ch2.id}/cancel`).send({ reason: 'Emitida por engano' }).expect(201);
    expect(mock.payments.get(ch2.externalId)!.deleted).toBe(true);
    await ag.post(`/finance/entries/${e2.id}/charge`).send({ method: 'pix' }).expect(201); // nova cobrança permitida após cancelar

    // rotação de chave: a anterior deixa de autenticar webhooks
    const conn2 = (await ag.post('/providers/asaas').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201)).body;
    await request(http).post(hook).set('asaas-access-token', conn.webhookToken).send({ id: 'evt_4', event: 'PAYMENT_UPDATED', payment: { id: ch.externalId } }).expect(401);
    await request(http).post(`/api/webhooks/asaas/${conn2.id}`).set('asaas-access-token', conn2.webhookToken).send({ id: 'evt_4', event: 'PAYMENT_UPDATED', payment: { id: ch.externalId } }).expect(200);

    // outro escritório não vê nada disso
    const other = await signupAndLogin(app, mail);
    await other.ag.get(`/finance/entries/${e.id}`).expect(404);
    expect((await other.ag.get('/finance/entries').expect(200)).body.total).toBe(0);
    await other.ag.post(`/finance/charges/${ch.id}/refresh`).send({}).expect(404);
  });

  it('régua de cobrança: só nos marcos, sem excesso, respeita opt-out e registra tudo', async () => {
    const { ag, orgId } = await signupAndLogin(app, mail);
    const setup = (await ag.get('/finance/setup').expect(200)).body;
    const c1 = (await ag.post('/contacts').send({ kind: 'PF', name: 'Devedor', email: 'devedor@cliente.com.br' }).expect(201)).body;
    const c2 = (await ag.post('/contacts').send({ kind: 'PF', name: 'Não quer', email: 'naoquer@cliente.com.br' }).expect(201)).body;
    await ag.patch(`/contacts/${c2.id}`).send({ billingOptOut: true }).expect(200);
    const mk = (contactId: string) => ag.post('/finance/entries').send({ type: 'receita', description: 'Mensalidade', contactId, categoryId: cat(setup, 'honorarios'), competence: month, dueDate: '2027-03-10', amount: '199.90' }).expect(201);
    const e1 = (await mk(c1.id)).body;
    await mk(c2.id);
    await ag.post('/finance/dunning-rules').send({ name: 'Padrão', offsets: [-3, 0, 5], subject: 'Lembrete: {descricao}', body: 'Olá {cliente.nome}, valor {valor} vence em {vencimento}.', minIntervalDays: 2, maxPerEntry: 2, active: true }).expect(201);

    const billing = app.get(BillingService);
    const count = () => mail.sent.filter((m) => m.to === 'devedor@cliente.com.br').length;
    expect(await billing.runDunning(orgId, '2027-03-01')).toMatchObject({ sent: 0 });
    expect(await billing.runDunning(orgId, '2027-03-07')).toMatchObject({ sent: 1, skipped: 1 });
    expect(mail.sent.at(-1)!.text).toMatch(/Olá Devedor, valor R\$\s?199,90 vence em 10\/03\/2027/);
    expect(await billing.runDunning(orgId, '2027-03-07')).toMatchObject({ sent: 0 }); // mesmo dia: não repete
    expect(await billing.runDunning(orgId, '2027-03-08')).toMatchObject({ sent: 0 });
    expect((await billing.runDunning(orgId, '2027-03-10')).sent).toBe(1);
    expect((await billing.runDunning(orgId, '2027-03-15')).sent).toBe(0); // limite de 2 por lançamento
    expect(count()).toBe(2);
    expect(mail.sent.some((m) => m.to === 'naoquer@cliente.com.br')).toBe(false);
    // quitado: não recebe mais lembretes
    await ag.post(`/finance/entries/${e1.id}/settle`).send({ amount: '199.90', occurredAt: day(), method: 'pix' }).expect(201);
    const sends = (await ag.get(`/finance/entries/${e1.id}`).expect(200)).body.sends;
    expect(sends.map((s: any) => [s.offset, s.status])).toEqual([[0, "enviado"], [-3, "enviado"]]);
    expect((await billing.runDunning(orgId, "2027-03-15")).sent).toBe(0);
  });

  it('conciliação: importa OFX/CSV sem duplicar, sugere, concilia com auditoria e desfaz', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const setup = (await ag.get('/finance/setup').expect(200)).body;
    const acc = (await ag.post('/finance/accounts').send({ name: 'Banco', kind: 'banco' }).expect(201)).body;
    const client = (await ag.post('/contacts').send({ kind: 'PF', name: 'Conciliado' }).expect(201)).body;
    const e = (await ag.post('/finance/entries').send({ type: 'receita', description: 'Honorário março', contactId: client.id, categoryId: cat(setup, 'honorarios'), accountId: acc.id, competence: month, dueDate: day(-2), amount: '1500.00' }).expect(201)).body;
    const d = day(-1).replace(/-/g, '');
    const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>\n<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>${d}120000<TRNAMT>1500.00<FITID>A1<MEMO>PIX RECEBIDO CONCILIADO\n</STMTTRN>\n<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${d}<TRNAMT>-35.90<FITID>A2<MEMO>TARIFA\n</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    expect((await ag.post(`/finance/accounts/${acc.id}/statements`).attach('file', Buffer.from(ofx), 'extrato.ofx').expect(201)).body).toMatchObject({ lines: 2, imported: 2 });
    expect((await ag.post(`/finance/accounts/${acc.id}/statements`).attach('file', Buffer.from(ofx), 'extrato.ofx').expect(201)).body).toMatchObject({ imported: 0, duplicates: 2 });
    const csv = `data;descrição;valor\n${day(-1).split('-').reverse().join('/')};Depósito;"1.234,56"\n`;
    expect((await ag.post(`/finance/accounts/${acc.id}/statements`).attach('file', Buffer.from(csv), 'extrato.csv').expect(201)).body).toMatchObject({ imported: 1 });

    const st = (await ag.get(`/finance/accounts/${acc.id}/statement?status=pendente`).expect(200)).body;
    const pix = st.lines.find((l: any) => l.fitId === 'A1');
    expect(st.suggestions[pix.id]).toEqual([expect.objectContaining({ kind: 'lancamento', id: e.id })]);
    const tarifa = st.lines.find((l: any) => l.fitId === 'A2');
    await ag.post(`/finance/statement-lines/${tarifa.id}/reconcile`).send({ entryId: e.id }).expect(400); // sentido errado
    const r = (await ag.post(`/finance/statement-lines/${pix.id}/reconcile`).send({ entryId: e.id, note: 'Pix do cliente' }).expect(201)).body;
    expect((await ag.get(`/finance/entries/${e.id}`).expect(200)).body.status).toBe('realizado');
    await ag.post(`/finance/statement-lines/${pix.id}/reconcile`).send({ movementId: r.movementId }).expect(409);
    await ag.post(`/finance/statement-lines/${tarifa.id}/ignore`).send({ note: 'Tarifa lançada à parte' }).expect(201);
    await ag.post(`/finance/statement-lines/${pix.id}/undo`).send({ reason: 'Conferência' }).expect(201);
    expect((await ag.post(`/finance/statement-lines/${pix.id}/reconcile`).send({ movementId: r.movementId }).expect(201)).body.movementId).toBe(r.movementId);
    const audit = (await ag.get('/audit?entityType=statement_line').expect(200)).body;
    expect(JSON.stringify(audit)).toMatch(/fin\.reconcile\.undo/);
    expect((await ag.get(`/finance/summary?month=${month}`).expect(200)).body.cash.reconciled).toBe(1);
  });
});
