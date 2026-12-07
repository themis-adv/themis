import { INestApplication } from '@nestjs/common';
import { cnjCheckDigits } from '../../src/common/br-docs';
import { DatajudClient } from '../../src/integrations/datajud';
import { ProcessesService } from '../../src/processes/processes.service';
import { agent, Agent, createApp, FakeMail, resetDb, signupAndLogin } from './helpers';

const cnj = (n: string, j = '8', tr = '26') => `${n}${cnjCheckDigits(n, '2024', j, tr, '0100')}2024${j}${tr}0100`;

async function invite(admin: Agent, app: INestApplication, mail: FakeMail, email: string, roleKey: string) {
  const roles = (await admin.get('/roles').expect(200)).body;
  await admin.post('/members/invite').send({ email, roleId: roles.find((r: any) => r.key === roleKey).id }).expect(201);
  const ag = agent(app);
  await ag.post(`/invites/${mail.lastLink(email, '/convite?token')}/accept-new`).send({ name: email.split('@')[0], password: 'senhaForte123', acceptTerms: true }).expect(201);
  await ag.post('/auth/login').send({ email, password: 'senhaForte123' }).expect(200);
  const me = (await ag.get('/auth/me').expect(200)).body;
  return { ag, userId: me.user.id as string };
}

describe('Núcleo: contatos, CRM, casos e processos', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('contatos: validação de CPF/CNPJ, unicidade, ficha 360º e exclusão protegida', async () => {
    const { ag } = await signupAndLogin(app, mail);
    await ag.post('/contacts').send({ kind: 'PF', name: 'João', document: '123.456.789-00' }).expect(400);
    const c = await ag.post('/contacts').send({ kind: 'PF', name: 'João da Silva', document: '529.982.247-25', email: 'JOAO@x.com', isClient: true }).expect(201);
    expect(c.body.document).toBe('52998224725');
    expect(c.body.email).toBe('joao@x.com');
    await ag.post('/contacts').send({ kind: 'PF', name: 'Outro', document: '52998224725' }).expect(409);
    await ag.post('/contacts').send({ kind: 'PJ', name: 'Empresa', document: '11.222.333/0001-81' }).expect(201);
    const list = await ag.get('/contacts?q=529982').expect(200);
    expect(list.body.total).toBe(1);
    const d = await ag.get(`/contacts/${c.body.id}`).expect(200);
    expect(d.body.finance).toEqual({ available: false });
    const me = (await ag.get('/auth/me')).body.user.id;
    await ag.post('/cases').send({ title: 'Ação indenizatória', clientId: c.body.id, responsibleId: me }).expect(201);
    await ag.delete(`/contacts/${c.body.id}`).expect(400);
  });

  it('deduplicação: sugere por e-mail, mescla preservando vínculos e permite desfazer', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const a = (await ag.post('/contacts').send({ kind: 'PF', name: 'Maria Souza', email: 'maria@x.com' }).expect(201)).body;
    const b = (await ag.post('/contacts').send({ kind: 'PF', name: 'Maria S.', email: 'maria@x.com', document: '529.982.247-25' }).expect(201)).body;
    const kase = (await ag.post('/cases').send({ title: 'Caso da Maria', clientId: b.id, responsibleId: userId }).expect(201)).body;
    const dups = (await ag.get('/contacts/duplicates').expect(200)).body;
    expect(dups).toHaveLength(1);
    expect(dups[0].reason).toBe('email');
    const m = await ag.post('/contacts/merge').send({ targetId: a.id, sourceId: b.id }).expect(200);
    expect(m.body.moved.case).toEqual([kase.id]);
    expect((await ag.get(`/cases/${kase.id}`).expect(200)).body.case.clientId).toBe(a.id);
    expect((await ag.get(`/contacts/${a.id}`).expect(200)).body.contact.document).toBe('52998224725');
    expect((await ag.get(`/contacts/${b.id}`).expect(200)).body.mergedIntoId).toBe(a.id);
    await ag.post(`/contacts/${b.id}/undo-merge`).expect(200);
    expect((await ag.get(`/cases/${kase.id}`).expect(200)).body.case.clientId).toBe(b.id);
  });

  it('importação CSV: prévia sem gravar, erros por linha, idempotente na repetição', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const csv = 'Nome;CPF/CNPJ;E-mail;Nascimento\nAna Lima;529.982.247-25;ana@x.com;10/02/1980\nInválido;111;;\nEmpresa X;11.222.333/0001-81;contato@x.com;\n';
    const mapping = JSON.stringify({ name: 'Nome', document: 'CPF/CNPJ', email: 'E-mail', birthDate: 'Nascimento' });
    const post = (url: string) => (ag.post(url) as any).attach('file', Buffer.from(csv), 'base.csv').field('mapping', mapping);
    const h = await (ag.post('/contacts/import/headers') as any).attach('file', Buffer.from(csv), 'base.csv').expect(200);
    expect(h.body.headers).toEqual(['Nome', 'CPF/CNPJ', 'E-mail', 'Nascimento']);
    const p = await post('/contacts/import/preview').expect(200);
    expect(p.body).toMatchObject({ total: 3, create: 2, update: 0, errors: 1 });
    expect((await ag.get('/contacts').expect(200)).body.total).toBe(0);
    const c1 = await post('/contacts/import/commit').expect(200);
    expect(c1.body).toMatchObject({ created: 2, updated: 0 });
    const c2 = await post('/contacts/import/commit').expect(200);
    expect(c2.body).toMatchObject({ created: 0, updated: 2 });
    expect((await ag.get('/contacts').expect(200)).body.total).toBe(2);
    const exp = await ag.get('/contacts/export.csv').expect(200);
    expect(exp.text).toContain('Ana Lima');
  });

  it('CRM: lead → atendimento → proposta → conversão em caso sem duplicar pessoa; funil auditado', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const existing = (await ag.post('/contacts').send({ kind: 'PF', name: 'Carlos', email: 'carlos@x.com' }).expect(201)).body;
    const lead = (await ag.post('/crm/leads').send({ name: 'Carlos Pereira', email: 'carlos@x.com', source: 'indicacao', area: 'Trabalhista', ownerId: userId }).expect(201)).body;
    await ag.post(`/crm/leads/${lead.id}/move`).send({ stage: 'contratado' }).expect(400); // transição inválida
    await ag.post(`/crm/leads/${lead.id}/move`).send({ stage: 'perdido' }).expect(400); // sem motivo
    await ag.post('/crm/attendances').send({ leadId: lead.id, professionalId: userId, scheduledAt: new Date().toISOString(), modality: 'video', paid: true }).expect(400); // remunerada sem valor
    await ag.post('/crm/attendances').send({ leadId: lead.id, professionalId: userId, scheduledAt: new Date().toISOString(), modality: 'video', paid: true, amountCents: 30000, confidentialNotes: 'sigiloso' }).expect(201);
    expect((await ag.get(`/crm/leads/${lead.id}`).expect(200)).body.lead.stage).toBe('consulta');
    const p1 = (await ag.post('/crm/proposals').send({ leadId: lead.id, scope: 'Reclamação trabalhista completa', amountCents: 500000, installments: 5, validUntil: '2099-01-01' }).expect(201)).body;
    const p2 = (await ag.post('/crm/proposals').send({ leadId: lead.id, scope: 'Reclamação trabalhista com recurso', amountCents: 600000, installments: 6, validUntil: '2099-01-01' }).expect(201)).body;
    expect(p2.version).toBe(2);
    await ag.post(`/crm/proposals/${p1.id}/status`).send({ status: 'enviada' }).expect(400); // substituída
    await ag.post(`/crm/proposals/${p2.id}/status`).send({ status: 'enviada' }).expect(200);
    const accepted = await ag.post(`/crm/proposals/${p2.id}/status`).send({ status: 'aceita' }).expect(200);
    expect(accepted.body.note).toMatch(/contrato/);
    const conv = (await ag.post(`/crm/leads/${lead.id}/convert`).send({ title: 'Reclamação trabalhista — Carlos', responsibleId: userId }).expect(201)).body;
    expect(conv.contactId).toBe(existing.id); // reaproveitou o contato pelo e-mail
    const caso = (await ag.get(`/cases/${conv.caseId}`).expect(200)).body;
    expect(caso.case.originLeadId).toBe(lead.id);
    expect(caso.attendances).toHaveLength(1);
    const l = (await ag.get(`/crm/leads/${lead.id}`).expect(200)).body;
    expect(l.lead.stage).toBe('contratado');
    expect(l.history.filter((h: any) => h.action === 'lead.stage_changed').length).toBeGreaterThanOrEqual(2);
    const rep = (await ag.get('/crm/report').expect(200)).body;
    expect(rep.bySource[0]).toMatchObject({ source: 'indicacao', total: 1, contratado: 1 });
    expect((await ag.get('/audit/verify').expect(200)).body).toMatchObject({ ok: true }); // cadeia íntegra após o fluxo
  });

  it('casos: número interno, máquina de estados com motivo, judicialização e reabertura', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const cl = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente' }).expect(201)).body;
    const c1 = (await ag.post('/cases').send({ title: 'Notificação extrajudicial', clientId: cl.id, responsibleId: userId }).expect(201)).body;
    const c2 = (await ag.post('/cases').send({ title: 'Segundo caso', clientId: cl.id, responsibleId: userId }).expect(201)).body;
    expect([c1.number, c2.number]).toEqual([1, 2]);
    await ag.post(`/cases/${c1.id}/status`).send({ status: 'arquivado' }).expect(400);
    await ag.post(`/cases/${c1.id}/status`).send({ status: 'suspenso' }).expect(400); // sem motivo
    const p = (await ag.post(`/cases/${c1.id}/judicialize`).send({ cnj: cnj('0000101'), responsibleId: userId, filedAt: '2024-01-10' }).expect(201)).body;
    const d = (await ag.get(`/cases/${c1.id}`).expect(200)).body;
    expect(d.case.status).toBe('em_andamento');
    expect(d.processes.map((x: any) => x.id)).toEqual([p.id]);
    expect(d.history.map((h: any) => h.action)).toContain('case.judicialized');
    const done = (await ag.post(`/cases/${c1.id}/status`).send({ status: 'concluido', reason: 'Acordo', summary: 'Resumo final' }).expect(200)).body;
    expect(done.pendencies[0]).toMatch(/processo/);
    await ag.post(`/cases/${c1.id}/status`).send({ status: 'arquivado', reason: 'Fim' }).expect(200);
    await ag.post(`/cases/${c1.id}/status`).send({ status: 'em_andamento', reason: 'Novo fato' }).expect(200);
    const kb = (await ag.get('/cases/kanban').expect(200)).body;
    expect(kb.find((c: any) => c.status === 'em_andamento').cards).toHaveLength(1);
    expect((await ag.get('/audit/verify').expect(200)).body).toMatchObject({ ok: true }); // cadeia íntegra após o fluxo
  });

  it('processos: CNJ validado, exceção sem CNJ, duplicidade, partes com histórico, vínculos sem ciclo, encerramento', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    await ag.post('/processes').send({ cnj: '0000101-00.2024.8.26.0100', responsibleId: userId }).expect(400);
    await ag.post('/processes').send({ responsibleId: userId }).expect(400);
    const p1 = (await ag.post('/processes').send({ cnj: cnj('0000201'), responsibleId: userId, court: 'TJSP', claimValueCents: 1234567 }).expect(201)).body;
    const p2 = (await ag.post('/processes').send({ nonCnjNumber: 'PA 123/1999 (processo administrativo)', responsibleId: userId }).expect(201)).body;
    const p3 = (await ag.post('/processes').send({ cnj: cnj('0000202'), responsibleId: userId }).expect(201)).body;
    await ag.post('/processes').send({ cnj: cnj('0000201'), responsibleId: userId }).expect(409);
    const cliente = (await ag.post('/contacts').send({ kind: 'PF', name: 'Autor' }).expect(201)).body;
    const adv = (await ag.post('/contacts').send({ kind: 'PF', name: 'Dr. Antigo' }).expect(201)).body;
    await ag.post(`/processes/${p1.id}/parties`).send({ contactId: cliente.id, role: 'cliente', pole: 'ativo' }).expect(201);
    await ag.post(`/processes/${p1.id}/parties`).send({ contactId: cliente.id, role: 'parte_contraria', pole: 'passivo' }).expect(409);
    const party = (await ag.post(`/processes/${p1.id}/parties`).send({ contactId: adv.id, role: 'advogado', pole: 'passivo' }).expect(201)).body;
    await ag.post(`/processes/${p1.id}/parties/${party.id}/end`).expect(200);
    await ag.post(`/processes/${p1.id}/links`).send({ toId: p3.id, kind: 'recurso' }).expect(201);
    await ag.post(`/processes/${p3.id}/links`).send({ toId: p2.id, kind: 'incidente' }).expect(201);
    await ag.post(`/processes/${p2.id}/links`).send({ toId: p1.id, kind: 'apenso' }).expect(400); // ciclo
    const d = (await ag.get(`/processes/${p1.id}`).expect(200)).body;
    expect(d.parties.find((x: any) => x.contactId === adv.id).endedAt).toBeTruthy();
    expect(d.links[0]).toMatchObject({ kind: 'recurso', direction: 'dependente' });
    expect(d.process.claimValueCents).toBe('1234567');
    const list = (await ag.get(`/processes?clientId=${cliente.id}`).expect(200)).body;
    expect(list.rows.map((r: any) => r.id)).toEqual([p1.id]);
    const closed = (await ag.post(`/processes/${p1.id}/close`).send({ outcome: 'acordo', success: 'parcial', decidedAt: '2024-06-01', reason: 'Acordo homologado' }).expect(200)).body;
    expect(closed.note).toMatch(/não equivale ao arquivamento judicial/);
    await ag.post(`/processes/${p1.id}/reopen`).send({ reason: 'Descumprimento do acordo' }).expect(200);
    expect((await ag.get('/processes/oab-search').expect(200)).body.supported).toBe(false);
    expect((await ag.get('/audit/verify').expect(200)).body).toMatchObject({ ok: true }); // cadeia íntegra após o fluxo
  });

  it('sigilo: privado, equipe e segredo de justiça afetam ficha, lista, busca e dashboard', async () => {
    const { ag: admin, userId: adminId } = await signupAndLogin(app, mail);
    const { ag: adv, userId: advId } = await invite(admin, app, mail, `adv_${Date.now()}@x.com`, 'advogado');
    const team = (await admin.post('/teams').send({ name: 'Cível', memberIds: [advId] }).expect(201)).body;
    const priv = (await admin.post('/processes').send({ cnj: cnj('0000301'), responsibleId: adminId, visibility: 'PRIVATE' }).expect(201)).body;
    const teamP = (await admin.post('/processes').send({ cnj: cnj('0000302'), responsibleId: adminId, visibility: 'TEAM', teamId: team.id }).expect(201)).body;
    const secret = (await admin.post('/processes').send({ cnj: cnj('0000303'), responsibleId: adminId, secret: true }).expect(201)).body;
    const pub = (await admin.post('/processes').send({ cnj: cnj('0000304'), responsibleId: adminId }).expect(201)).body;
    const ids = (await adv.get('/processes').expect(200)).body.rows.map((r: any) => r.id).sort();
    expect(ids).toEqual([teamP.id, pub.id].sort());
    await adv.get(`/processes/${priv.id}`).expect(404);
    await adv.get(`/processes/${secret.id}`).expect(404);
    const s = (await adv.get('/search?q=0000303').expect(200)).body.results;
    expect(s).toHaveLength(0);
    // concessão explícita
    await admin.put(`/processes/${secret.id}/access`).send({ userIds: [advId] }).expect(200);
    await adv.get(`/processes/${secret.id}`).expect(200);
    await adv.put(`/processes/${secret.id}/access`).send({ userIds: [] }).expect(403); // não é responsável
    expect((await adv.get('/dashboard').expect(200)).body.cards.processos.ativos).toBe(3);
    // caso privado
    const cl = (await admin.post('/contacts').send({ kind: 'PF', name: 'Sigiloso' }).expect(201)).body;
    const kase = (await admin.post('/cases').send({ title: 'Caso sigiloso', clientId: cl.id, responsibleId: adminId, visibility: 'PRIVATE' }).expect(201)).body;
    await adv.get(`/cases/${kase.id}`).expect(404);
    expect((await adv.get(`/contacts/${cl.id}`).expect(200)).body.cases).toHaveLength(0);
  });

  it('DataJud: prévia não grava; importação persiste movimentos deduplicados; falha gera alerta e não finge atualização', async () => {
    const { ag, userId, orgId } = await signupAndLogin(app, mail);
    const number = cnj('0000401');
    const fixture = { hits: { hits: [{ _source: { numeroProcesso: number, tribunal: 'TJSP', classe: { nome: 'Procedimento Comum Cível' }, orgaoJulgador: { nome: '2ª Vara Cível' }, dataHoraUltimaAtualizacao: '2024-05-01T00:00:00Z',
      movimentos: [{ codigo: 26, nome: 'Distribuição', dataHora: '2024-01-01T10:00:00Z' }, { codigo: 51, nome: 'Audiência', dataHora: '2024-02-01T10:00:00Z' }] } }] } };
    let mode: 'ok' | 'more' | 'down' = 'ok';
    const svc = app.get(ProcessesService);
    const original = svc.datajud;
    svc.datajud = new DatajudClient((async () => {
      if (mode === 'down') return new Response('{}', { status: 503 });
      const body = JSON.parse(JSON.stringify(fixture));
      if (mode === 'more') body.hits.hits[0]._source.movimentos.push({ codigo: 193, nome: 'Sentença', dataHora: '2024-03-01T10:00:00Z' });
      return new Response(JSON.stringify(body), { status: 200 });
    }) as any, { DATAJUD_API_KEY: 'k' } as any);
    try {
      const prev = (await ag.get(`/processes/lookup/${number}`).expect(200)).body;
      expect(prev.found).toBe(true);
      expect(prev.process.className).toBe('Procedimento Comum Cível');
      expect(prev.limitations.length).toBeGreaterThan(0);
      expect((await ag.get('/processes').expect(200)).body.total).toBe(0);
      const imp = (await ag.post('/processes/import').send({ cnj: number, responsibleId: userId, monitor: true }).expect(201)).body;
      expect(imp.imported).toBe(2);
      mode = 'more';
      const r = await svc.syncProcess(orgId, imp.id);
      expect(r).toEqual({ status: 'ok', imported: 1 });
      expect((await svc.syncProcess(orgId, imp.id))).toEqual({ status: 'ok', imported: 0 }); // idempotente
      const n = (await ag.get('/notifications').expect(200)).body;
      expect(n.rows.some((x: any) => x.kind === 'movement')).toBe(true);
      mode = 'down';
      const lastOk = (await ag.get(`/processes/${imp.id}`).expect(200)).body.process.lastSyncOkAt;
      expect((await svc.syncProcess(orgId, imp.id)).status).toBe('erro');
      const d = (await ag.get(`/processes/${imp.id}`).expect(200)).body;
      expect(d.process.monitoring).toBe('falha');
      expect(d.process.lastSyncOkAt).toBe(lastOk); // não finge atualização
      expect(d.movements).toHaveLength(3);
      const urg = (await ag.get('/urgencies').expect(200)).body.items;
      expect(urg[0]).toMatchObject({ severity: 'urgente', kind: 'integracao' });
      expect(urg[0].reason).toMatch(/Última captura válida/);
      const runs = (await ag.get('/integrations/runs').expect(200)).body.runs;
      expect(runs.map((x: any) => x.status)).toEqual(['erro', 'ok', 'ok', 'ok']);
      // sem chave: prévia explica, não simula
      svc.datajud = new DatajudClient(fetch, {} as any);
      const nc = (await ag.get(`/processes/lookup/${cnj('0000402')}`).expect(200)).body;
      expect(nc).toMatchObject({ found: false, error: { kind: 'not_configured' } });
      expect((await ag.get('/integrations').expect(200)).body.connectors[0].status).toBe('nao_configurado');
    } finally {
      svc.datajud = original;
    }
    expect((await ag.get('/audit/verify').expect(200)).body).toMatchObject({ ok: true }); // cadeia íntegra após o fluxo
  });

  it('busca global e vistas salvas por usuário', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const cl = (await ag.post('/contacts').send({ kind: 'PF', name: 'Beatriz Encontrável' }).expect(201)).body;
    await ag.post('/cases').send({ title: 'Encontrável em caso', clientId: cl.id, responsibleId: userId }).expect(201);
    const r = (await ag.get('/search?q=encontr').expect(200)).body.results;
    expect(r.map((x: any) => x.type).sort()).toEqual(['caso', 'contato']);
    await ag.post('/views/processes').send({ name: 'Meus urgentes', filters: { priority: 'urgente', responsibleId: userId } }).expect(201);
    expect((await ag.get('/views/processes').expect(200)).body).toHaveLength(1);
  });
});
