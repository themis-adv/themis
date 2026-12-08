import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { cnjCheckDigits } from '../../src/common/br-docs';
import { agent, createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const cnj = (n: string) => `${n}${cnjCheckDigits(n, '2024', '8', '26', '0100')}20248260100`;

describe('Portal do cliente (16): acesso, visibilidade, andamentos aprovados, pedidos, mensagens e link restrito', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('fluxo completo do portal com isolamento entre clientes e escritórios', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_p_${Date.now()}@teste.com.br`, 'auxiliar');
    const email = `cliente_${Date.now()}@cliente.com.br`;
    const cli = (await ag.post('/contacts').send({ kind: 'PF', name: 'Maria Cliente', email, isClient: true }).expect(201)).body;
    const other = (await ag.post('/contacts').send({ kind: 'PF', name: 'Outro Cliente', email: `outro_${Date.now()}@cliente.com.br`, isClient: true }).expect(201)).body;
    const kase = (await ag.post('/cases').send({ title: 'Caso da Maria', clientId: cli.id, responsibleId: userId }).expect(201)).body;
    const otherCase = (await ag.post('/cases').send({ title: 'Caso de outro', clientId: other.id, responsibleId: userId }).expect(201)).body;
    const proc = (await ag.post('/processes').send({ cnj: cnj('0000301'), caseId: kase.id, responsibleId: userId }).expect(201)).body;
    const otherProc = (await ag.post('/processes').send({ cnj: cnj('0000302'), caseId: otherCase.id, responsibleId: userId }).expect(201)).body;

    // só se libera caso/processo do próprio cliente
    await ag.post('/client-portal/accounts').send({ contactId: cli.id, grants: [{ entityType: 'case', entityId: otherCase.id }] }).expect(400);
    const acc = (await ag.post('/client-portal/accounts').send({ contactId: cli.id, grants: [{ entityType: 'case', entityId: kase.id }] }).expect(201)).body;
    expect(acc.status).toBe('convidado');
    await ag.post('/client-portal/accounts').send({ contactId: cli.id, grants: [{ entityType: 'case', entityId: kase.id }] }).expect(201); // reenviar convite antes do aceite

    // aceite do convite: link de uso único
    const tok = mail.lastLink(email, '/portal/convite?token');
    const pc = agent(app);
    await pc.post('/portal/accept-invite').send({ token: tok, password: 'fraca' }).expect(400);
    await pc.post('/portal/accept-invite').send({ token: tok, password: 'senhaCliente123' }).expect(200);
    await agent(app).post('/portal/accept-invite').send({ token: tok, password: 'senhaCliente123' }).expect(400);
    expect((await pc.get('/portal/me').expect(200)).body).toMatchObject({ name: 'Maria Cliente', email });

    // sessão do portal não abre rotas internas, e a interna não abre o portal
    await pc.get('/contacts').expect(401);
    await ag.get('/portal/me').expect(401);

    // o processo do caso liberado aparece; o de outro cliente não
    const home = (await pc.get('/portal/home').expect(200)).body;
    expect(home.processes.map((p: any) => p.id)).toEqual([proc.id]);
    await pc.get(`/portal/processes/${otherProc.id}`).expect(404);

    // andamento: rascunho invisível, publicação exige aprovação (auxiliar não publica)
    const up = (await aux.ag.post('/client-portal/updates').send({ processId: proc.id, sourceType: 'manual', title: 'Audiência marcada', body: 'O juiz marcou audiência de conciliação.' }).expect(201)).body;
    expect((await pc.get(`/portal/processes/${proc.id}`).expect(200)).body.updates).toHaveLength(0);
    await aux.ag.post(`/client-portal/updates/${up.id}/publish`).send({}).expect(403);
    await ag.post(`/client-portal/updates/${up.id}/publish`).send({}).expect(200);
    await ag.patch(`/client-portal/updates/${up.id}`).send({ body: 'mudou depois' }).expect(409);
    expect((await pc.get(`/portal/processes/${proc.id}`).expect(200)).body.updates.map((u: any) => u.title)).toEqual(['Audiência marcada']);
    await ag.post(`/client-portal/updates/${up.id}/withdraw`).send({ reason: 'Data errada' }).expect(200);
    expect((await pc.get(`/portal/processes/${proc.id}`).expect(200)).body.updates).toHaveLength(0);

    // documentos: só os marcados como visíveis ao cliente
    const hidden = (await ag.post('/documents').field('processId', proc.id).attach('file', Buffer.from('nota interna'), { filename: 'interna.txt', contentType: 'text/plain' }).expect(201)).body;
    const shown = (await ag.post('/documents').field('processId', proc.id).field('clientVisible', 'true').attach('file', Buffer.from('cópia da inicial'), { filename: 'inicial.txt', contentType: 'text/plain' }).expect(201)).body;
    const docs = (await pc.get('/portal/documents').expect(200)).body;
    expect(docs.map((d: any) => d.id)).toEqual([shown.id]);
    await pc.get(`/portal/documents/${hidden.id}/download`).expect(404);
    expect((await pc.get(`/portal/documents/${shown.id}/download`).expect(200)).text).toBe('cópia da inicial');

    // pedido de documento: envio do cliente, recusa com motivo reabre, aceite fecha
    const req = (await ag.post('/client-portal/requests').send({ contactId: cli.id, processId: proc.id, title: 'RG e CPF' }).expect(201)).body;
    expect(req.portal).toBe(true);
    await pc.post(`/portal/requests/${req.id}/upload`).attach('file', Buffer.from('rg'), { filename: 'rg.txt', contentType: 'text/plain' }).expect(201);
    await pc.post(`/portal/requests/${req.id}/upload`).attach('file', Buffer.from('rg'), { filename: 'rg.txt', contentType: 'text/plain' }).expect(409);
    await ag.post(`/client-portal/requests/${req.id}/review`).send({ decision: 'recusar' }).expect(400);
    await ag.post(`/client-portal/requests/${req.id}/review`).send({ decision: 'recusar', note: 'Ilegível' }).expect(200);
    expect((await pc.get('/portal/requests').expect(200)).body[0]).toMatchObject({ status: 'aberto', reviewNote: 'Ilegível' });
    await pc.post(`/portal/requests/${req.id}/upload`).attach('file', Buffer.from('rg legível'), { filename: 'rg2.txt', contentType: 'text/plain' }).expect(201);
    expect((await ag.post(`/client-portal/requests/${req.id}/review`).send({ decision: 'aceitar' }).expect(200)).body.status).toBe('aceito');
    // documento do cliente não fica visível a terceiros por padrão
    const sent = (await ag.get(`/documents?processId=${proc.id}`).expect(200)).body.rows.find((d: any) => d.source === 'cliente');
    expect(sent.clientVisible).toBe(false);

    // mensagens: entrada notifica; leitura registrada só quando o cliente abre
    await pc.post('/portal/messages').send({ body: 'Olá, alguma novidade?' }).expect(201);
    const m = (await ag.post('/client-portal/messages').send({ contactId: cli.id, channel: 'portal', body: 'Olá {cliente.nome}, sem novidades.' }).expect(201)).body;
    expect(m.readAt).toBeNull();
    const t1 = (await ag.get(`/client-portal/messages/${cli.id}`).expect(200)).body;
    expect(t1.rows.map((r: any) => r.direction)).toEqual(['entrada', 'saida']);
    expect(t1.channels).toMatchObject({ portal: true, email: false }); // sem base legal registrada
    await ag.post('/client-portal/messages').send({ contactId: cli.id, channel: 'email', body: 'Teste' }).expect(400);
    await pc.get('/portal/messages').expect(200);
    expect((await ag.get(`/client-portal/messages/${cli.id}`).expect(200)).body.rows[1].readAt).not.toBeNull();
    // e-mail com base legal; oposição bloqueia
    await ag.patch(`/contacts/${cli.id}`).send({ consentNotes: 'Contrato de honorários, cláusula 9' }).expect(200);
    const tpl = (await ag.post('/client-portal/templates').send({ name: 'Aviso', channel: 'email', subject: 'Aviso — {escritorio.nome}', body: 'Prezado(a) {cliente.nome}, seu processo {processo.numero} teve andamento.' }).expect(201)).body;
    const em = (await ag.post('/client-portal/messages').send({ contactId: cli.id, channel: 'email', templateId: tpl.id, processId: proc.id }).expect(201)).body;
    expect(em).toMatchObject({ status: 'enviada', readAt: null });
    expect(mail.sent.at(-1)!.text).toContain('Prezado(a) Maria Cliente');
    await aux.ag.post('/client-portal/templates').send({ name: 'Outro', channel: 'email', body: 'xxx yyy' }).expect(403);
    await ag.patch(`/contacts/${cli.id}`).send({ messagingOptOut: true }).expect(200);
    await ag.post('/client-portal/messages').send({ contactId: cli.id, channel: 'email', body: 'Teste' }).expect(400);

    // link de visão restrita: só seções escolhidas; documento invisível não entra; revogado = 404
    await ag.post('/client-portal/links').send({ processId: proc.id, expiresInDays: 7, sections: { status: true, updates: false, events: false, documentIds: [hidden.id] } }).expect(400);
    await ag.post('/client-portal/links').send({ processId: proc.id, expiresInDays: 60, sections: { status: true, updates: false, events: false, documentIds: [] } }).expect(400);
    const link = (await ag.post('/client-portal/links').send({ processId: proc.id, expiresInDays: 7, sections: { status: true, updates: false, events: false, documentIds: [shown.id] } }).expect(201)).body;
    const ltoken = link.url.split('/').pop();
    const pub = (await request(app.getHttpServer()).get(`/api/public/case-links/${ltoken}`).expect(200)).body;
    expect(pub).toMatchObject({ updates: null, events: null, documents: [{ id: shown.id }] });
    await request(app.getHttpServer()).get(`/api/public/case-links/${ltoken}/documents/${hidden.id}`).expect(404);
    await request(app.getHttpServer()).get(`/api/public/case-links/${ltoken}/documents/${shown.id}`).expect(200);
    await ag.post(`/client-portal/links/${link.id}/revoke`).send({}).expect(200);
    await request(app.getHttpServer()).get(`/api/public/case-links/${ltoken}`).expect(404);

    // suspensão derruba a sessão na hora; outro escritório não vê a conta
    const stranger = await signupAndLogin(app, mail);
    expect((await stranger.ag.get('/client-portal/accounts').expect(200)).body).toHaveLength(0);
    await stranger.ag.post(`/client-portal/accounts/${acc.id}/status`).send({ active: false, reason: 'teste' }).expect(404);
    await ag.post(`/client-portal/accounts/${acc.id}/status`).send({ active: false, reason: 'Fim do contrato' }).expect(200);
    await pc.get('/portal/me').expect(401);
    await agent(app).post('/portal/login').send({ email, password: 'senhaCliente123' }).expect(401);
    await ag.post(`/client-portal/accounts/${acc.id}/status`).send({ active: true, reason: 'Retomado' }).expect(200);
    const pc2 = agent(app);
    await pc2.post('/portal/login').send({ email, password: 'senhaCliente123' }).expect(200);
    await pc2.get('/portal/home').expect(200);
  });

  it('bloqueio após tentativas, redefinição genérica e limite do plano', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const email = `lock_${Date.now()}@cliente.com.br`;
    const cli = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente Lock', email, isClient: true }).expect(201)).body;
    const kase = (await ag.post('/cases').send({ title: 'Caso', clientId: cli.id, responsibleId: userId }).expect(201)).body;
    const noEmail = (await ag.post('/contacts').send({ kind: 'PF', name: 'Sem Email' }).expect(201)).body;
    await ag.post('/client-portal/accounts').send({ contactId: noEmail.id, grants: [] }).expect(400);
    await ag.post('/client-portal/accounts').send({ contactId: cli.id, grants: [{ entityType: 'case', entityId: kase.id }] }).expect(201);
    const pc = agent(app);
    await pc.post('/portal/accept-invite').send({ token: mail.lastLink(email, '/portal/convite?token'), password: 'senhaCliente123' }).expect(200);

    for (let i = 0; i < 5; i++) await agent(app).post('/portal/login').send({ email, password: 'errada123456' }).expect(401);
    const locked = await agent(app).post('/portal/login').send({ email, password: 'senhaCliente123' }).expect(401);
    expect(locked.body.message).toMatch(/bloqueado/);

    // "esqueci a senha" responde igual para e-mail inexistente
    expect((await agent(app).post('/portal/forgot').send({ email: 'ninguem@x.com.br' }).expect(200)).body).toEqual({ ok: true });
    await agent(app).post('/portal/forgot').send({ email }).expect(200);
    const reset = mail.lastLink(email, '/portal/convite?token');
    await agent(app).post('/portal/accept-invite').send({ token: reset, password: 'novaSenha12345' }).expect(200);
    await pc.get('/portal/me').expect(401); // redefinir encerra sessões antigas
  });
});
