import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DeadlinesService } from '../../src/deadlines/deadlines.service';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('Prazos (módulo 10) e calendário forense', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('ciclo completo: cálculo provisório → calendário aprovado → recálculo versionado → validação → dupla revisão → protocolo com comprovante', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_${Date.now()}@teste.com.br`, 'advogado');

    const pv = await ag.post('/deadlines/preview').send({ procedure: 'cpc', eventType: 'disponibilizacao_dje', eventDate: '2026-03-02', days: 15, court: 'TJSP' }).expect(200);
    expect(pv.body).toMatchObject({ finalDate: '2026-03-24', status: 'provisorio' });

    await ag.post('/deadlines').send({ title: 'Contestação', procedure: 'cpc', eventType: 'publicacao', eventDate: '2026-03-02', days: 15, responsibleId: userId, reviewerId: userId }).expect(400);
    const created = await ag.post('/deadlines').send({ title: 'Contestação', procedure: 'cpc', eventType: 'disponibilizacao_dje', eventDate: '2026-03-02', days: 15, court: 'TJSP', responsibleId: userId, reviewerId: adv.userId, internalDaysBefore: 2 }).expect(201);
    const id = created.body.id;
    let d = (await ag.get(`/deadlines/${id}`).expect(200)).body;
    expect(d).toMatchObject({ calculatedDate: '2026-03-24', calcStatus: 'provisorio', confirmed: false, validatedDate: null, internalDate: '2026-03-20', status: 'aberto' });
    expect(d.calculation.steps.length).toBeGreaterThan(2);
    expect(d.calculation.engineVersion).toBeTruthy();

    // revisor foi notificado
    expect((await adv.ag.get('/notifications').expect(200)).body.rows.some((n: any) => n.link === `/prazos/${id}`)).toBe(true);

    // entrada pendente não altera nada; aprovada marca o prazo para recálculo
    const e = await ag.post('/calendar').send({ scope: 'tribunal', court: 'tjsp', startDate: '2026-03-24', endDate: '2026-03-24', kind: 'expediente_encerrado', description: 'Indisponibilidade do sistema', source: 'Comunicado 1/2026' }).expect(201);
    expect(e.body).toMatchObject({ court: 'TJSP', status: 'pendente' });
    await adv.ag.post('/calendar/approve').send({ ids: [e.body.id] }).expect(403); // advogado não tem configurações
    const ap = await ag.post('/calendar/approve').send({ ids: [e.body.id] }).expect(200);
    expect(ap.body.deadlinesFlagged).toBe(1);
    await ag.patch(`/calendar/${e.body.id}`).send({ scope: 'tribunal', court: 'TJSP', startDate: '2026-03-25', endDate: '2026-03-25', kind: 'feriado', description: 'Outro', source: 'Ato' }).expect(409);
    await ag.delete(`/calendar/${e.body.id}`).expect(409);

    d = (await ag.get(`/deadlines/${id}`).expect(200)).body;
    expect(d.needsRecalc).toBe(true);
    await ag.post(`/deadlines/${id}/validate`).send({ date: '2026-03-24' }).expect(409);
    const rc = await ag.post(`/deadlines/${id}/recalculate`).send({}).expect(200);
    expect(rc.body.changed).toBe(true);

    const conf = await ag.post('/calendar').send({ scope: 'tribunal', court: 'TJSP', startDate: '2026-01-01', endDate: '2026-12-31', kind: 'calendario_conferido', description: 'Calendário 2026 conferido', source: 'Provimento CSM' }).expect(201);
    expect((await ag.post('/calendar/approve').send({ ids: [conf.body.id] }).expect(200)).body.deadlinesFlagged).toBe(1);
    await ag.post(`/deadlines/${id}/recalculate`).send({}).expect(200);
    d = (await ag.get(`/deadlines/${id}`).expect(200)).body;
    expect(d).toMatchObject({ calculatedDate: '2026-03-25', calcStatus: 'definitivo', needsRecalc: false });
    expect(d.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect(d.versions[1].snapshot.calculatedDate).toBe('2026-03-24T00:00:00.000Z'); // cálculo anterior preservado

    // validação humana
    await ag.post(`/deadlines/${id}/validate`).send({ date: '2026-03-26' }).expect(400);
    await ag.post(`/deadlines/${id}/validate`).send({ date: '2026-03-25' }).expect(200);
    d = (await ag.get(`/deadlines/${id}`).expect(200)).body;
    expect(d).toMatchObject({ confirmed: true, effectiveDate: '2026-03-25' });

    // dupla revisão
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'pronto' }).expect(200);
    await ag.post(`/deadlines/${id}/protocol`).send({ at: '2026-03-20T15:00:00-03:00', channel: 'PJe', noReceiptReason: 'x' }).expect(409);
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'aprovar' }).expect(403);
    await adv.ag.post(`/deadlines/${id}/transition`).send({ action: 'rejeitar' }).expect(400);
    await adv.ag.post(`/deadlines/${id}/transition`).send({ action: 'rejeitar', note: 'Ajustar pedido' }).expect(200);
    expect((await ag.get(`/deadlines/${id}`).expect(200)).body.status).toBe('em_minuta');
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'pronto' }).expect(200);
    await adv.ag.post(`/deadlines/${id}/transition`).send({ action: 'aprovar', note: 'ok' }).expect(200);

    // protocolo externo com comprovante anexado
    await ag.post(`/deadlines/${id}/protocol`).send({ at: '2026-03-20T15:00:00-03:00', channel: 'PJe' }).expect(400);
    await (ag.post(`/attachments/deadline/${id}`) as any).attach('file', Buffer.from('not a pdf'), { filename: 'c.pdf', contentType: 'application/pdf' }).expect(400);
    await (ag.post(`/attachments/deadline/${id}`) as any).attach('file', Buffer.from('MZ'), { filename: 'x.exe', contentType: 'application/octet-stream' }).expect(400);
    const att = await (ag.post(`/attachments/deadline/${id}`) as any).attach('file', PDF, { filename: 'comprovante.pdf', contentType: 'application/pdf' }).expect(201);
    expect(att.body.sha256).toHaveLength(64);
    const dl = await ag.get(`/attachments/file/${att.body.id}`).expect(200);
    expect(Buffer.from(dl.body).subarray(0, 4).toString()).toBe('%PDF');
    const pr = await ag.post(`/deadlines/${id}/protocol`).send({ at: '2026-03-20T15:00:00-03:00', channel: 'PJe', protocolNumber: '123', receiptAttachmentId: att.body.id }).expect(200);
    expect(pr.body).toMatchObject({ status: 'protocolado', late: false });
    expect(pr.body.protocol.performedBy).toBe('externo');
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'cumprir' }).expect(200);
    await ag.patch(`/deadlines/${id}`).send({ days: 10, reason: 'erro' }).expect(409);

    // reabertura com motivo
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'reabrir' }).expect(400);
    await ag.post(`/deadlines/${id}/transition`).send({ action: 'reabrir', note: 'Embargos acolhidos' }).expect(200);

    // alteração crítica: nova versão, validação anulada, avisos
    await ag.patch(`/deadlines/${id}`).send({ days: 10 }).expect(400);
    const up = await ag.patch(`/deadlines/${id}`).send({ days: 10, reason: 'Prazo correto é de 10 dias' }).expect(200);
    expect(up.body.validatedDate).toBeNull();
    d = (await ag.get(`/deadlines/${id}`).expect(200)).body;
    expect(d.calculatedDate).toBe('2026-03-17');
    expect(d.versions.length).toBeGreaterThanOrEqual(9);

    // auditoria íntegra
    expect((await ag.get('/audit/verify').expect(200)).body.ok).toBe(true);

    // listagem com urgência
    const list = (await ag.get('/deadlines?open=true').expect(200)).body;
    expect(list.total).toBe(1);
    expect(list.rows[0].urgency).toBe('vencido');
  });

  it('histórico de versões é imutável para o papel da aplicação', async () => {
    const appDb = new PrismaClient();
    await expect(appDb.$executeRawUnsafe(`UPDATE "DeadlineVersion" SET reason = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(appDb.$executeRawUnsafe(`DELETE FROM "DeadlineVersion"`)).rejects.toThrow(/permission denied/);
    await appDb.$disconnect();
  });

  it('isolamento: outro escritório não vê prazo, calendário nem anexo', async () => {
    const a = await signupAndLogin(app, mail);
    const b = await signupAndLogin(app, mail);
    const x = (await a.ag.post('/deadlines').send({ title: 'Recurso', procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-03-02', days: 15, responsibleId: a.userId, requireReview: false }).expect(201)).body;
    const att = (await (a.ag.post(`/attachments/deadline/${x.id}`) as any).attach('file', PDF, { filename: 'a.pdf', contentType: 'application/pdf' }).expect(201)).body;
    await a.ag.post('/calendar').send({ scope: 'tribunal', court: 'TJRJ', startDate: '2026-04-23', endDate: '2026-04-23', kind: 'feriado', description: 'São Jorge', source: 'Lei estadual' }).expect(201);
    await b.ag.get(`/deadlines/${x.id}`).expect(404);
    await b.ag.get(`/attachments/file/${att.id}`).expect(404);
    await (b.ag.post(`/attachments/deadline/${x.id}`) as any).attach('file', PDF, { filename: 'b.pdf', contentType: 'application/pdf' }).expect(404);
    expect((await b.ag.get('/deadlines').expect(200)).body.total).toBe(0);
    expect((await b.ag.get('/calendar').expect(200)).body.rows).toHaveLength(0);
    await b.ag.post(`/deadlines/${x.id}/validate`).send({ date: '2026-03-23' }).expect(404);
  });

  it('importação de calendário: valida tudo antes de gravar', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const bad = await ag.post('/calendar/import').send({ scope: 'tribunal', court: 'TRT2', source: 'Ato GP 1/2026', csv: 'inicio;fim;tipo;descricao\n2026-02-16;2026-02-17;feriado;Carnaval\n2026-13-01;;feriado;Errado\n' }).expect(400);
    expect(bad.body.issues[0].path).toBe('linha 3');
    expect((await ag.get('/calendar').expect(200)).body.rows).toHaveLength(0);
    const ok = await ag.post('/calendar/import').send({ scope: 'tribunal', court: 'TRT2', source: 'Ato GP 1/2026', csv: '16/02/2026;17/02/2026;feriado;Carnaval\n2026-06-04;;feriado;Corpus Christi\n' }).expect(201);
    expect(ok.body.imported).toBe(2);
    const sug = await ag.post('/calendar/suggest').send({ court: 'TRT2', year: 2026 }).expect(201);
    expect(sug.body.created).toBe(3); // Carnaval (2 dias) e Corpus Christi já existiam
    const cal = (await ag.get('/calendar?year=2026').expect(200)).body;
    expect(cal.rows.every((r: any) => r.status === 'pendente')).toBe(true);
    expect(cal.national.map((n: any) => n.date)).toContain('2026-11-20');
  });
  it('alertas graduados: um aviso por nível, sem repetir, e só do próprio escritório', async () => {
    const a = await signupAndLogin(app, mail);
    const b = await signupAndLogin(app, mail);
    const svc = app.get(DeadlinesService);
    const x = (await a.ag.post('/deadlines').send({ title: 'Réplica', procedure: 'cpc', eventType: 'intimacao', eventDate: '2026-03-02', days: 15, responsibleId: a.userId, requireReview: false }).expect(201)).body;
    const alerts = async (ag: typeof a.ag) => (await ag.get('/notifications').expect(200)).body.rows.filter((n: any) => n.link === `/prazos/${x.id}` && /^Prazo/.test(n.title));
    await svc.runAlerts(a.orgId, '2026-03-17'); // 5 dias úteis antes de 24/03 → atenção
    await svc.runAlerts(a.orgId, '2026-03-17');
    expect((await alerts(a.ag)).map((n: any) => n.title)).toEqual(['Prazo se aproximando: Réplica']);
    await svc.runAlerts(a.orgId, '2026-03-23'); // 1 dia útil → crítico
    await svc.runAlerts(a.orgId, '2026-03-30'); // vencido
    expect((await alerts(a.ag)).map((n: any) => n.title).sort()).toEqual(['Prazo crítico: Réplica', 'Prazo se aproximando: Réplica', 'Prazo vencido: Réplica']);
    expect((await alerts(a.ag))[0].body).toMatch(/ainda não validada/);
    await svc.runAlerts(b.orgId, '2026-03-30');
    expect((await b.ag.get('/notifications').expect(200)).body.rows.filter((n: any) => /Réplica/.test(n.title))).toHaveLength(0);
  });
});
