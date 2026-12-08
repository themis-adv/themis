import { ForbiddenException } from '@nestjs/common';
import type { Tx } from './db.service';

/**
 * Planos comerciais (20.06). Sem cobrança integrada: o plano é atribuído pelo operador da plataforma.
 * `null` = sem limite. `Organization.limits` sobrepõe valores do plano (contratos especiais).
 */
export type LimitKey = 'users' | 'oabs' | 'processes' | 'monitored' | 'aiTokensMonth' | 'storageMb' | 'portalAccounts';
export const LIMIT_LABELS: Record<LimitKey, string> = {
  users: 'Usuários (inclui convites pendentes)', oabs: 'OABs monitoradas', processes: 'Processos ativos', monitored: 'Processos monitorados',
  aiTokensMonth: 'Tokens de IA no mês', storageMb: 'Armazenamento (MB)', portalAccounts: 'Contas no portal do cliente',
};
export const PLANS: Record<string, { name: string; limits: Record<LimitKey, number | null> }> = {
  trial: { name: 'Avaliação', limits: { users: 10, oabs: 10, processes: 1000, monitored: 500, aiTokensMonth: 2_000_000, storageMb: 2048, portalAccounts: 100 } },
  essencial: { name: 'Essencial', limits: { users: 5, oabs: 5, processes: 500, monitored: 300, aiTokensMonth: 1_000_000, storageMb: 5120, portalAccounts: 200 } },
  profissional: { name: 'Profissional', limits: { users: 20, oabs: 20, processes: 3000, monitored: 2000, aiTokensMonth: 5_000_000, storageMb: 20480, portalAccounts: 1000 } },
  escritorio: { name: 'Escritório', limits: { users: 100, oabs: 100, processes: null, monitored: 10000, aiTokensMonth: 20_000_000, storageMb: 102400, portalAccounts: null } },
};

export function effectiveLimits(org: { plan: string; limits: unknown }): Record<LimitKey, number | null> {
  const base = PLANS[org.plan]?.limits ?? PLANS.trial.limits;
  const over = (org.limits ?? {}) as Partial<Record<LimitKey, number | null>>;
  return Object.fromEntries((Object.keys(LIMIT_LABELS) as LimitKey[]).map((k) => [k, k in over ? over[k] ?? null : base[k]])) as Record<LimitKey, number | null>;
}

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };

/** Consumo atual de cada limite. Roda no contexto RLS do escritório. */
export async function usage(tx: Tx, orgId: string): Promise<Record<LimitKey, number>> {
  const [users, invites, oabs, processes, monitored, ai, docBytes, attBytes, portal] = await Promise.all([
    tx.membership.count({ where: { organizationId: orgId, status: 'ACTIVE' } }),
    tx.invite.count({ where: { organizationId: orgId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }),
    tx.monitoredOab.count({ where: { organizationId: orgId, active: true } }),
    tx.legalProcess.count({ where: { organizationId: orgId, status: 'ativo' } }),
    tx.legalProcess.count({ where: { organizationId: orgId, monitoring: { in: ['pendente', 'ativo', 'falha'] } } }),
    tx.aiAnalysis.findMany({ where: { organizationId: orgId, createdAt: { gte: monthStart() } }, select: { usage: true } }),
    tx.documentVersion.aggregate({ where: { organizationId: orgId }, _sum: { size: true } }),
    tx.attachment.aggregate({ where: { organizationId: orgId }, _sum: { size: true } }),
    tx.portalAccount.count({ where: { organizationId: orgId, status: { not: 'suspenso' } } }),
  ]);
  return {
    users: users + invites, oabs, processes, monitored,
    aiTokensMonth: ai.reduce((s, r) => s + tokens(r.usage), 0),
    storageMb: Math.ceil(((docBytes._sum.size ?? 0) + (attBytes._sum.size ?? 0)) / 1_048_576),
    portalAccounts: portal,
  };
}

export function tokens(u: unknown) {
  const x = (u ?? {}) as { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  return (x.input_tokens ?? 0) + (x.output_tokens ?? 0) + (x.cache_read_input_tokens ?? 0) + (x.cache_creation_input_tokens ?? 0);
}

/** Verifica no servidor se cabe mais `add` unidades. Lança 403 com mensagem clara. */
export async function assertLimit(tx: Tx, orgId: string, kind: LimitKey, add = 1) {
  const org = await tx.organization.findUniqueOrThrow({ where: { id: orgId }, select: { plan: true, limits: true } });
  const limit = effectiveLimits(org)[kind];
  if (limit == null) return;
  const used = (await usage(tx, orgId))[kind];
  if (used + add > limit) throw new ForbiddenException({ message: `Limite do plano atingido: ${LIMIT_LABELS[kind]} (${limit}). Fale com o suporte para mudar de plano.`, code: 'PLAN_LIMIT', limit: kind });
}
