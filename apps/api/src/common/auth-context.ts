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
  /** Presente quando a requisição vem da API pública (chave), com os escopos concedidos. */
  apiKey?: { id: string; scopes: string[] };
}

export interface OrgContext extends AuthContext {
  orgId: string;
}

export const PUBLIC = 'themis:public';
export const NO_ORG = 'themis:no-org';
export const PERM = 'themis:perm';
export const ALLOW_MFA_PENDING = 'themis:mfa-pending';
export const WEBHOOK = 'themis:webhook';
export const API_KEY = 'themis:api-key';
export const PORTAL = 'themis:portal';

/** Sessão do cliente no portal (16.01): conta própria, separada dos usuários internos. */
export interface PortalContext { sessionId: string; accountId: string; orgId: string; contactId: string; email: string; ip: string | null }
/** Rota do portal do cliente: exige a sessão do portal (cookie themis_portal), nunca a interna. */
export const PortalRoute = () => SetMetadata(PORTAL, true);
export const Portal = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().portal);

/** Rota sem autenticação. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Webhook de provedor: público e sem cabeçalho CSRF; o serviço autentica pelo token do provedor. */
export const Webhook = () => SetMetadata(WEBHOOK, true);
/** Rota da API pública: autentica por chave (Authorization: Bearer) e exige o escopo indicado. */
export const ApiScope = (scope: string) => SetMetadata(API_KEY, scope);
/** Autenticada, mas não exige escritório ativo. */
export const NoOrg = () => SetMetadata(NO_ORG, true);
/** Permitida durante a etapa de segundo fator. */
export const AllowMfaPending = () => SetMetadata(ALLOW_MFA_PENDING, true);
/** Exige permissão do módulo/ação no escritório ativo. */
export const Perm = (module: Module, action: Action) => SetMetadata(PERM, { module, action });

export const Auth = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().auth);

export const isAdmin = (a: AuthContext) => a.roleKey === 'admin';
