import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ALLOW_MFA_PENDING, AuthContext, NO_ORG, PERM, PUBLIC, WEBHOOK } from './auth-context';
import { sha256 } from './crypto';
import { DbService } from './db.service';
import { can, PermissionMap } from './permissions';

export const SESSION_COOKIE = 'themis_session';
const IDLE_MS = 1000 * 60 * 60 * 12; // 12h de inatividade

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: DbService) {}

  async canActivate(ctx: ExecutionContext) {
    const meta = <T>(k: string) => this.reflector.getAllAndOverride<T>(k, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();

    if (meta<boolean>(WEBHOOK)) return true;
    // Proteção CSRF: mutações exigem cabeçalho customizado (não enviável cross-site sem CORS).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-themis-csrf'] !== '1') {
      throw new ForbiddenException('Cabeçalho CSRF ausente');
    }
    if (meta<boolean>(PUBLIC)) return true;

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
}
