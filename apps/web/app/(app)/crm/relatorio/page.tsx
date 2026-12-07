'use client';

import { useState } from 'react';
import { Card, ErrorBox, Input, Loading, PageHeader, Table, useApi } from '@/components/ui';
import { label } from '@/lib/api';

const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);

// Indicação e origem de contratação (05.07) — conversão por coorte
export default function Report() {
  const [from, setFrom] = useState(new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const r = useApi(`/crm/report?from=${from}&to=${to}T23:59:59`);
  return (
    <>
      <PageHeader title="Origem e conversão" back={{ href: '/crm', label: 'CRM' }} />
      <div className="mb-4 flex gap-4"><Input label="De" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="Até" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : (
        <div className="space-y-6">
          <Card title={`${r.data.total} lead(s) criados no período · conversão ${pct(r.data.conversionRate)}`}>
            <ul className="grid grid-cols-3 gap-3 text-sm sm:grid-cols-6">{Object.entries(r.data.byStage).map(([k, v]) => <li key={k} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label(k)}</p><p className="text-lg font-semibold">{v as number}</p></li>)}</ul>
            <p className="mt-3 text-xs text-slate-500">{r.data.note}</p>
          </Card>
          <Table head={['Origem', 'Leads', 'Contratados', 'Perdidos', 'Em aberto', 'Conversão']}>
            {r.data.bySource.map((s: any) => <tr key={s.source}><td>{label(s.source)}</td><td>{s.total}</td><td>{s.contratado}</td><td>{s.perdido}</td><td>{s.aberto}</td><td>{pct(s.conversionRate)}</td></tr>)}
          </Table>
        </div>
      )}
    </>
  );
}
