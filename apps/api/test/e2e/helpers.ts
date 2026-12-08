import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { authenticator } from 'otplib';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { MailService } from '../../src/common/mail.service';

export class FakeMail {
  sent: { to: string; subject: string; text: string }[] = [];
  async send(to: string, subject: string, text: string) {
    this.sent.push({ to, subject, text });
    return { sent: true };
  }
  lastLink(to: string, path: string) {
    const m = [...this.sent].reverse().find((x) => x.to === to && x.text.includes(path));
    const match = m?.text.match(new RegExp(`${path.replace('?', '\\?')}=([A-Za-z0-9_-]+)`));
    if (!match) throw new Error(`Nenhum e-mail para ${to} com ${path}`);
    return match[1];
  }
}

let migrated = false;
export async function resetDb() {
  if (!migrated) {
    execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: process.env.DATABASE_OWNER_URL }, stdio: 'pipe' });
    migrated = true;
  }
  const owner = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_OWNER_URL } } });
  const tables: { tablename: string }[] = await owner.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  await owner.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(',')} CASCADE`);
  await owner.$disconnect();
}

export async function createApp() {
  const mail = new FakeMail();
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MailService).useValue(mail)
    .compile();
  const app = mod.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return { app, mail };
}

/** Agente HTTP com cookie e cabeçalho CSRF. */
export function agent(app: INestApplication) {
  const a = request.agent(app.getHttpServer());
  const wrap = (m: 'get' | 'post' | 'patch' | 'put' | 'delete') => (url: string) => {
    const r = a[m](`/api${url}`);
    return m === 'get' ? r : r.set('x-themis-csrf', '1');
  };
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), put: wrap('put'), delete: wrap('delete') };
}
export type Agent = ReturnType<typeof agent>;

let n = 0;
/** Cria conta verificada + escritório e devolve agente autenticado. */
export async function signupAndLogin(app: INestApplication, mail: FakeMail, opts: { orgName?: string } = {}) {
  const email = `user${++n}_${Date.now()}@teste.com.br`;
  const password = 'senhaForte123';
  const ag = agent(app);
  await ag.post('/auth/signup').send({ name: `Usuário ${n}`, email, password, orgName: opts.orgName ?? `Escritório ${n}`, acceptTerms: true }).expect(201);
  const token = mail.lastLink(email, '/verificar-email?token');
  const v = await ag.post('/auth/verify-email').send({ token }).expect(200);
  await ag.post('/auth/login').send({ email, password }).expect(200);
  const me = await ag.get('/auth/me').expect(200);
  return { ag, email, password, orgId: v.body.orgId as string, userId: me.body.user.id as string };
}

export const totp = (secret: string) => authenticator.generate(secret);

export async function invite(admin: Agent, app: INestApplication, mail: FakeMail, email: string, roleKey: string) {
  const roles = (await admin.get('/roles').expect(200)).body;
  await admin.post('/members/invite').send({ email, roleId: roles.find((r: any) => r.key === roleKey).id }).expect(201);
  const ag = agent(app);
  await ag.post(`/invites/${mail.lastLink(email, '/convite?token')}/accept-new`).send({ name: email.split('@')[0], password: 'senhaForte123', acceptTerms: true }).expect(201);
  await ag.post('/auth/login').send({ email, password: 'senhaForte123' }).expect(200);
  const me = (await ag.get('/auth/me').expect(200)).body;
  return { ag, userId: me.user.id as string };
}
