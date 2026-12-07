import { BadRequestException, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { authenticator } from 'otplib';

authenticator.options = { window: 1, step: 30 };
import QRCode from 'qrcode';
import { AuthContext } from '../common/auth-context';
import { AuditService } from '../common/audit.service';
import { decryptSecret, encryptSecret, randomToken, sha256 } from '../common/crypto';
import { DbService, Tx } from '../common/db.service';
import { MailService } from '../common/mail.service';
import { DEFAULT_ROLES } from '../common/permissions';
import { normalizeEmail } from '../common/validation';

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 /* Argon2id */ } as const;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const VERIFY_TTL_MS = 1000 * 60 * 60 * 24;
const RESET_TTL_MS = 1000 * 60 * 30;
const MAX_FAILED = 5;
const LOCK_MS = 1000 * 60 * 15;

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

// Hash usado para gastar o mesmo tempo quando o e-mail não existe (não revelar existência).
let dummyHash: Promise<string> | null = null;

@Injectable()
export class AuthService {
  private readonly log = new Logger('Auth');
  constructor(private db: DbService, private audit: AuditService, private mail: MailService) {}

  hashPassword(p: string) {
    return argonHash(p, ARGON);
  }

  private appUrl(path: string) {
    return `${process.env.APP_URL ?? 'http://localhost:3000'}${path}`;
  }

  // ---------- Cadastro (01.02) ----------

  async signup(input: { name: string; email: string; password: string; orgName: string }, client: ClientInfo) {
    const email = normalizeEmail(input.email);
    const existing = await this.db.raw.user.findUnique({ where: { email } });
    if (existing) {
      // Resposta idêntica; avisa o titular por e-mail em vez de revelar na tela.
      await this.mail.send(email, 'Tentativa de cadastro no THEMIS',
        `Alguém tentou criar uma conta THEMIS com este e-mail. Se foi você, entre em ${this.appUrl('/entrar')} ou recupere a senha em ${this.appUrl('/recuperar-senha')}.`);
      return;
    }
    const passwordHash = await this.hashPassword(input.password);
    const token = randomToken();
    await this.db.system(async (tx) => {
      const user = await tx.user.create({ data: { email, name: input.name.trim(), passwordHash } });
      await tx.userToken.create({
        data: {
          userId: user.id,
          purpose: 'EMAIL_VERIFY',
          tokenHash: sha256(token),
          expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
          data: { orgName: input.orgName.trim() },
        },
      });
      await this.audit.log(tx, { orgId: null, actorId: user.id, action: 'auth.signup', entityType: 'user', entityId: user.id, ip: client.ip });
    });
    await this.mail.send(email, 'Confirme seu e-mail no THEMIS',
      `Olá, ${input.name.trim()}.\n\nConfirme seu e-mail para ativar o escritório "${input.orgName.trim()}":\n${this.appUrl(`/verificar-email?token=${token}`)}\n\nO link expira em 24 horas.`);
  }

  async resendVerification(emailRaw: string) {
    const email = normalizeEmail(emailRaw);
    const user = await this.db.raw.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt) return;
    const last = await this.db.raw.userToken.findFirst({ where: { userId: user.id, purpose: 'EMAIL_VERIFY' }, orderBy: { createdAt: 'desc' } });
    const token = randomToken();
    await this.db.raw.userToken.create({
      data: { userId: user.id, purpose: 'EMAIL_VERIFY', tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_MS), data: last?.data ?? {} },
    });
    await this.mail.send(email, 'Confirme seu e-mail no THEMIS', `Confirme seu e-mail:\n${this.appUrl(`/verificar-email?token=${token}`)}`);
  }

  /** Valida o e-mail e cria o escritório com o usuário como administrador. */
  async verifyEmail(token: string, client: ClientInfo) {
    const t = await this.db.raw.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.purpose !== 'EMAIL_VERIFY' || t.usedAt || t.expiresAt < new Date()) {
      throw new BadRequestException('Link inválido ou expirado');
    }
    return this.db.system(async (tx) => {
      const claimed = await tx.userToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Link já utilizado');
      const user = await tx.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: new Date() } });
      const orgName = (t.data as any)?.orgName;
      let orgId: string | null = null;
      const hasOrg = await tx.membership.count({ where: { userId: user.id } });
      if (orgName && !hasOrg) orgId = (await this.createOrganization(tx, orgName, user.id, client)).id;
      await this.audit.log(tx, { orgId, actorId: user.id, action: 'auth.email_verified', entityType: 'user', entityId: user.id, ip: client.ip });
      return { email: user.email, orgId };
    });
  }

  async createOrganization(tx: Tx, name: string, ownerId: string, client: ClientInfo) {
    const org = await tx.organization.create({ data: { name, onboarding: { step: 'sociedade', done: [] } } });
    let adminRoleId = '';
    for (const r of DEFAULT_ROLES) {
      const role = await tx.role.create({
        data: { organizationId: org.id, key: r.key, name: r.name, system: true, permissions: r.permissions as object },
      });
      if (r.key === 'admin') adminRoleId = role.id;
    }
    await tx.membership.create({ data: { organizationId: org.id, userId: ownerId, roleId: adminRoleId } });
    await this.audit.log(tx, { orgId: org.id, actorId: ownerId, action: 'org.created', entityType: 'organization', entityId: org.id, changes: { name }, ip: client.ip });
    return org;
  }

  // ---------- Login (01.03) ----------

  async login(emailRaw: string, password: string, client: ClientInfo) {
    const email = normalizeEmail(emailRaw);
    const user = await this.db.raw.user.findUnique({ where: { email } });
    const fail = () => new UnauthorizedException('E-mail ou senha incorretos');
    if (!user) {
      dummyHash ??= this.hashPassword('senha-inexistente-123');
      await argonVerify(await dummyHash, password).catch(() => false);
      throw fail();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException('Muitas tentativas. Tente novamente em alguns minutos ou recupere a senha.');
    }
    const ok = await argonVerify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLogins + 1;
      await this.db.raw.user.update({
        where: { id: user.id },
        data: { failedLogins: failed >= MAX_FAILED ? 0 : failed, lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null },
      });
      await this.db.system((tx) => this.audit.log(tx, { orgId: null, actorId: user.id, action: 'auth.login_failed', entityType: 'user', entityId: user.id, ip: client.ip }));
      throw fail();
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({ message: 'Confirme seu e-mail antes de entrar.', code: 'EMAIL_NOT_VERIFIED' });
    }
    await this.db.raw.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });

    // Escritório ativo: se só há um, já seleciona.
    const memberships = await this.db.user(user.id, (tx) =>
      tx.membership.findMany({ where: { userId: user.id, status: 'ACTIVE' }, select: { organizationId: true } }));
    const token = randomToken();
    const mfaPending = !!user.mfaEnabledAt;
    await this.db.raw.session.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        activeOrgId: memberships.length === 1 ? memberships[0].organizationId : null,
        mfaPending,
        ip: client.ip,
        userAgent: client.userAgent?.slice(0, 300) ?? null,
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      },
    });
    await this.db.system((tx) => this.audit.log(tx, { orgId: null, actorId: user.id, action: mfaPending ? 'auth.login_password_ok' : 'auth.login', entityType: 'user', entityId: user.id, ip: client.ip }));
    return { token, mfaRequired: mfaPending };
  }

  async logout(sessionId: string) {
    await this.db.raw.session.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  }

  // ---------- Recuperação (01.03) ----------

  async forgotPassword(emailRaw: string) {
    const email = normalizeEmail(emailRaw);
    const user = await this.db.raw.user.findUnique({ where: { email } });
    if (!user) return;
    const token = randomToken();
    await this.db.raw.userToken.create({
      data: { userId: user.id, purpose: 'PASSWORD_RESET', tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
    });
    await this.mail.send(email, 'Redefinição de senha — THEMIS',
      `Para criar uma nova senha, acesse:\n${this.appUrl(`/redefinir-senha?token=${token}`)}\n\nO link vale 30 minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail.`);
  }

  async resetPassword(token: string, password: string, client: ClientInfo) {
    const t = await this.db.raw.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.purpose !== 'PASSWORD_RESET' || t.usedAt || t.expiresAt < new Date()) {
      throw new BadRequestException('Link inválido ou expirado');
    }
    const passwordHash = await this.hashPassword(password);
    await this.db.system(async (tx) => {
      const claimed = await tx.userToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Link já utilizado');
      // Redefinir a senha também confirma o e-mail (o link chegou à caixa do titular).
      await tx.user.update({ where: { id: t.userId }, data: { passwordHash, failedLogins: 0, lockedUntil: null, emailVerifiedAt: new Date() } });
      await tx.session.updateMany({ where: { userId: t.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log(tx, { orgId: null, actorId: t.userId, action: 'auth.password_reset', entityType: 'user', entityId: t.userId, ip: client.ip });
    });
  }

  async changePassword(a: AuthContext, current: string, next: string) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (!(await argonVerify(user.passwordHash, current).catch(() => false))) throw new BadRequestException('Senha atual incorreta');
    await this.db.raw.user.update({ where: { id: a.userId }, data: { passwordHash: await this.hashPassword(next) } });
    await this.db.raw.session.updateMany({ where: { userId: a.userId, revokedAt: null, id: { not: a.sessionId } }, data: { revokedAt: new Date() } });
    await this.db.system((tx) => this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'auth.password_changed', entityType: 'user', entityId: a.userId, ip: a.ip }));
  }

  // ---------- MFA TOTP (01.03) ----------

  private checkTotp(secretEnc: string, code: string, lastStep: bigint | null) {
    const delta = authenticator.checkDelta(code.replace(/\s/g, ''), decryptSecret(secretEnc));
    if (delta === null) return null;
    const step = BigInt(Math.floor(Date.now() / 30000) + delta);
    if (lastStep != null && step <= lastStep) return null; // código já usado
    return step;
  }

  async mfaSetup(a: AuthContext) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (user.mfaEnabledAt) throw new BadRequestException('A verificação em duas etapas já está ativa');
    const secret = authenticator.generateSecret(20);
    await this.db.raw.user.update({ where: { id: a.userId }, data: { mfaSecretEnc: encryptSecret(secret) } });
    const uri = authenticator.keyuri(user.email, 'THEMIS', secret);
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
  }

  async mfaEnable(a: AuthContext, code: string) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (!user.mfaSecretEnc || user.mfaEnabledAt) throw new BadRequestException('Inicie a configuração primeiro');
    const step = this.checkTotp(user.mfaSecretEnc, code, null);
    if (step == null) throw new BadRequestException('Código inválido');
    await this.db.raw.user.update({ where: { id: a.userId }, data: { mfaEnabledAt: new Date(), mfaLastStep: step } });
    await this.db.system((tx) => this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'auth.mfa_enabled', entityType: 'user', entityId: a.userId, ip: a.ip }));
  }

  async mfaDisable(a: AuthContext, code: string, password: string) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (!user.mfaEnabledAt || !user.mfaSecretEnc) throw new BadRequestException('A verificação em duas etapas não está ativa');
    if (!(await argonVerify(user.passwordHash, password).catch(() => false))) throw new BadRequestException('Senha incorreta');
    if (this.checkTotp(user.mfaSecretEnc, code, user.mfaLastStep) == null) throw new BadRequestException('Código inválido');
    await this.db.raw.user.update({ where: { id: a.userId }, data: { mfaEnabledAt: null, mfaSecretEnc: null, mfaLastStep: null } });
    await this.db.system((tx) => this.audit.log(tx, { orgId: a.orgId, actorId: a.userId, action: 'auth.mfa_disabled', entityType: 'user', entityId: a.userId, ip: a.ip }));
  }

  async mfaVerifyLogin(a: AuthContext, code: string) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    if (!user.mfaSecretEnc) throw new BadRequestException('MFA não configurado');
    const session = await this.db.raw.session.findUniqueOrThrow({ where: { id: a.sessionId } });
    if (!session.mfaPending) return;
    const step = this.checkTotp(user.mfaSecretEnc, code, user.mfaLastStep);
    if (step == null) {
      await this.db.system((tx) => this.audit.log(tx, { orgId: null, actorId: a.userId, action: 'auth.mfa_failed', entityType: 'user', entityId: a.userId, ip: a.ip }));
      throw new UnauthorizedException('Código inválido');
    }
    await this.db.raw.user.update({ where: { id: a.userId }, data: { mfaLastStep: step } });
    await this.db.raw.session.update({ where: { id: a.sessionId }, data: { mfaPending: false } });
    await this.db.system((tx) => this.audit.log(tx, { orgId: null, actorId: a.userId, action: 'auth.login', entityType: 'user', entityId: a.userId, ip: a.ip, changes: { mfa: true } }));
  }

  // ---------- Sessões ----------

  listSessions(a: AuthContext) {
    return this.db.raw.session.findMany({
      where: { userId: a.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true },
      orderBy: { lastSeenAt: 'desc' },
    }).then((rows) => rows.map((r) => ({ ...r, current: r.id === a.sessionId })));
  }

  async revokeSession(a: AuthContext, id: string) {
    const r = await this.db.raw.session.updateMany({ where: { id, userId: a.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new BadRequestException('Sessão não encontrada');
  }

  async revokeOtherSessions(a: AuthContext) {
    const r = await this.db.raw.session.updateMany({ where: { userId: a.userId, revokedAt: null, id: { not: a.sessionId } }, data: { revokedAt: new Date() } });
    return { revoked: r.count };
  }

  // ---------- Escritório ativo (01.04) ----------

  async me(a: AuthContext) {
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: a.userId } });
    // Leitura controlada: apenas as associações do próprio usuário, com nome do perfil e do escritório.
    const { memberships, orgs } = await this.db.system(async (tx) => {
      const memberships = await tx.membership.findMany({ where: { userId: a.userId, status: 'ACTIVE' }, include: { role: { select: { key: true, name: true } } } });
      const orgs = await tx.organization.findMany({ where: { id: { in: memberships.map((m) => m.organizationId) } }, select: { id: true, name: true, logoUrl: true, onboardingDoneAt: true } });
      return { memberships, orgs };
    });
    return {
      user: {
        id: user.id, name: user.name, email: user.email, mfaEnabled: !!user.mfaEnabledAt,
        preferences: { locale: user.locale, timezone: user.timezone, dateFormat: user.dateFormat, tableDensity: user.tableDensity, theme: user.theme, notifyPrefs: user.notifyPrefs },
      },
      organizations: orgs.map((o) => ({ ...o, role: memberships.find((m) => m.organizationId === o.id)?.role })),
      activeOrgId: a.orgId,
      role: a.roleKey,
      permissions: a.permissions,
    };
  }

  async selectOrg(a: AuthContext, orgId: string) {
    const m = await this.db.user(a.userId, (tx) =>
      tx.membership.findFirst({ where: { userId: a.userId, organizationId: orgId, status: 'ACTIVE' } }));
    if (!m) throw new ForbiddenException('Você não pertence a este escritório');
    await this.db.raw.session.update({ where: { id: a.sessionId }, data: { activeOrgId: orgId } });
  }

  async updatePreferences(a: AuthContext, p: Partial<{ name: string; locale: string; timezone: string; dateFormat: string; tableDensity: string; theme: string; notifyPrefs: Record<string, boolean> }>) {
    await this.db.raw.user.update({ where: { id: a.userId }, data: p });
  }
}
