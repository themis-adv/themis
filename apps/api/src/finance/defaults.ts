import { Tx } from '../common/db.service';

/** Plano de contas inicial (15.01) — criado sob demanda; o escritório pode renomear (gera versão) e acrescentar. */
export const DEFAULT_CATEGORIES: { key: string; name: string; type: 'receita' | 'despesa'; parentKey?: string }[] = [
  { key: 'honorarios', name: 'Honorários contratuais', type: 'receita' },
  { key: 'honorarios_exito', name: 'Honorários de êxito', type: 'receita', parentKey: 'honorarios' },
  { key: 'honorarios_hora', name: 'Honorários por hora', type: 'receita', parentKey: 'honorarios' },
  { key: 'reembolso_despesas', name: 'Reembolso de despesas de clientes', type: 'receita' },
  { key: 'adiantamento_cliente', name: 'Adiantamentos de clientes (não operacional)', type: 'receita' },
  { key: 'outras_receitas', name: 'Outras receitas', type: 'receita' },
  { key: 'custas_processuais', name: 'Custas e despesas processuais', type: 'despesa' },
  { key: 'pessoal', name: 'Pessoal e encargos', type: 'despesa' },
  { key: 'ocupacao', name: 'Aluguel e ocupação', type: 'despesa' },
  { key: 'tecnologia', name: 'Tecnologia e sistemas', type: 'despesa' },
  { key: 'tributos', name: 'Tributos', type: 'despesa' },
  { key: 'tarifas', name: 'Tarifas bancárias e de cobrança', type: 'despesa' },
  { key: 'outras_despesas', name: 'Outras despesas', type: 'despesa' },
];

export async function ensureDefaults(tx: Tx, orgId: string, userId: string) {
  if (await tx.finCategory.count({ where: { organizationId: orgId } })) return;
  await tx.finCategory.createMany({ data: DEFAULT_CATEGORIES.map((c) => ({ organizationId: orgId, key: c.key, name: c.name, type: c.type, parentKey: c.parentKey ?? null, version: 1, createdById: userId })) });
}

/** Versão ativa de uma categoria-padrão (criando o plano inicial se preciso). */
export async function categoryId(tx: Tx, orgId: string, userId: string, key: string) {
  await ensureDefaults(tx, orgId, userId);
  let c = await tx.finCategory.findFirst({ where: { organizationId: orgId, key, active: true }, orderBy: { version: 'desc' } });
  if (!c) {
    const d = DEFAULT_CATEGORIES.find((x) => x.key === key)!;
    c = await tx.finCategory.create({ data: { organizationId: orgId, key, name: d.name, type: d.type, parentKey: d.parentKey ?? null, version: ((await tx.finCategory.aggregate({ where: { organizationId: orgId, key }, _max: { version: true } }))._max.version ?? 0) + 1, createdById: userId } });
  }
  return c.id;
}

/** Divide um total em n parcelas com centavos exatos (a diferença vai para a última). */
export function splitCents(totalCents: number, n: number) {
  const base = Math.floor(totalCents / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? totalCents - base * (n - 1) : base));
}

export const toCents = (v: string | number | { toString(): string }) => {
  const s = String(v);
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`valor inválido: ${s}`);
  const [i, f = ''] = s.replace('-', '').split('.');
  const c = Number(i) * 100 + Number((f + '00').slice(0, 2));
  return s.startsWith('-') ? -c : c;
};
export const fromCents = (c: number) => `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;

/** Soma n meses mantendo o dia (meses curtos usam o último dia). */
export function addMonths(iso: string, n: number) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
