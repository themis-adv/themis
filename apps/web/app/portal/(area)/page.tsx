'use client';

import Link from 'next/link';
import { Badge, Card, Empty, ErrorBox, Loading, useApi } from '@/components/ui';
import { fmtDate, label } from '@/lib/api';

export default function PortalHome() {
  const r = useApi('/portal/home');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />;
  const h = r.data;
  return (
    <>
      <h1 className="text-xl font-semibold text-navy">Início</h1>
      <div className="grid gap-4 sm:grid-cols-2">
        <Link href="/portal/mensagens" className="rounded-xl border border-slate-200 bg-white p-4 hover:border-action"><p className="text-2xl font-semibold">{h.unreadMessages}</p><p className="text-sm text-slate-600">mensagem(ns) não lida(s)</p></Link>
        <Link href="/portal/pedidos" className="rounded-xl border border-slate-200 bg-white p-4 hover:border-action"><p className="text-2xl font-semibold">{h.openRequests}</p><p className="text-sm text-slate-600">documento(s) pedido(s) pelo escritório</p></Link>
      </div>
      <Card title="Seus processos">
        {!h.processes.length ? <Empty title="Nenhum processo liberado para você ainda" /> : (
          <ul className="divide-y divide-slate-100">{h.processes.map((p: any) => (
            <li key={p.id} className="py-3 text-sm"><Link href={`/portal/processos/${p.id}`} className="font-medium text-action hover:underline">{p.number}</Link> <Badge>{label(p.status)}</Badge><span className="block text-slate-600">{[p.className, p.court].filter(Boolean).join(' · ')}</span></li>
          ))}</ul>
        )}
        {h.cases.length > 0 && <p className="mt-3 text-xs text-slate-500">Casos: {h.cases.map((c: any) => `${c.title} (${label(c.status)})`).join('; ')}</p>}
      </Card>
      <Card title="Últimas atualizações">
        {!h.lastUpdates.length ? <Empty title="Sem atualizações publicadas" /> : (
          <ul className="space-y-4">{h.lastUpdates.map((u: any) => (
            <li key={u.id}><p className="text-xs text-slate-500">{fmtDate(u.publishedAt, true)}</p><p className="font-medium">{u.title}</p><p className="whitespace-pre-line text-sm text-slate-700">{u.body}</p></li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}
