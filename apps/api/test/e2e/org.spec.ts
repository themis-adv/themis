import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { agent, createApp, FakeMail, resetDb, signupAndLogin } from './helpers';

describe('Escritório, membros, perfis e auditoria (01.05, 01.06, 03.x)', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('dados institucionais: valida CNPJ e versiona campos que afetam documentos', async () => {
    const { ag } = await signupAndLogin(app, mail);
    await ag.patch('/org').send({ cnpj: '11.111.111/1111-11' }).expect(400);
    await ag.patch('/org').send({ legalName: 'Souza Sociedade de Advogados', cnpj: '11.222.333/0001-81' }).expect(200);
    await ag.patch('/org').send({ documentFooter: 'Rua A, 1' }).expect(200);
    const v = await ag.get('/org/versions').expect(200);
    expect(v.body.length).toBe(2);
    const org = await ag.get('/org').expect(200);
    expect(org.body.cnpj).toBe('11222333000181');
  });

  it('onboarding salva progresso por etapa e conclui', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const r = await ag.put('/org/onboarding/sociedade').send({ ok: true }).expect(200);
    expect(r.body.step).toBe('oabs');
    await ag.put('/org/onboarding/inexistente').send({}).expect(400);
    await ag.post('/org/onboarding/finish').expect(200);
    const cl = await ag.get('/org/checklist').expect(200);
    expect(cl.body.find((c: any) => c.key === 'mfa').done).toBe(false);
  });

  it('convite: aceite cria conta, aplica perfil; convite revogado não funciona', async () => {
    const { ag: admin } = await signupAndLogin(app, mail);
    const roles = (await admin.get('/roles').expect(200)).body;
    const aux = roles.find((r: any) => r.key === 'auxiliar');
    await admin.post('/members/invite').send({ email: 'Aux@Teste.com', roleId: aux.id }).expect(201);
    const token = mail.lastLink('aux@teste.com', '/convite?token');
    const info = await agent(app).get(`/invites/${token}`).expect(200);
    expect(info.body).toMatchObject({ email: 'aux@teste.com', hasAccount: false });
    const guest = agent(app);
    await guest.post(`/invites/${token}/accept-new`).send({ name: 'Auxiliar', password: 'senhaForte123', acceptTerms: true }).expect(201);
    await guest.post(`/invites/${token}/accept-new`).send({ name: 'Auxiliar', password: 'senhaForte123', acceptTerms: true }).expect(400);
    await guest.post('/auth/login').send({ email: 'aux@teste.com', password: 'senhaForte123' }).expect(200);
    const me = (await guest.get('/auth/me').expect(200)).body;
    expect(me.role).toBe('auxiliar');
    // Auxiliar não pode convidar nem ver auditoria (negado por padrão)
    await guest.post('/members/invite').send({ email: 'x@y.com', roleId: aux.id }).expect(403);
    await guest.get('/audit').expect(403);

    await admin.post('/members/invite').send({ email: 'outro@teste.com', roleId: aux.id }).expect(201);
    const t2 = mail.lastLink('outro@teste.com', '/convite?token');
    const list = (await admin.get('/members').expect(200)).body;
    await admin.delete(`/members/invites/${list.invites[0].id}`).expect(200);
    await agent(app).get(`/invites/${t2}`).expect(400);
  });

  it('suspensão retira o acesso imediatamente; escritório mantém um administrador', async () => {
    const { ag: admin, userId: adminId } = await signupAndLogin(app, mail);
    const roles = (await admin.get('/roles').expect(200)).body;
    await admin.post('/members/invite').send({ email: 'adv@susp.com', roleId: roles.find((r: any) => r.key === 'advogado').id }).expect(201);
    const guest = agent(app);
    await guest.post(`/invites/${mail.lastLink('adv@susp.com', '/convite?token')}/accept-new`).send({ name: 'Adv', password: 'senhaForte123', acceptTerms: true }).expect(201);
    await guest.post('/auth/login').send({ email: 'adv@susp.com', password: 'senhaForte123' }).expect(200);
    await guest.get('/org').expect(200);
    const members = (await admin.get('/members').expect(200)).body.members;
    const adv = members.find((m: any) => m.email === 'adv@susp.com');
    await admin.patch(`/members/${adv.id}`).send({ status: 'SUSPENDED' }).expect(200);
    await guest.get('/org').expect(403);
    const me = members.find((m: any) => m.userId === adminId);
    await admin.patch(`/members/${me.id}`).send({ status: 'SUSPENDED' }).expect(400);
  });

  it('perfil personalizado com matriz de permissões; Administrador é imutável', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const cat = (await ag.get('/roles/catalog').expect(200)).body;
    expect(Object.keys(cat.actions)).toEqual(['view', 'create', 'edit', 'delete', 'approve', 'export']);
    const r = await ag.post('/roles').send({ name: 'Estagiário', permissions: { contatos: ['view', 'hackear'], inexistente: ['view'] } }).expect(201);
    expect(r.body.permissions).toEqual({ contatos: ['view'] });
    const admin = (await ag.get('/roles').expect(200)).body.find((x: any) => x.key === 'admin');
    await ag.patch(`/roles/${admin.id}`).send({ name: 'Hack' }).expect(400);
    await ag.delete(`/roles/${r.body.id}`).expect(200);
  });

  it('equipes com líder e substituto; transferência em lote exige confirmação', async () => {
    const { ag, userId } = await signupAndLogin(app, mail);
    const t = await ag.post('/teams').send({ name: 'Trabalhista', leaderId: userId, memberIds: [userId] }).expect(201);
    await ag.post('/teams').send({ name: 'Cível', memberIds: ['00000000-0000-0000-0000-000000000000'] }).expect(400);
    const teams = (await ag.get('/teams').expect(200)).body;
    expect(teams[0].members).toHaveLength(1);
    const dry = await ag.post('/members/transfer').send({ fromUserId: userId, toUserId: userId, scope: ['cases'] }).expect(200);
    expect(dry.body.dryRun).toBe(true);
    await ag.delete(`/teams/${t.body.id}`).expect(200);
  });

  it('isolamento entre escritórios: dados de outro tenant são inacessíveis', async () => {
    const a = await signupAndLogin(app, mail, { orgName: 'Escritório A' });
    const b = await signupAndLogin(app, mail, { orgName: 'Escritório B' });
    await a.ag.post('/teams').send({ name: 'Equipe secreta A', memberIds: [] }).expect(201);
    const teamsB = (await b.ag.get('/teams').expect(200)).body;
    expect(teamsB.find((t: any) => t.name === 'Equipe secreta A')).toBeUndefined();
    await b.ag.post('/auth/select-org').send({ orgId: a.orgId }).expect(403);
    const auditB = (await b.ag.get('/audit').expect(200)).body.rows;
    expect(auditB.every((r: any) => r.organizationId === b.orgId)).toBe(true);
  });

  it('auditoria encadeada detecta adulteração', async () => {
    const { ag, orgId } = await signupAndLogin(app, mail);
    await ag.patch('/org').send({ name: 'Nome Novo' }).expect(200);
    expect((await ag.get('/audit/verify').expect(200)).body.ok).toBe(true);
    const owner = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_OWNER_URL } } });
    const changed = await owner.$transaction(async (tx) => {
      // Simula um atacante com acesso direto ao banco (dono das tabelas).
      await tx.$executeRawUnsafe('ALTER TABLE "AuditLog" NO FORCE ROW LEVEL SECURITY');
      return tx.$executeRaw`UPDATE "AuditLog" SET action = 'adulterado' WHERE "organizationId" = ${orgId}::uuid AND action = 'org.updated'`;
    });
    await owner.$executeRawUnsafe('ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY');
    expect(changed).toBe(1);
    await owner.$disconnect();
    expect((await ag.get('/audit/verify').expect(200)).body.ok).toBe(false);
  });

  it('a aplicação não consegue apagar nem alterar o log de auditoria', async () => {
    const app_ = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
    await expect(app_.$executeRaw`UPDATE "AuditLog" SET action = 'x'`).rejects.toThrow(/permission denied/);
    await expect(app_.$executeRaw`DELETE FROM "AuditLog"`).rejects.toThrow(/permission denied/);
    await app_.$disconnect();
  });
});
