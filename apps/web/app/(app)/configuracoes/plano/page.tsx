'use client';

import { Badge, Card, ErrorBox, Loading, PageHeader, Table, useApi } from '@/components/ui';

// 20.06 Plano e limites (a cobrança da assinatura não está integrada).
export default function PlanPage() {
  const r = useApi('/saas/plan');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const p = r.data;
  const fmt = (v: number | null) => (v == null ? 'Ilimitado' : v.toLocaleString('pt-BR'));
  return (
    <>
      <PageHeader title="Plano e consumo" subtitle={<>Plano atual: <strong>{p.planName}</strong></>} />
      <Card title="Uso atual">
        <Table head={['Recurso', 'Em uso', 'Limite', '']}>{p.items.map((i: any) => (
          <tr key={i.key}><td>{i.label}</td><td>{i.used.toLocaleString('pt-BR')}</td><td>{fmt(i.limit)}</td>
            <td>{i.over ? <Badge tone="critico">Acima do limite</Badge> : i.limit != null && i.used >= i.limit * 0.8 ? <Badge tone="atencao">Perto do limite</Badge> : null}</td></tr>
        ))}</Table>
        <p className="mt-3 text-xs text-slate-500">Acima do limite nada é apagado: o que já existe continua acessível, mas novos cadastros daquele tipo ficam bloqueados.</p>
      </Card>
      <Card title="Planos disponíveis">
        <div className="overflow-x-auto"><Table head={['Plano', ...p.items.map((i: any) => i.label)]}>{p.plans.map((pl: any) => (
          <tr key={pl.key} className={pl.key === p.plan ? 'bg-blue-50' : ''}><td className="font-medium">{pl.name}</td>{p.items.map((i: any) => <td key={i.key}>{fmt(pl.limits[i.key] ?? null)}</td>)}</tr>
        ))}</Table></div>
        <p className="mt-3 text-sm text-slate-600">{p.billing} Para mudar de plano, fale com o suporte.</p>
      </Card>
    </>
  );
}
