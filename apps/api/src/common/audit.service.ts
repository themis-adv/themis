import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Tx } from './db.service';

const SENSITIVE = /(password|senha|secret|token|mfa|document|cpf|cnpj)/i;

/** Mascara campos sensíveis antes de gravar no log (03.05). */
export function maskChanges(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(maskChanges);
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, val]) => [
        k,
        SENSITIVE.test(k) && val != null ? '***' : maskChanges(val),
      ]),
    );
  }
  return typeof v === 'bigint' ? v.toString() : v;
}

export interface AuditEntry {
  orgId: string | null;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  changes?: unknown;
  ip?: string | null;
}

/** Normaliza como o jsonb armazena (datas viram texto, undefined some). */
export function toJsonValue<T>(v: T): T {
  return JSON.parse(JSON.stringify(v ?? {}, (_k, val) => (typeof val === 'bigint' ? val.toString() : val)));
}

/** JSON canônico: chaves ordenadas em todos os níveis (o jsonb do PostgreSQL reordena as chaves). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function auditHash(prevHash: string, e: AuditEntry & { createdAt: string }) {
  return createHash('sha256')
    .update(canonicalJson([prevHash, e.orgId, e.actorId, e.action, e.entityType, e.entityId ?? null, e.changes ?? {}, e.createdAt]))
    .digest('hex');
}

/**
 * Log encadeado: cada registro guarda o hash do anterior (por escritório).
 * A aplicação não tem UPDATE/DELETE na tabela; alteração quebra a cadeia e é detectada por verify().
 */
@Injectable()
export class AuditService {
  async log(tx: Tx, e: AuditEntry) {
    const scope = e.orgId ?? 'global';
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'audit:' + scope}))`;
    const last = await tx.auditLog.findFirst({
      where: { organizationId: e.orgId },
      orderBy: { seq: 'desc' },
      select: { hash: true },
    });
    const prevHash = last?.hash ?? '0'.repeat(64);
    const createdAt = new Date();
    const changes = toJsonValue(maskChanges(e.changes ?? {})) as object;
    const hash = auditHash(prevHash, { ...e, changes, createdAt: createdAt.toISOString() });
    await tx.auditLog.create({
      data: {
        organizationId: e.orgId,
        actorId: e.actorId,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        changes,
        ip: e.ip ?? null,
        prevHash,
        hash,
        createdAt,
      },
    });
  }

  /** Verifica a integridade da cadeia do escritório. */
  async verify(tx: Tx, orgId: string) {
    const rows = await tx.auditLog.findMany({ where: { organizationId: orgId }, orderBy: { seq: 'asc' } });
    let prev = '0'.repeat(64);
    for (const r of rows) {
      const h = auditHash(prev, {
        orgId: r.organizationId,
        actorId: r.actorId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        changes: r.changes,
        createdAt: r.createdAt.toISOString(),
      });
      if (r.prevHash !== prev || r.hash !== h) return { ok: false, brokenAt: r.id, checked: rows.length };
      prev = r.hash;
    }
    return { ok: true, checked: rows.length };
  }
}

/** Diferença rasa entre dois objetos para o histórico. */
export function diff(before: Record<string, any>, after: Record<string, any>) {
  const out: Record<string, { de: unknown; para: unknown }> = {};
  for (const k of Object.keys(after)) {
    const a = before?.[k], b = after[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { de: a, para: b };
  }
  return out;
}
