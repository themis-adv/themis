import { Prisma } from '@prisma/client';
import { OrgContext } from './auth-context';
import { Tx } from './db.service';

/**
 * Regras de acesso por registro (03.03): público interno, privado (responsável + concessões),
 * equipe (membros da equipe). Administradores veem tudo. Segredo de justiça (07.08) é sempre
 * tratado como restrito, mesmo se marcado como público.
 */
async function grants(tx: Tx, a: OrgContext, type: 'case' | 'process') {
  const g = await tx.accessGrant.findMany({ where: { entityType: type, userId: a.userId }, select: { entityId: true } });
  return g.map((x) => x.entityId);
}

export async function visibleCases(tx: Tx, a: OrgContext): Promise<Prisma.CaseWhereInput> {
  if (a.roleKey === 'admin') return {};
  return {
    OR: [
      { visibility: 'PUBLIC' },
      { responsibleId: a.userId },
      { visibility: 'TEAM', teamId: { in: a.teamIds } },
      { id: { in: await grants(tx, a, 'case') } },
    ],
  };
}

export async function visibleProcesses(tx: Tx, a: OrgContext): Promise<Prisma.LegalProcessWhereInput> {
  if (a.roleKey === 'admin') return {};
  return {
    OR: [
      { visibility: 'PUBLIC', secret: false },
      { responsibleId: a.userId },
      { visibility: 'TEAM', teamId: { in: a.teamIds }, secret: false },
      { id: { in: await grants(tx, a, 'process') } },
    ],
  };
}
