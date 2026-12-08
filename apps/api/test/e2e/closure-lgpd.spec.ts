import { INestApplication } from '@nestjs/common';
import JSZip from 'jszip';
import { cnjCheckDigits } from '../../src/common/br-docs';
import { DbService } from '../../src/common/db.service';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const cnj = (n: string) => `${n}${cnjCheckDigits(n, '2024', '8', '26', '0100')}20248260100`;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const binary = (res: any, cb: any) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

describe('Encerramento (19) e LGPD (19.05, 19.06, 20.07)', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('checklist bloqueia sem justificativa, registra exceções imutáveis, arquiva sem apagar e reabre com motivo', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_c_${Date.now()}@teste.com.br`, 'auxiliar');
    const cli = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente C', isClient: true }).expect(201)).body;
    const kase = (await ag.post('/cases').send({ title: 'Caso C', clientId: cli.id, responsibleId: userId }).expect(201)).body;
    const p = (await ag.post('/processes').send({ cnj: cnj('0000601'), caseId: kase.id, responsibleId: userId }).expect(201)).body;
    await ag.post('/tasks').send({ title: 'Pendência', assigneeId: userId, processId: p.id }).expect(201);

    const ck = (await ag.get(`/closure/process/${p.id}`).expect(200)).body;
    expect(ck.items.find((i: any) => i.key === 'tarefas')).toMatchObject({ ok: false, detail: '1 tarefa(s) em aberto' });
    expect(ck.items.find((i: any) => i.key === 'prazos').ok).toBe(true);

    const outcome = { outcome: 'acordo', success: 'parcial', decidedAt: today(), amountCents: 100000 };
    await aux.ag.post(`/closure/process/${p.id}/close`).send({ answers: [], reason: 'Acordo', process: outcome }).expect(403);
    const bad = await ag.post(`/closure/process/${p.id}/close`).send({ answers: [{ key: 'recursos', confirmed: true }], reason: 'Acordo homologado', process: outcome }).expect(400);
    expect(bad.body.missing).toEqual(expect.arrayContaining(['Tarefas', 'Comunicação ao cliente', 'Encerramento autorizado pelo responsável/cliente']));

    const ok = (await ag.post(`/closure/process/${p.id}/close`).send({
      reason: 'Acordo homologado', process: outcome,
      answers: [{ key: 'recursos', confirmed: true }, { key: 'autorizacao', confirmed: true }, { key: 'tarefas', exception: 'Tarefa de arquivamento segue após o encerramento' }, { key: 'comunicacao', exception: 'Cliente avisado por telefone' }],
    }).expect(200)).body;
    expect(ok.result.process.status).toBe('encerrado');
    expect(ok.record.items.find((i: any) => i.key === 'tarefas').exception).toMatch(/arquivamento/);
    // registro imutável no banco (sem UPDATE/DELETE para o papel da aplicação)
    await expect(app.get(DbService).tenant({ orgId: ok.record.organizationId, userId }, (tx) => tx.closureRecord.delete({ where: { id: ok.record.id } }))).rejects.toThrow();
    expect((await ag.get(`/closure/process/${p.id}`).expect(200)).body.history).toHaveLength(1);

    // arquivar não apaga; reabrir exige motivo e preserva histórico
    const ar = (await ag.post(`/closure/process/${p.id}/archive`).send({ reason: 'Arquivo morto' }).expect(200)).body;
    expect(ar.process.status).toBe('arquivado');
    expect((await ag.get(`/processes/${p.id}`).expect(200)).body.process.status).toBe('arquivado');
    await ag.post(`/processes/${p.id}/reopen`).send({ reason: 'Descumprimento do acordo' }).expect(200);

    // itens manuais configuráveis
    await ag.put('/closure/settings').send({ items: [{ key: 'prazos', label: 'x' }] }).expect(400);
    await ag.put('/closure/settings').send({ items: [{ key: 'guia_custas', label: 'Guias de custas finais pagas' }] }).expect(200);
    expect((await ag.get(`/closure/case/${kase.id}`).expect(200)).body.items.map((i: any) => i.key)).toEqual(expect.arrayContaining(['processos', 'guia_custas']));
  });

  it('titular: avaliação, retenção obrigatória impede exclusão total, anonimização parcial, exportação e resposta', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_l_${Date.now()}@teste.com.br`, 'advogado');
    await adv.ag.get('/lgpd/panel').expect(403);
    const panel = (await ag.get('/lgpd/panel').expect(200)).body;
    expect(panel.records.filter((r: any) => r.kind === 'suboperador').map((r: any) => r.title)).toEqual(expect.arrayContaining(['Anthropic (Claude API)', 'ZapSign', 'Asaas']));

    const email = `titular_${Date.now()}@x.com.br`;
    const c = (await ag.post('/contacts').send({ kind: 'PF', name: 'João Titular', document: '52998224725', email, phone: '11999990000', isClient: true, consentNotes: 'Contrato' }).expect(201)).body;
    await ag.post('/cases').send({ title: 'Caso do João', clientId: c.id, responsibleId: userId }).expect(201);
    const free = (await ag.post('/contacts').send({ kind: 'PF', name: 'Maria Sem Vínculo', email: `m_${Date.now()}@x.com.br` }).expect(201)).body;

    const r = (await ag.post('/lgpd/requests').send({ contactId: c.id, requesterName: 'João Titular', requesterEmail: email, kind: 'exclusao' }).expect(201)).body;
    expect(r.number).toBe(1);
    await ag.post(`/lgpd/requests/${r.id}/execute`).send({ action: 'anonimizar' }).expect(409); // sem avaliação
    const as = (await ag.post(`/lgpd/requests/${r.id}/assess`).send({ assessment: 'Cliente com caso ativo: dados necessários ao exercício de direitos.' }).expect(200)).body;
    expect(as.retentionFound.join(' ')).toMatch(/caso/);
    const blocked = await ag.post(`/lgpd/requests/${r.id}/execute`).send({ action: 'anonimizar' }).expect(409);
    expect(blocked.body.retention.length).toBeGreaterThan(0);
    await ag.post(`/lgpd/requests/${r.id}/execute`).send({ action: 'anonimizar', partial: true }).expect(200);
    const after = (await ag.get(`/contacts/${c.id}`).expect(200)).body.contact;
    expect(after).toMatchObject({ name: 'João Titular', email: null, phone: null, messagingOptOut: true });
    expect(after.anonymizedAt).not.toBeNull();

    const ex = (await ag.post(`/lgpd/requests/${r.id}/execute`).send({ action: 'exportar' }).expect(200)).body;
    const z = await ag.get(`/lgpd/exports/${ex.exportId}/download`).buffer(true).parse(binary).expect(200);
    const json = JSON.parse(await (await JSZip.loadAsync(z.body)).file('dados-do-titular.json')!.async('string'));
    expect(json.titular.name).toBe('João Titular');
    expect(json.casos).toHaveLength(1);

    await ag.post(`/lgpd/requests/${r.id}/respond`).send({ status: 'concluida', response: 'Seus dados de contato foram anonimizados; os demais são mantidos por obrigação legal.' }).expect(200);
    expect(mail.sent.at(-1)!.to).toBe(email);
    await ag.post(`/lgpd/requests/${r.id}/execute`).send({ action: 'oposicao' }).expect(409); // encerrada

    // sem vínculos: anonimização total
    const r2 = (await ag.post('/lgpd/requests').send({ contactId: free.id, requesterName: 'Maria', kind: 'exclusao' }).expect(201)).body;
    await ag.post(`/lgpd/requests/${r2.id}/assess`).send({ assessment: 'Sem vínculo com processos, contratos ou financeiro.' }).expect(200);
    await ag.post(`/lgpd/requests/${r2.id}/execute`).send({ action: 'anonimizar' }).expect(200);
    expect((await ag.get(`/contacts/${free.id}`).expect(200)).body.contact.name).toBe('Titular anonimizado #2');
  });

  it('portabilidade: zip com JSON/CSV, relações entre IDs, arquivos e sem segredos; isolado por escritório', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const c = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente P', isClient: true }).expect(201)).body;
    const k = (await ag.post('/cases').send({ title: 'Caso P', clientId: c.id, responsibleId: userId }).expect(201)).body;
    await ag.post('/documents').field('caseId', k.id).attach('file', Buffer.from('conteúdo do arquivo'), { filename: 'prova.txt', contentType: 'text/plain' }).expect(201);
    const other = await signupAndLogin(app, mail);
    await other.ag.post('/contacts').send({ kind: 'PF', name: 'Não deve aparecer' }).expect(201);

    const x = (await ag.post('/lgpd/portability').send({ includeFiles: true }).expect(201)).body;
    const list = (await ag.get('/lgpd/exports').expect(200)).body;
    expect(list.find((e: any) => e.id === x.id).status).toBe('pronto');
    const z = await JSZip.loadAsync((await ag.get(`/lgpd/exports/${x.id}/download`).buffer(true).parse(binary).expect(200)).body);
    const readme = JSON.parse(await z.file('LEIAME.json')!.async('string'));
    expect(readme.relacoes.casos).toEqual({ clientId: 'contatos.id' });
    const contatos = JSON.parse(await z.file('json/contatos.json')!.async('string'));
    expect(contatos.map((r: any) => r.name)).toEqual(['Cliente P']);
    const docs = JSON.parse(await z.file('json/documentos.json')!.async('string'));
    expect(await z.file(docs[0].arquivo)!.async('string')).toBe('conteúdo do arquivo');
    expect(z.file('csv/processos.csv')).not.toBeNull();
    expect(Object.keys(z.files).some((f) => /credenc|sess|token|audit/i.test(f))).toBe(false);
    await other.ag.get(`/lgpd/exports/${x.id}/download`).expect(404);
  });
});
