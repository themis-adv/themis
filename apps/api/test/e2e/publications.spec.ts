import { INestApplication } from '@nestjs/common';
import { PublicationsService } from '../../src/publications/publications.service';
import { todayIso } from '../../src/common/urgency';
import { djenItem } from '../fixtures/djen';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const CNJ = '12345671320248260100';
const fakeFetch = (items: unknown[]) => (() => Promise.resolve(new Response(JSON.stringify({ status: 'success', count: items.length, items }), { status: 200 }))) as unknown as typeof fetch;

describe('Publicações (módulo 09)', () => {
  let app: INestApplication;
  let mail: FakeMail;
  let svc: PublicationsService;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
    svc = app.get(PublicationsService);
  });
  afterAll(() => app.close());

  it('captura DJEN: idempotente, sugere vínculo sem vincular, detecta duplicidade e republicação preservando registros', async () => {
    const { ag, userId, orgId } = await signupAndLogin(app, mail);
    await ag.post('/oabs').send({ number: '123.456', uf: 'XX' }).expect(400);
    const oab = (await ag.post('/oabs').send({ number: '123.456', uf: 'sp', lawyerName: 'Adv Teste', lawyerUserId: userId }).expect(201)).body;
    expect(oab).toMatchObject({ number: '123456', uf: 'SP', status: 'pendente' });
    await ag.post('/oabs').send({ number: '123456', uf: 'SP' }).expect(409);
    const o = (await ag.get('/oabs').expect(200)).body;
    expect(o.coverage.naoCoberto.length).toBeGreaterThan(0);

    const proc = (await ag.post('/processes').send({ cnj: CNJ, responsibleId: userId, court: 'TJSP' }).expect(201)).body;

    const items = [
      djenItem(),
      djenItem({ id: 2, texto: '  FICA a parte autora INTIMADA para apresentar réplica no prazo legal. ' }), // mesmo conteúdo, outro id
      djenItem({ id: 3, data_disponibilizacao: '2026-03-04', texto: 'REPUBLICAÇÃO por incorreção: fica a parte autora intimada para réplica.' }),
      { id: 4 }, // formato não reconhecido
    ];
    const r1 = await svc.captureOab(orgId, oab.id, fakeFetch(items));
    expect(r1).toMatchObject({ status: 'ok', created: 3, duplicates: 0, invalid: 1 });
    const r2 = await svc.captureOab(orgId, oab.id, fakeFetch(items));
    expect(r2).toMatchObject({ status: 'ok', created: 0, duplicates: 3 });

    const oabs = (await ag.get('/oabs').expect(200)).body.rows;
    expect(oabs[0]).toMatchObject({ status: 'ativo', capturedUntil: `${todayIso()}T00:00:00.000Z` });

    const list = (await ag.get('/publications?pageSize=50').expect(200)).body;
    expect(list.total).toBe(3);
    const byExt = Object.fromEntries(list.rows.map((r: any) => [r.externalId, r]));
    expect(byExt['987654']).toMatchObject({ relation: 'nova', linkStatus: 'sugerida', suggestedProcessId: proc.id, processId: null, publishedAt: '2026-03-03', assigneeId: userId });
    expect(byExt['2']).toMatchObject({ relation: 'duplicada', relatedId: byExt['987654'].id });
    expect(byExt['3']).toMatchObject({ relation: 'republicacao', relatedId: byExt['987654'].id });
    expect((await ag.get('/publications?relation=duplicada').expect(200)).body.total).toBe(1);
    expect((await ag.get('/publications?unread=true').expect(200)).body.total).toBe(3);

    // falha de captura fica visível com motivo
    const geo = (() => Promise.resolve(new Response('CloudFront ... block access from your country', { status: 403 }))) as unknown as typeof fetch;
    const r3 = await svc.captureOab(orgId, oab.id, geo);
    expect(r3).toMatchObject({ status: 'erro', kind: 'geo' });
    expect((await ag.get('/oabs').expect(200)).body.rows[0]).toMatchObject({ status: 'falha' });
    expect((await ag.get('/oabs').expect(200)).body.rows[0].statusReason).toMatch(/Brasil/);

    // leitura, observação separada do texto original
    const pid = byExt['987654'].id;
    await ag.post(`/publications/${pid}/read`).send({}).expect(200);
    await ag.patch(`/publications/${pid}`).send({ text: 'paráfrase' }).expect(400);
    await ag.patch(`/publications/${pid}`).send({ notes: 'Prazo para réplica; verificar documentos.' }).expect(200);
    let d = (await ag.get(`/publications/${pid}`).expect(200)).body;
    expect(d.text).toBe(items[0] && (items[0] as any).texto);
    expect(d).toMatchObject({ status: 'em_analise', notes: 'Prazo para réplica; verificar documentos.' });
    expect(d.suggestedProcess.id).toBe(proc.id);

    // concluir exige atividade ou justificativa
    await ag.post(`/publications/${pid}/status`).send({ to: 'tratada' }).expect(400);
    await ag.post(`/publications/${pid}/link`).send({ processId: proc.id }).expect(200);
    const dl = await ag.post('/deadlines').send({ ...d.prefill.deadline, processId: proc.id, title: 'Réplica', procedure: 'cpc', days: 15, responsibleId: userId, requireReview: false }).expect(201);
    expect(dl.body.calculatedDate).toBe('2026-03-24T00:00:00.000Z');
    d = (await ag.get(`/publications/${pid}`).expect(200)).body;
    expect(d).toMatchObject({ status: 'em_tratamento', linkStatus: 'vinculada', processId: proc.id });
    expect(d.activities.deadlines).toHaveLength(1);
    await ag.post(`/publications/${pid}/status`).send({ to: 'tratada' }).expect(200);
    await ag.post(`/publications/${pid}/status`).send({ to: 'em_tratamento' }).expect(400);
    await ag.post(`/publications/${pid}/status`).send({ to: 'em_tratamento', note: 'Embargos opostos' }).expect(200);
    d = (await ag.get(`/publications/${pid}`).expect(200)).body;
    expect(d.history.map((h: any) => h.action)).toEqual(expect.arrayContaining(['publication.link', 'publication.status', 'publication.reopen']));

    // duplicidade: concluir com justificativa, sem atividade
    await ag.post(`/publications/${byExt['2'].id}/status`).send({ to: 'tratada', note: 'Duplicidade da fonte; tratada na comunicação original' }).expect(200);
    // reclassificação manual registrada
    await ag.post(`/publications/${byExt['3'].id}/relation`).send({ relation: 'nova', reason: 'É intimação nova, não republicação' }).expect(200);
    expect((await ag.get(`/publications/${byExt['3'].id}`).expect(200)).body.relationReason).toMatch(/manual/);
  });

  it('registro manual (Domicílio Eletrônico) e duplicidade entre fontes', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const text = 'Citação eletrônica: fica a empresa citada para contestar no prazo legal.';
    const a = (await ag.post('/publications').send({ source: 'domicilio', availableAt: '2026-03-02', processNumber: CNJ, text, kind: 'Citação' }).expect(201)).body;
    expect(a).toMatchObject({ source: 'domicilio', relation: 'nova', risk: 'alto', cnj: CNJ, linkStatus: 'nao_vinculada' });
    const b = (await ag.post('/publications').send({ source: 'manual', availableAt: '2026-03-03', processNumber: '1234567-13.2024.8.26.0100', text: text.toUpperCase() }).expect(201)).body;
    expect(b).toMatchObject({ relation: 'duplicada', relatedId: a.id });
    await ag.post('/publications').send({ source: 'manual', availableAt: '2026-03-03', text, link: 'http://inseguro' }).expect(400);
    expect((await ag.get('/publications?source=domicilio').expect(200)).body.total).toBe(1);
  });

  it('visibilidade: publicação vinculada a processo privado não aparece para quem não vê o processo; outro escritório não vê nada', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_${Date.now()}@teste.com.br`, 'auxiliar');
    const proc = (await ag.post('/processes').send({ cnj: CNJ, responsibleId: userId, visibility: 'PRIVATE' }).expect(201)).body;
    const pub = (await ag.post('/publications').send({ source: 'manual', availableAt: '2026-03-02', processNumber: CNJ, text: 'Intimação sigilosa de teste para visibilidade.' }).expect(201)).body;
    expect((await aux.ag.get('/publications').expect(200)).body.total).toBe(1); // ainda sem vínculo confirmado
    await ag.post(`/publications/${pub.id}/link`).send({ processId: proc.id }).expect(200);
    expect((await aux.ag.get('/publications').expect(200)).body.total).toBe(0);
    await aux.ag.get(`/publications/${pub.id}`).expect(404);
    await aux.ag.post(`/publications/${pub.id}/link`).send({ processId: proc.id }).expect(404);

    const other = await signupAndLogin(app, mail);
    expect((await other.ag.get('/publications').expect(200)).body.total).toBe(0);
    await other.ag.get(`/publications/${pub.id}`).expect(404);
    expect((await other.ag.get('/oabs').expect(200)).body.rows).toHaveLength(0);
  });
});
