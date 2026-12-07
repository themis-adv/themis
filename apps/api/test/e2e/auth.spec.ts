import { INestApplication } from '@nestjs/common';
import { agent, createApp, FakeMail, resetDb, signupAndLogin, totp } from './helpers';

describe('Autenticação (01.02, 01.03, 01.04)', () => {
  let app: INestApplication;
  let mail: FakeMail;

  beforeAll(async () => {
    await resetDb();
    ({ app, mail } = await createApp());
  });
  afterAll(() => app.close());

  it('cadastro exige termos, senha forte e e-mail válido', async () => {
    const ag = agent(app);
    const r = await ag.post('/auth/signup').send({ name: 'A', email: 'x', password: '123', orgName: 'E', acceptTerms: false }).expect(400);
    expect(r.body.issues.map((i: any) => i.path)).toEqual(expect.arrayContaining(['email', 'password', 'acceptTerms']));
  });

  it('não entra antes de confirmar o e-mail; confirmação cria escritório e administrador', async () => {
    const ag = agent(app);
    await ag.post('/auth/signup').send({ name: 'Ana Souza', email: '  Ana@Exemplo.com ', password: 'senhaForte123', orgName: 'Souza Advocacia', acceptTerms: true }).expect(201);
    const login1 = await ag.post('/auth/login').send({ email: 'ana@exemplo.com', password: 'senhaForte123' }).expect(403);
    expect(login1.body.code).toBe('EMAIL_NOT_VERIFIED');
    const token = mail.lastLink('ana@exemplo.com', '/verificar-email?token');
    const v = await ag.post('/auth/verify-email').send({ token }).expect(200);
    expect(v.body.orgId).toBeTruthy();
    await ag.post('/auth/verify-email').send({ token }).expect(400); // uso único
    await ag.post('/auth/login').send({ email: 'ANA@exemplo.com', password: 'senhaForte123' }).expect(200);
    const me = await ag.get('/auth/me').expect(200);
    expect(me.body.activeOrgId).toBe(v.body.orgId);
    expect(me.body.role).toBe('admin');
    expect(me.body.organizations[0].name).toBe('Souza Advocacia');
  });

  it('cadastro duplicado não revela a existência do e-mail', async () => {
    const ag = agent(app);
    const r = await ag.post('/auth/signup').send({ name: 'Outra', email: 'ana@exemplo.com', password: 'senhaForte123', orgName: 'Outro Escritório', acceptTerms: true }).expect(201);
    expect(r.body.message).toMatch(/link de confirmação/);
    expect(mail.sent.at(-1)!.subject).toMatch(/Tentativa de cadastro/);
  });

  it('login com erro usa mensagem genérica e bloqueia após 5 falhas', async () => {
    const ag = agent(app);
    const a = await ag.post('/auth/login').send({ email: 'naoexiste@x.com', password: 'qualquer' }).expect(401);
    const b = await ag.post('/auth/login').send({ email: 'ana@exemplo.com', password: 'errada' }).expect(401);
    expect(a.body.message).toBe(b.body.message);
    for (let i = 0; i < 4; i++) await ag.post('/auth/login').send({ email: 'ana@exemplo.com', password: 'errada' });
    const locked = await ag.post('/auth/login').send({ email: 'ana@exemplo.com', password: 'senhaForte123' }).expect(401);
    expect(locked.body.message).toMatch(/Muitas tentativas/);
  });

  it('recuperação de senha por link de uso único revoga sessões', async () => {
    const { ag, email } = await signupAndLogin(app, mail);
    await agent(app).post('/auth/forgot-password').send({ email }).expect(200);
    const generic = await agent(app).post('/auth/forgot-password').send({ email: 'ninguem@x.com' }).expect(200);
    expect(generic.body.message).toMatch(/Se os dados/);
    const token = mail.lastLink(email, '/redefinir-senha?token');
    await agent(app).post('/auth/reset-password').send({ token, password: 'novaSenha456' }).expect(200);
    await agent(app).post('/auth/reset-password').send({ token, password: 'outraSenha789' }).expect(400);
    await ag.get('/auth/me').expect(401); // sessão antiga revogada
    await agent(app).post('/auth/login').send({ email, password: 'novaSenha456' }).expect(200);
  });

  it('MFA TOTP: ativação, login em duas etapas e bloqueio de reutilização do código', async () => {
    const { ag, email, password } = await signupAndLogin(app, mail);
    const setup = await ag.post('/auth/mfa/setup').expect(200);
    expect(setup.body.qr).toMatch(/^data:image\/png/);
    await ag.post('/auth/mfa/enable').send({ code: '000000' }).expect(400);
    const firstCode = totp(setup.body.secret);
    await ag.post('/auth/mfa/enable').send({ code: firstCode }).expect(200);

    const ag2 = agent(app);
    const l = await ag2.post('/auth/login').send({ email, password }).expect(200);
    expect(l.body.mfaRequired).toBe(true);
    await ag2.get('/auth/me').expect(401); // bloqueado até o segundo fator
    // o mesmo código usado na ativação não pode ser reutilizado
    await ag2.post('/auth/mfa/verify').send({ code: firstCode }).expect(401);
    // código do próximo intervalo (aceito pela janela de ±1) conclui o login
    const { authenticator } = require('otplib');
    const next = authenticator.clone({ epoch: Date.now() + 30_000 }).generate(setup.body.secret);
    await ag2.post('/auth/mfa/verify').send({ code: next }).expect(200);
    await ag2.get('/auth/me').expect(200);
  });

  it('sessões: listar e encerrar as demais', async () => {
    const { ag, email, password } = await signupAndLogin(app, mail);
    const other = agent(app);
    await other.post('/auth/login').send({ email, password }).expect(200);
    const list = await ag.get('/auth/sessions').expect(200);
    expect(list.body).toHaveLength(2);
    expect(list.body.filter((s: any) => s.current)).toHaveLength(1);
    await ag.post('/auth/sessions/revoke-others').expect(200);
    await other.get('/auth/me').expect(401);
    await ag.get('/auth/me').expect(200);
  });

  it('mutações sem cabeçalho CSRF são recusadas', async () => {
    const { ag } = await signupAndLogin(app, mail);
    const supertest = require('supertest');
    await supertest(app.getHttpServer()).post('/api/auth/logout').expect(403);
    await ag.get('/auth/me').expect(200);
  });
});
