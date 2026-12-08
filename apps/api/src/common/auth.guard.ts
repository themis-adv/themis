import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_MFA_PENDING, API_KEY, AuthContext, NO_ORG, PERM, PORTAL, PortalContext, PUBLIC, WEBHOOK } from './auth-context';
import { safeEqual, sha256 } from './crypto';
import { DbService } from './db.service';
import { can, PermissionMap } from './permissions';

export const SESSION_COOKIE = 'themis_session';
export const PORTAL_COOKIE = 'themis_portal';
const PORTAL_IDLE_MS = 1000 * 60 * 60 * 2; // 2h de inatividade no portal
const IDLE_MS = 1000 * 60 * 60 * 12; // 12h de inatividade

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: DbService) {}

  async canActivate(ctx: ExecutionContext) {
    const meta = <T>(k: string) => this.reflector.getAllAndOverride<T>(k, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();

    if (meta<boolean>(WEBHOOK)) return true;
    const scope = meta<string>(API_KEY);
    if (scope) return this.apiKey(req, scope);
    // Proteção CSRF: mutações exigem cabeçalho customizado (não enviável cross-site sem CORS).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-themis-csrf'] !== '1') {
      throw new ForbiddenException('Cabeçalho CSRF ausente');
    }
    if (meta<boolean>(PUBLIC)) return true;
    if (meta<boolean>(PORTAL)) return this.portal(req);

    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException('Sessão ausente');
    const session = await this.db.raw.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const now = Date.now();
    if (!session || session.revokedAt || session.expiresAt.getTime() < now || now - session.lastSeenAt.getTime() > IDLE_MS) {
      throw new UnauthorizedException('Sessão expirada');
    }
    if (session.mfaPending && !meta<boolean>(ALLOW_MFA_PENDING)) throw new UnauthorizedException('Segundo fator pendente');

    if (now - session.lastSeenAt.getTime() > 60_000) {
      await this.db.raw.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    }

    const auth: AuthContext = {
      sessionId: session.id,
      userId: session.userId,
      email: session.user.email,
      name: session.user.name,
      orgId: null,
      roleKey: null,
      permissions: {},
      teamIds: [],
      ip: req.ip ?? null,
    };

    if (session.activeOrgId) {
      const m = await this.db.tenant({ orgId: session.activeOrgId, userId: session.userId }, async (tx) => {
        const membership = await tx.membership.findUnique({
          where: { organizationId_userId: { organizationId: session.activeOrgId!, userId: session.userId } },
          include: { role: true },
        });
        const teams = await tx.teamMember.findMany({ where: { userId: session.userId }, select: { teamId: true } });
        return { membership, teams };
      });
      if (m.membership && m.membership.status === 'ACTIVE') {
        auth.orgId = session.activeOrgId;
        auth.roleKey = m.membership.role.key;
        auth.permissions = m.membership.role.permissions as PermissionMap;
        auth.teamIds = m.teams.map((t) => t.teamId);
      }
    }
    req.auth = auth;

    if (meta<boolean>(NO_ORG)) return true;
    if (!auth.orgId) throw new ForbiddenException({ message: 'Selecione um escritório', code: 'NO_ORG' });
    const perm = meta<{ module: any; action: any }>(PERM);
    if (perm && !can(auth.permissions, perm.module, perm.action)) {
      throw new ForbiddenException('Sem permissão para esta ação');
    }
    return true;
  }

  /** Sessão do portal: conta suspensa ou sessão revogada/expirada é recusada na hora. */
  private async portal(req: Request & { portal?: PortalContext }) {
    const token = req.cookies?.[PORTAL_COOKIE];
    if (!token) throw new UnauthorizedException('Sessão do portal ausente');
    const now = Date.now();
    const s = await this.db.system(async (tx) => {
      const s = await tx.portalSession.findUnique({ where: { tokenHash: sha256(token) } });
      if (!s || s.revokedAt || s.expiresAt.getTime() < now || now - s.lastSeenAt.getTime() > PORTAL_IDLE_MS) return null;
      const acc = await tx.portalAccount.findFirst({ where: { id: s.accountId, organizationId: s.organizationId, status: 'ativo' } });
      if (!acc) return null;
      if (now - s.lastSeenAt.getTime() > 60_000) await tx.portalSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
      return { s, acc };
    });
    if (!s) throw new UnauthorizedException('Sessão do portal expirada');
    req.portal = { sessionId: s.s.id, accountId: s.acc.id, orgId: s.acc.organizationId, contactId: s.acc.contactId, email: s.acc.email, ip: req.ip ?? null };
    return true;
  }

  /**
   * API pública (20.08): chave "thm_xxxxxxxx.segredo". A chave age com os direitos de quem a criou
   * (perfil e visibilidade por registro) e só nos escopos concedidos. Sem cookie, sem CSRF.
   */
  private async apiKey(req: Request & { auth?: AuthContext }, scope: string) {
    const m = (req.headers.authorization ?? '').match(/^Bearer\s+(thm_[A-Za-z0-9]{8})\.([A-Za-z0-9_-]{20,})$/);
    if (!m) throw new UnauthorizedException('Chave de API ausente ou malformada');
    const key = await this.db.system((tx) => tx.apiKey.findUnique({ where: { prefix: m[1] } }));
    if (!key || !safeEqual(sha256(m[2]), key.keyHash) || key.revokedAt || (key.expiresAt && key.expiresAt < new Date())) throw new UnauthorizedException('Chave de API inválida, revogada ou expirada');
    if (!key.scopes.includes(scope)) throw new ForbiddenException(`Escopo necessário: ${scope}`);
    const ctx = { orgId: key.organizationId, userId: key.createdById };
    const m2 = await this.db.tenant(ctx, async (tx) => {
      const membership = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: key.organizationId, userId: key.createdById } }, include: { role: true } });
      const teams = await tx.teamMember.findMany({ where: { userId: key.createdById }, select: { teamId: true } });
      if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) await tx.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
      return { membership, teams };
    });
    if (!m2.membership || m2.membership.status !== 'ACTIVE') throw new UnauthorizedException('Quem criou a chave não está mais ativo no escritório');
    const user = await this.db.raw.user.findUniqueOrThrow({ where: { id: key.createdById }, select: { email: true } });
    req.auth = {
      sessionId: `apikey:${key.id}`, userId: key.createdById, email: user.email, name: `API: ${key.name}`, orgId: key.organizationId,
      roleKey: m2.membership.role.key, permissions: m2.membership.role.permissions as PermissionMap, teamIds: m2.teams.map((t) => t.teamId), ip: req.ip ?? null,
      apiKey: { id: key.id, scopes: key.scopes },
    };
    return true;
  }
}
