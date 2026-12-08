import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Action, Module, PermissionMap } from './permissions';

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  name: string;
  orgId: string | null;
  roleKey: string | null;
  permissions: PermissionMap;
  teamIds: string[];
  ip: string | null;
}

export interface OrgContext extends AuthContext {
  orgId: string;
}

export const PUBLIC = 'themis:public';
export const NO_ORG = 'themis:no-org';
export const PERM = 'themis:perm';
export const ALLOW_MFA_PENDING = 'themis:mfa-pending';
export const WEBHOOK = 'themis:webhook';

/** Rota sem autenticação. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Webhook de provedor: público e sem cabeçalho CSRF; o serviço autentica pelo token do provedor. */
export const Webhook = () => SetMetadata(WEBHOOK, true);
/** Autenticada, mas não exige escritório ativo. */
export const NoOrg = () => SetMetadata(NO_ORG, true);
/** Permitida durante a etapa de segundo fator. */
export const AllowMfaPending = () => SetMetadata(ALLOW_MFA_PENDING, true);
/** Exige permissão do módulo/ação no escritório ativo. */
export const Perm = (module: Module, action: Action) => SetMetadata(PERM, { module, action });

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().auth);

export const isAdmin = (a: AuthContext) => a.roleKey === 'admin';
