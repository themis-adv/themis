import { INestApplication } from '@nestjs/common';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';
import { MockProviders, SIGNED_PDF, VALID_KEY } from './mock-providers';

describe('Contratos e assinatura (14) com ZapSign (servidor simulado)', () => {
  let app: INestApplication;
  let mail: FakeMail;
  let mock: MockProviders;

  beforeAll(async () => {
    mock = await new MockProviders().start();
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(async () => { await app.close(); await mock.stop(); });

  it('fluxo completo: revisão, aprovação por outra pessoa, envio travado, webhook idempotente, PDF assinado, parcelas sem duplicar e aditivo', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_c_${Date.now()}@teste.com.br`, 'advogado');

    // Sem conta conectada não há envio; chave errada não é guardada
    await ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: 'chave-errada-0000000000' }).expect(422);
    expect((await ag.get('/providers/zapsign').expect(200)).body.configured).toBe(false);
    await adv.ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(403);
    const conn = (await ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201)).body;
    expect(conn).toMatchObject({ secretHint: '0001', webhookHeader: 'x-themis-webhook-token' });
    expect(conn.webhookToken).toHaveLength(43);
    expect(JSON.stringify((await ag.get('/providers/zapsign').expect(200)).body)).not.toContain(VALID_KEY);

    const contact = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente Contrato', document: '52998224725', email: 'cliente@contrato.com.br' }).expect(201)).body;
    const base = {
      kind: 'honorarios', title: 'Honorários ação indenizatória', contactId: contact.id, responsibleId: adv.userId, scope: 'Ação de indenização por danos morais',
      signers: [{ name: 'Cliente Contrato', email: 'cliente@contrato.com.br' }], fees: { modality: 'parcelado', total: '3000.00', installments: 3, firstDueDate: '2027-01-10' },
      html: '<p>Contrato de honorários entre as partes.</p><script>x()</script>',
    };
    const c = (await adv.ag.post('/contracts').send(base).expect(201)).body;
    expect(c).toMatchObject({ status: 'rascunho', currentVersion: 1, number: 1 });

    await adv.ag.post(`/contracts/${c.id}/send`).send({}).expect(409); // não aprovado
    await adv.ag.post(`/contracts/${c.id}/transition`).send({ to: 'aprovado' }).expect(409); // pula revisão
    await adv.ag.post(`/contracts/${c.id}/transition`).send({ to: 'em_revisao' }).expect(201);
    await adv.ag.post(`/contracts/${c.id}/transition`).send({ to: 'aprovado' }).expect(403); // autor da versão não aprova
    await ag.post(`/contracts/${c.id}/transition`).send({ to: 'rascunho' }).expect(400); // devolução sem motivo
    await ag.post(`/contracts/${c.id}/transition`).send({ to: 'aprovado' }).expect(201);

    // edição depois de aprovado volta para rascunho (nova versão), exigindo nova aprovação
    await adv.ag.put(`/contracts/${c.id}/text`).send({ html: '<p>Contrato de honorários entre as partes, cláusula nova.</p>', baseVersion: 1 }).expect(200);
    let det = (await ag.get(`/contracts/${c.id}`).expect(200)).body;
    expect(det).toMatchObject({ status: 'rascunho', currentVersion: 2 });
    await adv.ag.post(`/contracts/${c.id}/transition`).send({ to: 'em_revisao' }).expect(201);
    await ag.post(`/contracts/${c.id}/transition`).send({ to: 'aprovado' }).expect(201);

    // falha do provedor não muda o contrato
    mock.failNextCreate = true;
    await ag.post(`/contracts/${c.id}/send`).send({ expiresInDays: 10 }).expect(502);
    expect((await ag.get(`/contracts/${c.id}`).expect(200)).body.status).toBe('aprovado');

    const sig = (await ag.post(`/contracts/${c.id}/send`).send({ expiresInDays: 10 }).expect(201)).body;
    expect(sig).toMatchObject({ status: 'aguardando', level: 'simples', version: 2 });
    expect(sig.signers[0]).toMatchObject({ hasLink: true });
    expect(JSON.stringify(sig)).not.toContain('sign_url');
    expect(JSON.stringify(sig)).not.toContain('zapsign.test/verificar');
    const doc = mock.docs.get(sig.externalId)!;
    expect(doc.signers[0].auth_mode).toBe('assinaturaTela');
    expect(doc.external_id).toBe(sig.id);
    det = (await ag.get(`/contracts/${c.id}`).expect(200)).body;
    expect(det).toMatchObject({ status: 'enviado', sentVersion: 2 });

    // versão enviada é travada
    await adv.ag.put(`/contracts/${c.id}/text`).send({ html: '<p>mudança</p>', baseVersion: 2 }).expect(409);
    await adv.ag.patch(`/contracts/${c.id}`).send({ scope: 'outro' }).expect(409);

    // webhook: token errado => 401; credencial inexistente => 401
    const hook = `/api/webhooks/zapsign/${conn.id}`;
    const request = (await import('supertest')).default;
    const http = app.getHttpServer();
    await request(http).post(hook).set('x-themis-webhook-token', 'errado').send({ event_type: 'doc_signed', token: doc.token }).expect(401);
    await request(http).post(hook).send({ event_type: 'doc_signed', token: doc.token }).expect(401);

    // webhook chega antes da assinatura: o THEMIS consulta a API e nada muda
    await request(http).post(hook).set('x-themis-webhook-token', conn.webhookToken).send({ event_type: 'doc_viewed', token: doc.token }).expect(200);
    expect((await ag.get(`/contracts/${c.id}`).expect(200)).body.status).toBe('enviado');

    mock.sign(doc.token);
    const signedBody = { event_type: 'doc_signed', token: doc.token, status: 'signed' };
    const r1 = (await request(http).post(hook).set('x-themis-webhook-token', conn.webhookToken).send(signedBody).expect(200)).body;
    expect(r1.result).toMatchObject({ status: 'concluido', changed: true });
    const r2 = (await request(http).post(hook).set('x-themis-webhook-token', conn.webhookToken).send(signedBody).expect(200)).body;
    expect(r2).toMatchObject({ duplicate: true });
    det = (await ag.get(`/contracts/${c.id}`).expect(200)).body;
    expect(det).toMatchObject({ status: 'assinado', signedVersion: 2 });
    expect(det.documentId).toBeTruthy();
    const file = await ag.get(`/documents/${det.documentId}/versions/1/file`).expect(200);
    expect(Buffer.from(file.body).equals(SIGNED_PDF)).toBe(true);
    expect(det.events.map((e: any) => e.toStatus)).toEqual(expect.arrayContaining(['rascunho', 'em_revisao', 'aprovado', 'enviado', 'assinado']));
    // sincronização manual depois de concluído não duplica nada
    await ag.post(`/contracts/signatures/${sig.id}/sync`).send({}).expect(201);
    expect((await ag.get(`/documents/${det.documentId}`).expect(200)).body.versions).toHaveLength(1);

    // contrato assinado não é reescrito
    await adv.ag.put(`/contracts/${c.id}/text`).send({ html: '<p>x</p>', baseVersion: 2 }).expect(409);

    // parcelas: prévia, confirmação, reprocessamento sem duplicar
    const prev = (await ag.post(`/contracts/${c.id}/installments`).send({ confirm: false }).expect(201)).body;
    expect(prev.schedule.map((p: any) => [p.dueDate, p.amount])).toEqual([['2027-01-10', '1000.00'], ['2027-02-10', '1000.00'], ['2027-03-10', '1000.00']]);
    await adv.ag.post(`/contracts/${c.id}/installments`).send({ confirm: true }).expect(403); // advogado sem financeiro
    expect((await ag.post(`/contracts/${c.id}/installments`).send({ confirm: true }).expect(201)).body).toMatchObject({ created: 3, skipped: 0 });
    expect((await ag.post(`/contracts/${c.id}/installments`).send({ confirm: true }).expect(201)).body).toMatchObject({ created: 0, skipped: 3 });
    expect((await ag.get(`/finance/entries?contractId=${c.id}`).expect(200)).body.total).toBe(3);

    // aditivo: só sobre contrato assinado, do mesmo cliente
    const other = (await ag.post('/contacts').send({ kind: 'PF', name: 'Outra Pessoa' }).expect(201)).body;
    await ag.post('/contracts').send({ ...base, title: 'Aditivo', parentId: c.id, relation: 'aditivo', contactId: other.id, responsibleId: userId }).expect(400);
    const ad = (await ag.post('/contracts').send({ ...base, title: 'Aditivo de prazo', parentId: c.id, relation: 'aditivo', responsibleId: userId }).expect(201)).body;
    expect(ad).toMatchObject({ relation: 'aditivo', parentId: c.id, status: 'rascunho' });
  });

  it('níveis de assinatura: avançada exige CPF e usa token por e-mail; qualificada não é enviada pela integração; recusa volta para aprovado', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_c2_${Date.now()}@teste.com.br`, 'advogado');
    await ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201);
    const contact = (await ag.post('/contacts').send({ kind: 'PF', name: 'Fulano', document: '52998224725', email: 'f@c.com.br' }).expect(201)).body;
    const mk = async (signatureLevel: string, signers: object[]) => {
      const c = (await adv.ag.post('/contracts').send({ kind: 'prestacao_servicos', title: `Contrato ${signatureLevel}`, contactId: contact.id, responsibleId: adv.userId, scope: 'Consultoria', signatureLevel, signers, html: '<p>Texto</p>' }).expect(201)).body;
      await adv.ag.post(`/contracts/${c.id}/transition`).send({ to: 'em_revisao' }).expect(201);
      await ag.post(`/contracts/${c.id}/transition`).send({ to: 'aprovado' }).expect(201);
      return c;
    };
    const q = await mk('qualificada', [{ name: 'Fulano', email: 'f@c.com.br', cpf: '52998224725' }]);
    expect((await ag.post(`/contracts/${q.id}/send`).send({}).expect(422)).body.message).toMatch(/ICP-Brasil/);

    const noCpf = await mk('avancada', [{ name: 'Fulano', email: 'f@c.com.br' }]);
    await ag.post(`/contracts/${noCpf.id}/send`).send({}).expect(422);

    const av = await mk('avancada', [{ name: 'Fulano', email: 'f@c.com.br', cpf: '52998224725' }]);
    const sig = (await ag.post(`/contracts/${av.id}/send`).send({}).expect(201)).body;
    expect(mock.docs.get(sig.externalId)!.signers[0].auth_mode).toBe('assinaturaTela-tokenEmail');

    // lembrete: no máximo um a cada 24h
    await adv.ag.post(`/contracts/signatures/${sig.id}/remind`).send({}).expect(201);
    expect(mail.sent.at(-1)!.to).toBe('f@c.com.br');
    await adv.ag.post(`/contracts/signatures/${sig.id}/remind`).send({}).expect(409);

    mock.refuse(sig.externalId);
    expect((await ag.post(`/contracts/signatures/${sig.id}/sync`).send({}).expect(201)).body).toMatchObject({ status: 'recusado' });
    expect((await ag.get(`/contracts/${av.id}`).expect(200)).body.status).toBe('aprovado');

    // assinatura manual (qualificada colhida fora) exige PDF
    await ag.post(`/contracts/${q.id}/manual-signature`).field('level', 'qualificada').field('signedAt', '2026-12-01').attach('file', Buffer.from('não pdf'), { filename: 'a.pdf', contentType: 'application/pdf' }).expect(400);
    await ag.post(`/contracts/${q.id}/manual-signature`).field('level', 'qualificada').field('signedAt', '2026-12-01').attach('file', SIGNED_PDF, { filename: 'a.pdf', contentType: 'application/pdf' }).expect(201);
    expect((await ag.get(`/contracts/${q.id}`).expect(200)).body.status).toBe('assinado');
  });

  it('isolamento: outro escritório não vê contratos nem usa o webhook alheio', async () => {
    const a = await signupAndLogin(app, mail);
    const b = await signupAndLogin(app, mail);
    const conn = (await a.ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201)).body;
    const contact = (await a.ag.post('/contacts').send({ kind: 'PF', name: 'Sigiloso' }).expect(201)).body;
    const c = (await a.ag.post('/contracts').send({ kind: 'outro', title: 'Sigiloso', contactId: contact.id, responsibleId: a.userId, html: '<p>x</p>' }).expect(201)).body;
    await b.ag.get(`/contracts/${c.id}`).expect(404);
    expect((await b.ag.get('/contracts').expect(200)).body.total).toBe(0);
    const connB = (await b.ag.post('/providers/zapsign').send({ environment: 'sandbox', apiKey: VALID_KEY }).expect(201)).body;
    const request = (await import('supertest')).default;
    // token de B na credencial de A não autentica
    await request(app.getHttpServer()).post(`/api/webhooks/zapsign/${conn.id}`).set('x-themis-webhook-token', connB.webhookToken).send({ token: 'x' }).expect(401);
  });
});
