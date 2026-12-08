import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TasksService } from '../../src/tasks/tasks.service';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

describe('Tarefas, workflows (11) e agenda (12)', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('tarefa: checklist crítico, dependência, aprovação com dupla autoria, delegação com histórico', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const adv = await invite(ag, app, mail, `adv_t_${Date.now()}@teste.com.br`, 'advogado');
    await ag.post('/tasks').send({ title: 'Datas', assigneeId: userId, startAt: '2026-03-05T10:00:00-03:00', dueAt: '2026-03-04T10:00:00-03:00' }).expect(400);
    const pre = (await ag.post('/tasks').send({ title: 'Reunir documentos', assigneeId: userId }).expect(201)).body;
    const t = (await ag.post('/tasks').send({
      title: 'Minuta da contestação', assigneeId: adv.userId, dueAt: '2026-03-20T18:00:00-03:00', requiresApproval: true, approverId: userId,
      dependsOn: [pre.id], effortMinutes: 240, checklist: [{ text: 'Ler inicial', critical: true }, { text: 'Revisar jurisprudência' }],
    }).expect(201)).body;
    expect(t.accepted).toBe(false);
    expect((await adv.ag.get('/notifications').expect(200)).body.rows.some((n: any) => n.link === `/tarefas/${t.id}`)).toBe(true);
    await ag.post(`/tasks/${t.id}/accept`).expect(403);
    await adv.ag.post(`/tasks/${t.id}/accept`).expect(200);

    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'em_andamento' }).expect(200);
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'concluida' }).expect(409); // checklist crítico
    let d = (await adv.ag.get(`/tasks/${t.id}`).expect(200)).body;
    const crit = d.checklist.find((c: any) => c.critical);
    await adv.ag.delete(`/tasks/${t.id}/checklist/${crit.id}`).expect(409);
    await adv.ag.patch(`/tasks/${t.id}/checklist/${crit.id}`).send({ done: true }).expect(200);
    d = (await adv.ag.get(`/tasks/${t.id}`).expect(200)).body;
    expect(d.progress).toMatchObject({ total: 2, done: 1, percent: 50, criticalPending: 0 });
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'concluida' }).expect(409); // predecessora aberta
    await ag.post(`/tasks/${pre.id}/move`).send({ to: 'concluida' }).expect(200);
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'concluida' }).expect(409); // exige aprovação
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'em_revisao' }).expect(200);
    await adv.ag.post(`/tasks/${t.id}/review`).send({ decision: 'aprovar' }).expect(403);
    await ag.post(`/tasks/${t.id}/review`).send({ decision: 'devolver' }).expect(400);
    await ag.post(`/tasks/${t.id}/review`).send({ decision: 'devolver', note: 'Incluir preliminar' }).expect(200);
    d = (await adv.ag.get(`/tasks/${t.id}`).expect(200)).body;
    expect(d).toMatchObject({ status: 'em_andamento', approvalStatus: 'devolvida' });
    expect(d.comments[0].body).toMatch(/Devolução/);
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'em_revisao' }).expect(200);
    await ag.post(`/tasks/${t.id}/review`).send({ decision: 'aprovar', note: 'ok' }).expect(200);
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'concluida', note: 'Protocolada' }).expect(200);
    await adv.ag.post(`/tasks/${t.id}/move`).send({ to: 'em_andamento' }).expect(400); // reabrir exige motivo

    // delegação
    const aux = await invite(ag, app, mail, `aux_d_${Date.now()}@teste.com.br`, 'auxiliar');
    const t2 = (await ag.post('/tasks').send({ title: 'Ligar para cliente', assigneeId: userId }).expect(201)).body;
    await aux.ag.post(`/tasks/${t2.id}/reassign`).send({ assigneeId: aux.userId }).expect(403); // sem autorização para redistribuir
    await ag.post(`/tasks/${t2.id}/reassign`).send({ assigneeId: adv.userId, reason: 'Férias' }).expect(200);
    d = (await adv.ag.get(`/tasks/${t2.id}`).expect(200)).body;
    expect(d.history.find((h: any) => h.action === 'task.reassign').changes).toMatchObject({ from: userId, to: adv.userId, reason: 'Férias' });

    // visões: mesma base
    expect((await adv.ag.get('/tasks?mine=true&open=true').expect(200)).body.total).toBe(1);
    expect((await ag.get('/tasks?status=concluida').expect(200)).body.total).toBe(2);
    const wl = (await ag.get('/tasks/workload').expect(200)).body;
    expect(wl.note).toMatch(/não mede qualidade/);
    expect(wl.rows.find((r: any) => r.userId === adv.userId).open).toBe(1);
  });

  it('menções e participantes não alcançam quem não vê o processo sigiloso', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_t_${Date.now()}@teste.com.br`, 'auxiliar');
    const proc = (await ag.post('/processes').send({ nonCnjNumber: 'ADM-1', responsibleId: userId, visibility: 'PRIVATE' }).expect(201)).body;
    const t = (await ag.post('/tasks').send({ title: 'Sigilosa', assigneeId: userId, processId: proc.id }).expect(201)).body;
    await ag.post(`/tasks/${t.id}/comments`).send({ body: 'veja isto', mentions: [aux.userId] }).expect(403);
    await ag.post('/tasks').send({ title: 'Para aux', assigneeId: aux.userId, processId: proc.id }).expect(403);
    await ag.post(`/tasks/${t.id}/reassign`).send({ assigneeId: aux.userId }).expect(403);
    await aux.ag.get(`/tasks/${t.id}`).expect(404);
    const c = await ag.post(`/tasks/${t.id}/comments`).send({ body: 'nota interna' }).expect(201);
    expect(c.body.mentions).toEqual([]);
  });

  it('recorrência idempotente por ciclo', async () => {
    const { ag, userId, orgId } = await signupAndLogin(app, mail);
    const r = (await ag.post('/tasks/recurrences').send({ title: 'Conferir caixa de publicações', assigneeId: userId, freq: 'semanal', weekday: 1, startDate: '2026-03-01', endDate: '2026-03-31', dueTime: '10:00' }).expect(201)).body;
    expect(r.generated).toBe(5); // segundas de março/2026: 2, 9, 16, 23, 30
    const svc = app.get(TasksService);
    expect(await svc.generate(orgId)).toBe(0);
    expect(await svc.generate(orgId, r.id, '2026-12-31')).toBe(0);
    const list = (await ag.get('/tasks?pageSize=50').expect(200)).body;
    expect(list.total).toBe(5);
    expect(list.rows[0].dueAt).toBe('2026-03-02T13:00:00.000Z');
  });

  it('workflow versionado: execução usa versão explícita e não muda com nova versão', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const rev = await invite(ag, app, mail, `rev_w_${Date.now()}@teste.com.br`, 'advogado');
    const kase = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente WF' }).expect(201)).body;
    const c = (await ag.post('/cases').send({ title: 'Caso WF', clientId: kase.id, responsibleId: userId }).expect(201)).body;
    const steps = [
      { key: 'minuta', title: 'Elaborar minuta', role: 'responsavel', offsetDays: 2, dependsOn: [] },
      { key: 'revisao', title: 'Revisar minuta', role: 'revisor', offsetDays: 4, dependsOn: ['minuta'] },
      { key: 'protocolo', title: 'Protocolar', role: 'responsavel', offsetDays: 5, dependsOn: ['revisao'], requiresApproval: true, approverRole: 'revisor' },
    ];
    await ag.post('/workflows').send({ name: 'Petição', steps: [{ ...steps[1], dependsOn: ['x'] }] }).expect(400);
    const v1 = (await ag.post('/workflows').send({ name: 'Petição inicial', steps }).expect(201)).body;
    expect(v1).toMatchObject({ key: 'peticao_inicial', version: 1 });
    await ag.post(`/workflows/${v1.id}/start`).send({ caseId: c.id, assignments: { responsavel: userId } }).expect(400);
    const run = (await ag.post(`/workflows/${v1.id}/start`).send({ caseId: c.id, baseDate: '2026-03-02', assignments: { responsavel: userId, revisor: rev.userId } }).expect(201)).body;
    const v2 = (await ag.post('/workflows').send({ key: 'peticao_inicial', name: 'Petição inicial', steps: [...steps, { key: 'comunicar', title: 'Comunicar cliente', role: 'responsavel', offsetDays: 6, dependsOn: ['protocolo'] }] }).expect(201)).body;
    expect(v2.version).toBe(2);
    const wfs = (await ag.get('/workflows').expect(200)).body;
    expect(wfs[0].versions.map((v: any) => [v.version, v.runs])).toEqual([[2, 0], [1, 1]]);
    const tasks = (await ag.get(`/tasks?workflowRunId=${run.run.id}`).expect(200)).body.rows;
    expect(tasks).toHaveLength(3);
    const byStep = Object.fromEntries(tasks.map((t: any) => [t.workflowStep, t]));
    expect(byStep.minuta.dueAt).toBe('2026-03-04T21:00:00.000Z');
    expect(byStep.revisao).toMatchObject({ assigneeId: rev.userId, blockedReason: 'Aguardando: minuta' });
    expect(byStep.protocolo).toMatchObject({ requiresApproval: true, approverId: rev.userId });
    await ag.post(`/tasks/${byStep.minuta.id}/move`).send({ to: 'concluida' }).expect(200);
    expect((await ag.get(`/tasks/${byStep.revisao.id}`).expect(200)).body.blockedReason).toBeNull();
  });

  it('agenda: conflito, redesignação com motivo e histórico, ata com encaminhamentos confirmados, feed ICS', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const base = { type: 'audiencia', title: 'Audiência de conciliação', startsAt: '2026-03-10T14:00:00-03:00', endsAt: '2026-03-10T15:00:00-03:00', responsibleId: userId, court: 'TJSP', room: 'Sala 3', modality: 'presencial' };
    await ag.post('/events').send({ ...base, endsAt: '2026-03-10T13:00:00-03:00' }).expect(400);
    const e1 = (await ag.post('/events').send(base).expect(201)).body;
    const c = await ag.post('/events').send({ ...base, title: 'Reunião', type: 'reuniao', startsAt: '2026-03-10T14:30:00-03:00', endsAt: '2026-03-10T15:30:00-03:00' }).expect(409);
    expect(c.body.conflicts[0].id).toBe(e1.id);
    const e2 = (await ag.post('/events').send({ ...base, title: 'Reunião', type: 'reuniao', startsAt: '2026-03-10T14:30:00-03:00', endsAt: '2026-03-10T15:30:00-03:00', force: true }).expect(201)).body;
    expect(e2.conflicts).toHaveLength(1);

    await ag.patch(`/events/${e1.id}`).send({ startsAt: '2026-03-12T14:00:00-03:00', endsAt: '2026-03-12T15:00:00-03:00' }).expect(400);
    await ag.patch(`/events/${e1.id}`).send({ startsAt: '2026-03-12T14:00:00-03:00', endsAt: '2026-03-12T15:00:00-03:00', reason: 'Redesignada pelo juízo' }).expect(200);
    const d = (await ag.get(`/events/${e1.id}`).expect(200)).body;
    expect(d.history.find((h: any) => h.action === 'event.reschedule').changes.reason).toBe('Redesignada pelo juízo');

    const range = (await ag.get('/events?from=2026-03-01T00:00:00Z&to=2026-03-31T23:59:59Z').expect(200)).body;
    expect(range.events).toHaveLength(2);

    // ata: nada é criado sem confirmação
    const m = await ag.post(`/events/${e2.id}/minutes`).send({ decisions: 'Acordo parcial', followUps: [{ title: 'Enviar minuta de acordo', kind: 'tarefa', dueDate: '2026-03-15' }, { title: 'Recurso', kind: 'prazo', critical: true }] }).expect(200);
    expect(m.body.status).toBe('realizado');
    expect((await ag.get(`/tasks?eventId=${e2.id}`).expect(200)).body.total).toBe(0);
    const f = (await ag.post(`/events/${e2.id}/followups`).send({ indexes: [0] }).expect(200)).body;
    expect(f.created).toHaveLength(1);
    expect((await ag.post(`/events/${e2.id}/followups`).send({ indexes: [0] }).expect(200)).body.created).toHaveLength(0);

    // feed ICS (exportação)
    const feed = (await ag.post('/events/feed').expect(201)).body;
    expect(feed.note).toMatch(/somente-leitura/);
    const ics = await request(app.getHttpServer()).get(`/api/ics/${feed.token}.ics`).expect(200);
    expect(ics.headers['content-type']).toMatch(/text\/calendar/);
    expect(ics.text).toContain('BEGIN:VCALENDAR');
    expect(ics.text).toContain('SUMMARY:Audiência: Audiência de conciliação');
    expect(ics.text).toContain('DTSTART:20260312T170000Z');
    await ag.delete('/events/feed').expect(200);
    await request(app.getHttpServer()).get(`/api/ics/${feed.token}.ics`).expect(404);

    const other = await signupAndLogin(app, mail);
    await other.ag.get(`/events/${e1.id}`).expect(404);
    expect((await other.ag.get('/events?from=2026-03-01T00:00:00Z&to=2026-03-31T23:59:59Z').expect(200)).body.events).toHaveLength(0);
  });
});
