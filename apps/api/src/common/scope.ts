import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { OrgContext } from './auth-context';
import { Tx } from './db.service';
import { visibleCases, visibleProcesses } from './visibility';

/**
 * Registros vinculados a processo/caso herdam a visibilidade do processo/caso (03.03).
 * Retorna um filtro Prisma: sem vínculo => visível a quem tem o módulo; com vínculo => só se o
 * processo/caso for visível ao usuário. Administradores veem tudo.
 */
export async function linkedScope(tx: Tx, a: OrgContext, opts: { process?: boolean; case?: boolean } = { process: true, case: true }) {
  if (a.roleKey === 'admin') return {};
  const and: object[] = [];
  if (opts.process !== false) {
    const pids = (await tx.legalProcess.findMany({ where: await visibleProcesses(tx, a), select: { id: true } })).map((p) => p.id);
    and.push({ OR: [{ processId: null }, { processId: { in: pids } }] });
  }
  if (opts.case !== false) {
    const cids = (await tx.case.findMany({ where: await visibleCases(tx, a), select: { id: true } })).map((c) => c.id);
    and.push({ OR: [{ caseId: null }, { caseId: { in: cids } }] });
  }
  return { AND: and };
}

/** Garante que processo/caso informados existem no escritório e são visíveis ao usuário. */
export async function assertLinks(tx: Tx, a: OrgContext, l: { processId?: string | null; caseId?: string | null }) {
  if (l.processId) {
    const p = await tx.legalProcess.findFirst({ where: { AND: [{ id: l.processId }, await visibleProcesses(tx, a)] }, select: { id: true, caseId: true } });
    if (!p) throw new NotFoundException('Processo não encontrado');
  }
  if (l.caseId) {
    const c = await tx.case.findFirst({ where: { AND: [{ id: l.caseId }, await visibleCases(tx, a)] }, select: { id: true } });
    if (!c) throw new NotFoundException('Caso não encontrado');
  }
}

/** Membro ativo do escritório (responsável, revisor, participante). */
export async function assertMembers(tx: Tx, ids: (string | null | undefined)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return;
  const n = await tx.membership.count({ where: { userId: { in: want }, status: 'ACTIVE' } });
  if (n !== want.length) throw new ForbiddenException('Usuário informado não é membro ativo do escritório');
}

/** Contexto de visibilidade de OUTRO membro (menções, convites): papel e equipes dele. */
export async function memberContext(tx: Tx, orgId: string, userId: string): Promise<OrgContext | null> {
  const m = await tx.membership.findFirst({ where: { userId, status: 'ACTIVE' }, select: { role: { select: { key: true, permissions: true } } } });
  if (!m) return null;
  const teams = await tx.teamMember.findMany({ where: { userId }, select: { teamId: true } });
  return { sessionId: '', userId, email: '', name: '', orgId, roleKey: m.role.key, permissions: m.role.permissions as OrgContext['permissions'], teamIds: teams.map((t) => t.teamId), ip: null };
}

/** O membro enxerga o processo/caso vinculado? (protege menções e convites a itens sigilosos). */
export async function memberCanSee(tx: Tx, orgId: string, userId: string, l: { processId?: string | null; caseId?: string | null }) {
  const ctx = await memberContext(tx, orgId, userId);
  if (!ctx) return false;
  try {
    await assertLinks(tx, ctx, l);
    return true;
  } catch {
    return false;
  }
}
