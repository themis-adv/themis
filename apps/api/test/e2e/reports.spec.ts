import { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { cnjCheckDigits } from '../../src/common/br-docs';
import { DbService } from '../../src/common/db.service';
import { ReportsService } from '../../src/reports/reports.service';
import { createApp, FakeMail, invite, resetDb, signupAndLogin } from './helpers';

const cnj = (n: string) => `${n}${cnjCheckDigits(n, '2024', '8', '26', '0100')}20248260100`;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const binary = (res: any, cb: any) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

describe('Relatórios (18): métricas definidas, permissão, exportação com link temporário e agendamento', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('carteira, êxito, tarefas, CRM e financeiro com regras de corte; exportações protegidas', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const fin = await invite(ag, app, mail, `fin_r_${Date.now()}@teste.com.br`, 'financeiro');
    const aux = await invite(ag, app, mail, `aux_r_${Date.now()}@teste.com.br`, 'auxiliar');
    const cli = (await ag.post('/contacts').send({ kind: 'PF', name: 'Cliente R', isClient: true }).expect(201)).body;
    const kase = (await ag.post('/cases').send({ title: 'Caso R', clientId: cli.id, responsibleId: userId }).expect(201)).body;
    const p1 = (await ag.post('/processes').send({ cnj: cnj('0000501'), caseId: kase.id, responsibleId: userId, court: 'TJSP', claimValueCents: 1000000 }).expect(201)).body;
    await ag.post('/processes').send({ cnj: cnj('0000502'), responsibleId: userId, court: 'TRT2', claimValueCents: 500000 }).expect(201);
    await ag.post('/processes').send({ nonCnjNumber: '=HYPERLINK("x")', responsibleId: userId }).expect(201);
    await ag.post(`/processes/${p1.id}/close`).send({ outcome: 'procedente', success: 'exito', decidedAt: today(), amountCents: 2500000, reason: 'Sentença transitada' }).expect(200);

    const q = `from=${today().slice(0, 8)}01&to=${today()}`;
    const ativos = (await ag.get(`/reports/processos?${q}`).expect(200)).body;
    expect(ativos.summary[0].value).toBe(2); // encerrado não conta como ativo
    expect((await ag.get(`/reports/processos?${q}&basis=criados`).expect(200)).body.summary[0].value).toBe(3);
    const ex = (await ag.get(`/reports/exito?${q}`).expect(200)).body;
    expect(ex.summary[0].value).toBe(1);
    expect(ex.summary[2].value).toBe('25000.00'); // resultado econômico
    expect(ex.summary[3].value).toBe('0.00'); // honorários recebidos: separados

    await ag.post('/tasks').send({ title: 'Atrasada', assigneeId: userId, dueAt: new Date(Date.now() - 3_600_000).toISOString() }).expect(201);
    const t = (await ag.get(`/reports/tarefas?${q}`).expect(200)).body;
    expect(t.summary.find((x: any) => x.label.startsWith('Atrasadas')).value).toBe(1);

    await ag.post('/crm/leads').send({ name: 'Lead 1', source: 'indicacao', ownerId: userId }).expect(201);
    expect((await ag.get(`/reports/crm?${q}`).expect(200)).body.summary[0].value).toBe(1);

    // financeiro: só quem acessa o módulo; projetado × recebido
    await aux.ag.get(`/reports/financeiro?${q}`).expect(403);
    const f = (await fin.ag.get(`/reports/financeiro?${q}`).expect(200)).body;
    expect(f.rows).toHaveLength(1);
    expect(f.notes.join(' ')).toMatch(/não se somam/);

    // exportação: exige permissão de exportar; CSV neutraliza fórmula; XLSX abre; PDF ok
    await aux.ag.post('/reports/tarefas/export').send({ from: today(), to: today(), format: 'csv' }).expect(403);
    const csv = (await ag.post('/reports/processos/export').send({ from: today().slice(0, 8) + '01', to: today(), basis: 'criados', format: 'csv' }).expect(201)).body;
    const file = await ag.get(`/reports/exports/${csv.id}/download`).expect(200);
    expect(file.text).toContain(`"'=HYPERLINK(""x"")"`);
    const xl = (await ag.post('/reports/processos/export').send({ from: today(), to: today(), format: 'xlsx' }).expect(201)).body;
    const xf = await ag.get(`/reports/exports/${xl.id}/download`).buffer(true).parse(binary).expect(200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xf.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Resumo', 'Dados']);
    const pdf = (await ag.post('/reports/exito/export').send({ from: today(), to: today(), format: 'pdf' }).expect(201)).body;
    expect((await ag.get(`/reports/exports/${pdf.id}/download`).buffer(true).parse(binary).expect(200)).body.subarray(0, 4).toString()).toBe('%PDF');

    // download só de quem gerou; vencido some
    const own = (await fin.ag.post('/reports/financeiro/export').send({ from: today(), to: today(), format: 'csv' }).expect(201)).body;
    await aux.ag.get(`/reports/exports/${own.id}/download`).expect(404);
    await ag.get(`/reports/exports/${own.id}/download`).expect(200); // administrador
    await app.get(DbService).system((tx) => tx.exportFile.update({ where: { id: own.id }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await fin.ag.get(`/reports/exports/${own.id}/download`).expect(404);
    expect(await app.get(ReportsService).cleanupExports()).toBe(1);

    // outro escritório não enxerga
    const other = await signupAndLogin(app, mail);
    await other.ag.get(`/reports/exports/${csv.id}/download`).expect(404);
    expect((await other.ag.get(`/reports/processos?${q}&basis=criados`).expect(200)).body.summary[0].value).toBe(0);
  });

  it('agendamento: destinatário precisa de acesso; envio leva link autenticado, sem anexo', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const aux = await invite(ag, app, mail, `aux_s_${Date.now()}@teste.com.br`, 'auxiliar');
    const fin = await invite(ag, app, mail, `fin_s_${Date.now()}@teste.com.br`, 'financeiro');
    await ag.post('/reports/schedules').send({ name: 'Caixa mensal', report: 'financeiro', format: 'xlsx', frequency: 'mensal', recipientIds: [aux.userId], params: {} }).expect(400);
    const s = (await ag.post('/reports/schedules').send({ name: 'Caixa mensal', report: 'financeiro', format: 'xlsx', frequency: 'mensal', recipientIds: [fin.userId], params: {} }).expect(201)).body;
    await app.get(DbService).system((tx) => tx.reportSchedule.update({ where: { id: s.id }, data: { nextRunAt: new Date(Date.now() - 1000) } }));
    const before = mail.sent.length;
    expect(await app.get(ReportsService).runDue()).toBe(1);
    const m = mail.sent.slice(before).find((x) => x.subject.includes('Financeiro'))!;
    expect(m.text).toMatch(/\/relatorios\/exportacoes\/[0-9a-f-]{36}/);
    const id = m.text.match(/exportacoes\/([0-9a-f-]{36})/)![1];
    await fin.ag.get(`/reports/exports/${id}/download`).expect(200);
    const after = (await ag.get('/reports/schedules').expect(200)).body[0];
    expect(new Date(after.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });
});
